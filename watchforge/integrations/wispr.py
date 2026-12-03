"""Exact, independently authenticated Wispr note observation."""

from contextlib import asynccontextmanager
from datetime import UTC, datetime
import json
from pathlib import Path
import re
from typing import Annotated, Literal

import anyio
import httpx
from jsonschema import Draft202012Validator
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from mcp.types import TextContent
from pydantic import AwareDatetime, Field, StringConstraints, TypeAdapter, ValidationError
from referencing import Registry

from watchforge.models import Authority, Contract
from watchforge.security import canonical, digest, redact

from . import wispr_oauth as oauth
from .events import accepted, envelope, item
from .identity import Denied

FIXTURE_TITLE = "Oculet launch coordination test"
MEETING_TOOL = "get_meeting"
MEETING_ARGUMENT = "meeting_id"
FIXTURE_LOOKUP_TOOL = "search_meetings"
MEETING_CONTENT_LIMIT = 2500
BINDING_FILE = "wispr-note.json"
NAME = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_.:-]{1,128}$")]
TIMESTAMP = TypeAdapter(AwareDatetime)
RECORD_ID = Annotated[str, StringConstraints(min_length=1, max_length=512, pattern=r"^[^\x00-\x1f\x7f]+$")]
MEETING_ID = TypeAdapter(RECORD_ID)


class NoteRequest(Contract):
    tool: Literal["get_meeting"]
    schema_sha256: Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{64}$")]
    note_id: RECORD_ID
    argument: Literal["meeting_id"]
    expected_title: RECORD_ID = FIXTURE_TITLE


class NoteBinding(NoteRequest):
    """An owner-reviewed mapping from an exact response to normalized fields."""

    result_path: list[NAME] = Field(default_factory=list, max_length=4)
    id_field: NAME
    title_field: NAME
    timestamp_field: NAME | None = None
    summary_field: NAME | None = None


def capability(tool):
    return {"input": tool.inputSchema, "output": tool.outputSchema,
            "read_only": tool.annotations.readOnlyHint if tool.annotations else None,
            "destructive": tool.annotations.destructiveHint if tool.annotations else None}


def describe(tool):
    return {"name": tool.name, "schema_sha256": digest(capability(tool)),
            "arguments": sorted(tool.inputSchema.get("properties", {})),
            "required": tool.inputSchema.get("required", []),
            "output_properties": sorted((tool.outputSchema or {}).get("properties", {})),
            "read_only_hint": capability(tool)["read_only"]}


def _note_payload(result):
    data = result.structuredContent
    if data is None and len(result.content) == 1 and isinstance(result.content[0], TextContent):
        data = json.loads(result.content[0].text)
    return data


def inspect_shape(result, binding):
    """Expose field names and types only after locating the exact fixture in the reply."""
    try:
        data = _note_payload(result)
        pending = [((), data)]
        matches = []
        while pending:
            path, row = pending.pop()
            if not isinstance(row, dict):
                continue
            fields = {name: value for name, value in row.items()
                      if re.fullmatch(r"[A-Za-z0-9_.:-]{1,128}", name)}
            id_fields = [name for name, value in fields.items() if value == binding.note_id]
            title_fields = [name for name, value in fields.items() if value == binding.expected_title]
            if id_fields and title_fields:
                matches.append({"result_path": list(path), "id_fields": id_fields, "title_fields": title_fields,
                                "field_types": {name: type(value).__name__ for name, value in fields.items()}})
            if len(path) < 4:
                pending.extend(((*path, name), value) for name, value in fields.items() if isinstance(value, dict))
        if len(matches) != 1:
            raise ValueError
        return {"state": "exact_note_shape_identified", **matches[0]}
    except (ValueError, TypeError, RecursionError):
        raise Denied("wispr_exact_note_shape_unverified") from None


def normalize(result, binding):
    try:
        data = _note_payload(result)
        for key in binding.result_path:
            if not isinstance(data, dict):
                raise ValueError
            data = data[key]
        if not isinstance(data, dict) or data.get(binding.id_field) != binding.note_id:
            raise ValueError
        if data.get(binding.title_field) != binding.expected_title:
            raise ValueError
        fields = {"title": binding.expected_title, "time_basis": "received"}
        if binding.timestamp_field:
            raw = data[binding.timestamp_field]
            if not isinstance(raw, str):
                raise ValueError
            stamp = TIMESTAMP.validate_python(raw).astimezone(UTC).isoformat()
            fields.update(source_timestamp=stamp, time_basis="provider_reported")
        if binding.summary_field:
            summary = data[binding.summary_field]
            if not isinstance(summary, str) or len(summary.encode()) > 16000:
                raise ValueError
            fields["summary"] = redact(summary)
        return fields
    except (ValueError, TypeError, KeyError, RecursionError):
        raise Denied("wispr_note_record_mismatch") from None


def _mcp_error(error):
    if isinstance(error, BaseExceptionGroup):
        return next((code for child in error.exceptions if (code := _mcp_error(child))), None)
    if isinstance(error, Denied):
        return str(error)
    if isinstance(error, httpx.HTTPStatusError):
        return {401: "wispr_reauthorization_required", 403: "wispr_grant_refused",
                429: "wispr_rate_limited"}.get(error.response.status_code, "wispr_mcp_http_failure")
    return None


@asynccontextmanager
async def _session(token, transport):
    try:
        with anyio.fail_after(20):
            async with oauth.wispr_http(oauth.SESSION_ROUTES, transport, Authorization="Bearer " + token) as http:
                async with streamable_http_client(oauth.RESOURCE, http_client=http) as channel:
                    async with ClientSession(channel[0], channel[1]) as session:
                        info = await session.initialize()
                        listing = await session.list_tools()
                        tools = {tool.name: tool for tool in listing.tools}
                        if listing.nextCursor or len(tools) > 64 or len(tools) != len(listing.tools):
                            raise Denied("wispr_tool_discovery_bound_exceeded")
                        yield session, info.protocolVersion, tools
    except TimeoutError:
        raise Denied("wispr_mcp_timeout") from None
    except Exception as error:
        raise Denied(_mcp_error(error) or "wispr_mcp_protocol_failure") from None


def _approved_capability(tools, name, reviewed_sha):
    tool = tools.get(name)
    if tool is None:
        raise Denied("wispr_note_capability_changed")
    contract = capability(tool)
    if (digest(contract) != reviewed_sha or contract["read_only"] is not True
            or contract["destructive"] is True):
        raise Denied("wispr_note_capability_changed")
    return tool.inputSchema


def _validate_arguments(schema, arguments):
    if not Draft202012Validator(schema, registry=Registry()).is_valid(arguments):
        raise Denied("wispr_note_arguments_refused")


def select_fixture_meeting(result):
    """Return only an unambiguous, exactly titled fixture's identifier."""
    try:
        data = _note_payload(result)
        rows = data["meetings"]
        count = data["count"]
        if (not isinstance(rows, list) or type(count) is not int or count != len(rows)
                or count > 1 or data["has_more"] is not False):
            raise ValueError
        if not rows:
            return None
        meeting = rows[0]
        if not isinstance(meeting, dict) or meeting.get("title") != FIXTURE_TITLE:
            raise ValueError
        ids = {meeting[field] for field in ("meeting_id", "id") if field in meeting}
        if len(ids) != 1:
            raise ValueError
        return MEETING_ID.validate_python(ids.pop(), strict=True)
    except (ValueError, TypeError, KeyError, RecursionError):
        raise Denied("wispr_title_lookup_result_unverified") from None


async def lookup_fixture_meeting(token, reviewed_sha, *, transport=None):
    """One optional, explicitly authorized lookup of the dedicated trial fixture."""
    async with _session(token, transport) as (session, _, tools):
        schema = _approved_capability(tools, FIXTURE_LOOKUP_TOOL, reviewed_sha)
        properties = schema.get("properties", {})
        if ("title" not in properties.get("field", {}).get("enum", [])
                or not {"query", "limit"}.issubset(properties)):
            raise Denied("wispr_title_only_lookup_unavailable")
        arguments = {"query": FIXTURE_TITLE, "field": "title", "limit": 1}
        _validate_arguments(schema, arguments)
        result = await session.call_tool(FIXTURE_LOOKUP_TOOL, arguments)
        if result.isError:
            raise Denied("wispr_title_lookup_refused")
        return select_fixture_meeting(result)


async def exact_meeting_result(token, binding, *, transport=None):
    if binding.tool != MEETING_TOOL or binding.argument != MEETING_ARGUMENT:
        raise Denied("wispr_tool_not_allowed")
    async with _session(token, transport) as (session, _, tools):
        schema = _approved_capability(tools, MEETING_TOOL, binding.schema_sha256)
        if not {MEETING_ARGUMENT, "view_content"}.issubset(schema.get("properties", {})):
            raise Denied("wispr_bounded_note_read_unavailable")
        arguments = {MEETING_ARGUMENT: binding.note_id, "view_content": {"char_limit": MEETING_CONTENT_LIMIT}}
        _validate_arguments(schema, arguments)
        result = await session.call_tool(MEETING_TOOL, arguments)
        if result.isError:
            raise Denied("wispr_exact_note_read_refused")
        return result


async def session_read(token, binding=None, *, transport=None):
    if binding is None:
        async with _session(token, transport) as (_, protocol, tools):
            return {"state": "authenticated_mcp_discovery", "protocol": protocol,
                    "tools": [describe(tool) for tool in tools.values()]}
    result = await exact_meeting_result(token, binding, transport=transport)
    return normalize(result, binding) if isinstance(binding, NoteBinding) else inspect_shape(result, binding)


def record(service, account, binding, observation):
    authority = Authority("wispr-connector", "mcp-provider-wispr", digest(account), "observed_fact",
                          frozenset({"activity.record"}), runtime_id="wispr")
    record_hash = digest(binding.note_id)
    key = digest(["wispr-note", record_hash, observation])
    prior = service.event_attribution(digest([authority.namespace, authority.scope, key]))
    stamp = observation.get("source_timestamp") or (
        prior["occurred_at"] if prior else datetime.now(UTC).isoformat()
    )
    event = envelope(authority, key, {"kind": "activity.record", "summary": "Observed Wispr Flow test note"},
                     stamp, source_record_id=record_hash, correlation_id=key,
                     evidence=[item("wispr-note:" + record_hash, canonical(observation), "tool_output")])
    receipt = service.ingest(event, authority)
    if not accepted(receipt):
        raise Denied("wispr_ingestion_refused")
    stored = service.receipt(receipt.event_key)
    return {"state": "exact_note_ingested", "record_sha256": record_hash, "event_key": receipt.event_key,
            "receipt": receipt.status, "durable_readback": bool(stored and accepted(stored)),
            "source_time_basis": observation["time_basis"],
            "graph_revision": service.graph_version().graph_revision}


def parser(actions):
    command = actions.add_parser("wispr", help="Independent Wispr OAuth and approved exact-note reads")
    command.add_argument("--credential-dir", type=Path, required=True)
    command.add_argument("--account", required=True, help="Local alias for the dedicated fixture account")
    phases = command.add_subparsers(dest="wispr_phase", required=True)
    login = phases.add_parser("login")
    login.add_argument("--authorize-login", action="store_true")
    login.add_argument("--allow-refresh", action="store_true", help="Request the approved offline_access scope")
    phases.add_parser("status")
    disconnect = phases.add_parser("disconnect")
    disconnect.add_argument("--authorize-revocation", action="store_true")
    discovery = phases.add_parser("discover")
    discovery.add_argument("--authorize-discovery", action="store_true")
    discovery.add_argument("--authorize-refresh", action="store_true")
    inspect_note = phases.add_parser("inspect-note")
    inspect_note.add_argument("--authorize-exact-read", action="store_true")
    inspect_note.add_argument("--authorize-refresh", action="store_true")
    observe = phases.add_parser("observe")
    observe.add_argument("--data-dir", type=Path, required=True)
    observe.add_argument("--authorize-exact-read", action="store_true")
    observe.add_argument("--authorize-refresh", action="store_true")
    observe.add_argument("--repeat", type=int, choices=range(1, 11), default=1)
    observe.add_argument("--interval-seconds", type=int, default=30)


async def run(args):
    phase = args.wispr_phase
    if not re.fullmatch(r"[A-Za-z0-9_.-]{1,80}", args.account):
        raise Denied("wispr_invalid_account_alias")
    with oauth.credential_store(args.credential_dir) as store:
        if phase == "status":
            grant = store.load(args.account)
            return grant.health() if grant else {"state": "disconnected"}
        if phase == "disconnect":
            return await oauth.disconnect(store, args.account, args.authorize_revocation)
        if phase == "login":
            if not args.authorize_login:
                raise Denied("wispr_login_approval_required")
            existing = store.load(args.account) is not None
            grant = await oauth.login(store, args.account, offline=args.allow_refresh)
            return {"registration": "reused" if existing else "created", "callback": oauth.CALLBACK,
                    "issuer": oauth.ISSUER, **grant.health()}
        if phase == "discover":
            if not args.authorize_discovery:
                raise Denied("wispr_discovery_approval_required")
            token = await oauth.access(store, args.account, args.authorize_refresh)
            return await session_read(token)
        if not args.authorize_exact_read:
            raise Denied("wispr_exact_note_approval_required")
        if phase == "inspect-note":
            try:
                request = NoteRequest.model_validate_json(store.read(BINDING_FILE) or b"")
            except ValidationError:
                raise Denied("wispr_exact_note_binding_required") from None
            token = await oauth.access(store, args.account, args.authorize_refresh)
            return await session_read(token, request)
        if args.interval_seconds < 5 or args.interval_seconds > 3600:
            raise Denied("wispr_poll_interval_out_of_range")
        private = args.credential_dir.resolve()
        graph = args.data_dir.resolve()
        if private == graph or private in graph.parents or graph in private.parents:
            raise Denied("wispr_credentials_and_graph_must_be_separate")
        try:
            binding = NoteBinding.model_validate_json(store.read(BINDING_FILE) or b"")
        except ValidationError:
            raise Denied("wispr_exact_note_binding_required") from None
        from watchforge.service import WatchForge

        receipts = []
        for index in range(args.repeat):
            if index:
                await anyio.sleep(args.interval_seconds)
            try:
                token = await oauth.access(store, args.account, args.authorize_refresh)
                observation = await session_read(token, binding)
                with WatchForge(args.data_dir) as service:
                    receipts.append(record(service, args.account, binding, observation))
            except Denied as error:
                if not receipts:
                    raise
                return {"state": "partial", "error": str(error), "receipts": receipts}
        return {"state": "observed", "receipts": receipts}
