"""Streamable HTTP MCP tools for the local Oculet application."""

from contextvars import ContextVar
from datetime import datetime
from typing import Annotated

from anyio import to_thread
from mcp import types
from mcp.server.lowlevel import Server
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from mcp.server.transport_security import TransportSecuritySettings
from pydantic import AwareDatetime, Field, StringConstraints, ValidationError
import relate
from starlette.datastructures import Headers
from starlette.responses import JSONResponse

from watchforge.business_contracts import ProposedAction, Window
from watchforge.models import Contract, Digest, Identifier, Quantity, Sequence, ShortText
from watchforge.resolution_contracts import AgentProposalInput, ProposalRef
from watchforge.security import canonical
from watchforge.store import StoreUnavailable

from . import extraction
from .events import envelope, item
from .health import Health
from .identity import Denied, Principal, Registry
from .models import Extraction

principal_in_request: ContextVar[Principal] = ContextVar("watchforge_principal")
TEXT = Annotated[str, StringConstraints(max_length=8000)]


class Empty(Contract):
    pass


class ReadEntity(Contract):
    entity_id: Identifier


class ReadImpact(ReadEntity):
    depth: Annotated[int, Field(ge=1, le=4, strict=True)] = 4
    limit: Annotated[int, Field(ge=1, le=40, strict=True)] = 20


class ReadFinding(Contract):
    id: Digest


class RelevantContext(Contract):
    ids: Annotated[tuple[Identifier, ...], Field(max_length=20)] = ()
    keyword: Annotated[str, Field(min_length=1, max_length=120)] | None = None
    expand: bool = True
    limit: Annotated[int, Field(strict=True, ge=1, le=40)] = 20


class ReadReceipt(Contract):
    event_key: Digest


class Report(Contract):
    event_id: Identifier
    occurred_at: AwareDatetime
    entity_id: Identifier
    summary: ShortText
    content: TEXT = ""


class Interpretation(Contract):
    event_id: Identifier
    occurred_at: AwareDatetime
    evidence_id: Digest
    extraction: Extraction


class BusinessUpdate(Contract):
    event_id: Identifier
    occurred_at: AwareDatetime
    entity_id: Identifier
    title: ShortText
    source_revision: Sequence
    content: TEXT = ""


class MilestoneUpdate(BusinessUpdate):
    available_at: AwareDatetime | None


class CommitmentUpdate(BusinessUpdate):
    due_at: AwareDatetime | None


class ActionReport(BusinessUpdate):
    action: ProposedAction


class Reservation(Contract):
    event_id: Identifier
    occurred_at: AwareDatetime
    resource_id: Identifier
    reservation_id: Identifier


class Reserve(Reservation):
    quantity: Quantity
    window: Window | None = None
    unit: Identifier | None = None


TOOL_MODELS = {
    "get_agent_identity": (Empty, "Read the principal, runtime and bound local session."),
    "get_context": (ReadEntity, "Read scoped current context and shared dependency references."),
    "get_entity": (ReadEntity, "Read an explicitly shared entity's current state."),
    "get_impact": (ReadImpact, "Read bounded direct dependency paths and timeline uncertainty."),
    "get_receipt": (ReadReceipt, "Read a durable receipt belonging to this source identity."),
    "get_integration_status": (Empty, "Read the authenticated session status and observation coverage."),
    "get_business_impact": (ReadEntity, "Read scoped connected impact and business responsibilities."),
    "get_conflicts": (Empty, "Read bounded findings visible to this principal."),
    "get_conflict": (ReadFinding, "Read one scoped consistency finding."),
    "get_relevant_context": (RelevantContext, "Retrieve scoped exact or keyword context and connected entities."),
    "get_policies": (ProposedAction, "Read the policy decision for a scoped proposed action."),
    "propose_action": (ProposedAction, "Preview a business action against current rules without executing it."),
    "check_conflicts": (ProposedAction, "Preview conflicts and evidence for a scoped proposed action."),
    "report_activity": (Report, "Record an authorized agent activity with source evidence."),
    "report_interpretation": (Interpretation, "Record a grounded claim about explicitly granted message evidence."),
    "report_outcome": (Report, "Record an authorized agent-reported outcome."),
    "report_action": (ActionReport, "Report a scoped structured business action as a claim."),
    "record_decision": (BusinessUpdate, "Record an agent-claimed decision revision within scope."),
    "record_commitment": (CommitmentUpdate, "Record an agent-claimed commitment and due date."),
    "update_milestone": (MilestoneUpdate, "Record an agent-claimed milestone revision."),
    "reserve_resource": (Reserve, "Request a scoped internal integer resource reservation."),
    "release_resource": (Reservation, "Release this principal's scoped internal reservation."),
}
RESOLUTION_TOOLS = {
    "propose_resolution": (AgentProposalInput, "Suggest a scoped internal resolution for an existing conflict."),
    "get_resolution_status": (ProposalRef, "Read your scoped proposal status and version."),
}
READ_TOOLS = frozenset(name for name in TOOL_MODELS if name.startswith("get_")) | {"propose_action", "check_conflicts"}
WRITE_KINDS = {
    "report_activity": "activity.record", "report_outcome": "activity.record",
    "report_interpretation": "activity.record",
    "report_action": "entity.revise",
    "record_decision": "entity.revise", "record_commitment": "entity.revise",
    "update_milestone": "entity.revise", "reserve_resource": "resource.reserve",
    "release_resource": "resource.release",
}


def contracts(*, resolutions=False):
    models = TOOL_MODELS | RESOLUTION_TOOLS if resolutions else TOOL_MODELS
    return [{"name": name, "description": desc, "inputSchema": shape.model_json_schema()}
            for name, (shape, desc) in models.items()]


def _shared_entity(value):
    output = value.model_dump(mode="json")
    if output["current"] is not None:
        revision = output["current"]
        revision["fields"].pop("details", None)
        revision["fields"].pop("business", None)
        for key in ("event_key", "source_record_id", "source_scope", "correlation_id", "causation_id"):
            revision.pop(key)
    return output


class IntegrationServer:
    def __init__(self, service, registry: Registry, health: Health, *, resolutions=None):
        self.service = service
        self.registry = registry
        self.health = health
        self.resolutions = resolutions
        protocol = Server("watchforge", version="2.0.0", instructions="Use only your scoped business context.")
        self.manager = StreamableHTTPSessionManager(
            protocol, json_response=True, stateless=True, max_request_body_size=131072,
            security_settings=TransportSecuritySettings(allowed_hosts=[
                "127.0.0.1", "127.0.0.1:*", "localhost", "localhost:*",
            ], allowed_origins=[]),
        )

        @protocol.list_tools()
        async def list_tools():
            principal = principal_in_request.get()
            return [types.Tool.model_validate(tool) for tool in contracts(resolutions=self.resolutions is not None)
                    if self._allowed(principal, tool["name"])]

        @protocol.call_tool(validate_input=False)
        async def call(name, arguments):
            principal = principal_in_request.get()
            try:
                definitions = TOOL_MODELS | RESOLUTION_TOOLS
                if name not in definitions or not self._allowed(principal, name):
                    raise Denied("permission_denied")
                model = definitions[name][0].model_validate(arguments)
                data = await to_thread.run_sync(self.perform, principal, name, model)
                if len(canonical(data).encode("utf-8")) > 131072:
                    raise Denied("result_exceeds_bound")
                return data
            except ValidationError:
                return self.error("invalid_arguments")
            except Denied as error:
                return self.error(str(error))
            except (StoreUnavailable, relate.Error):
                return self.error("graph_unavailable")

    @staticmethod
    def error(code):
        return types.CallToolResult(isError=True, content=[types.TextContent(type="text", text=code)])

    def _allowed(self, principal, name):
        if name in RESOLUTION_TOOLS:
            return self.resolutions is not None and principal.role == "agent"
        if name in READ_TOOLS:
            return principal.role != "observer"
        if name == "report_interpretation" and not principal.interpretation_evidence:
            return False
        return principal.role == "agent" and WRITE_KINDS.get(name) in principal.event_kinds

    async def handle(self, scope, receive, send):
        headers = Headers(scope=scope)
        if (scope.get("client") or ("",))[0] not in {"127.0.0.1", "::1"}:
            return await JSONResponse({"detail": "local_peer_required"}, 403)(scope, receive, send)
        if headers.get("origin"):
            return await JSONResponse({"detail": "origin_not_allowed"}, 403)(scope, receive, send)
        try:
            principal = self.registry.authenticate(headers.get("authorization", ""))
            if principal.role == "observer":
                raise Denied("unauthorized")
        except Denied:
            return await JSONResponse({"detail": "unauthorized"}, 401,
                                      headers={"WWW-Authenticate": "Bearer"})(scope, receive, send)
        self.health.mark(principal)
        reset = principal_in_request.set(principal)
        try:
            return await self.manager.handle_request(scope, receive, send)
        finally:
            principal_in_request.reset(reset)

    def perform(self, principal, name, args):
        if name in RESOLUTION_TOOLS:
            if not self._allowed(principal, name):
                raise Denied("permission_denied")
            return (self.resolutions.agent_propose(principal, args) if name == "propose_resolution"
                    else self.resolutions.agent_status(principal, args))
        if name in {"propose_action", "check_conflicts", "get_policies"}:
            preview = self.service.preview_action(principal, args)
            if name == "get_policies":
                preview.pop("findings")
            return preview
        if name in READ_TOOLS:
            return self._read(principal, name, args)
        if name == "report_interpretation":
            if args.evidence_id not in principal.interpretation_evidence:
                raise Denied("permission_denied")
            receipt = extraction.record(self.service, principal.authority(), args.evidence_id, args.event_id,
                                        args.occurred_at.isoformat(), args.extraction)
            self.health.mark(principal, receipt.event_key)
            return {"contract_version": 2, **receipt.model_dump(mode="json")}
        entity_id = getattr(args, "entity_id", None)
        if entity_id is not None and entity_id not in principal.writable:
            raise Denied("permission_denied")
        if isinstance(args, Reservation) and args.resource_id not in principal.resource_ids:
            raise Denied("permission_denied")
        evidence = getattr(args, "content", "") or getattr(args, "summary", "") or getattr(args, "title", "")
        record = None
        if isinstance(args, Report):
            payload = {"kind": "activity.record", "summary": args.summary, "related_entity_id": entity_id}
        elif isinstance(args, ActionReport):
            if args.action.target not in principal.readable | principal.resource_ids:
                raise Denied("permission_denied")
            payload = {"kind": "entity.revise", "entity_id": entity_id, "entity_kind": "Action",
                       "title": args.title, "business": {"action": args.action.model_dump(mode="json"),
                                                         "purpose": args.action.purpose,
                                                         "window": args.action.window.model_dump(mode="json")
                                                         if args.action.window else None}}
            record = entity_id
        elif isinstance(args, Reservation):
            payload = {"kind": WRITE_KINDS[name], **args.model_dump(exclude={"event_id", "occurred_at"})}
            evidence = "Internal agent reservation command"
        else:
            entity_kind = {"update_milestone": "Milestone", "record_commitment": "Commitment",
                           "record_decision": "Decision"}[name]
            payload = {"kind": "entity.revise", "entity_id": entity_id,
                       "entity_kind": entity_kind, "title": args.title}
            for field in ("available_at", "due_at"):
                if hasattr(args, field):
                    value: datetime | None = getattr(args, field)
                    payload[field] = value.isoformat() if value else None
            record = entity_id
        raw = envelope(principal.authority(), args.event_id, payload, args.occurred_at.isoformat(),
                       source_record_id=record, source_revision=getattr(args, "source_revision", None),
                       evidence=[item("runtime-report:" + args.event_id, evidence, "tool_output")])
        receipt = self.service.ingest(raw, principal.authority(),
                                      reservation_principal=principal if isinstance(args, Reservation) else None)
        self.health.mark(principal, receipt.event_key)
        return {"contract_version": 2, **receipt.model_dump(mode="json")}

    def _read(self, principal, name, args):
        if name in {"get_conflict", "get_conflicts"}:
            output = self.service.conflicts(principal.readable | principal.resource_ids,
                                            identity=getattr(args, "id", None))
            if name == "get_conflict" and not output["findings"]:
                raise Denied("not_found")
            return output
        if name == "get_business_impact":
            output = self.service.blast_radius(args.entity_id, principal.readable)
            if output is None:
                raise Denied("not_found")
            output["root"] = _shared_entity(output["root"])
            for affected in output["affected"]:
                affected["entity"] = _shared_entity(affected["entity"])
            for item in output["business_context"]:
                item["business_entity"] = _shared_entity(item["business_entity"])
            return output
        if name == "get_relevant_context":
            output = self.service.relevant_context(principal, args)
            output["entities"] = [_shared_entity(e) for e in output["entities"]]
            return output
        if name in {"get_agent_identity", "get_integration_status"}:
            return {"contract_version": 2, **self.health.entry(principal)}
        if name == "get_receipt":
            owner = self.service.event_attribution(args.event_key)
            if owner is None or (owner["actor_id"], owner["source_namespace"], owner["source_scope"]) != (
                    principal.id, principal.namespace, principal.scope):
                raise Denied("not_found")
            return {"contract_version": 2, **self.service.receipt(args.event_key).model_dump(mode="json")}
        if args.entity_id not in principal.readable:
            raise Denied("not_found")
        if name in {"get_entity", "get_context"}:
            context = self.service.context(args.entity_id)
            if context is None:
                raise Denied("not_found")
            links = [link.model_dump(mode="json") for link in context.relationships
                     if {link.subject_id, link.object_id} <= principal.readable]
            result = {"contract_version": 2, "graph_revision": context.graph_revision,
                      "entity": _shared_entity(context.entity)}
            if name == "get_context":
                result.update(relationships=links, completeness="scoped",
                              truncated=context.truncated)
            return result
        impact = self.service.impact(args.entity_id, args.depth, args.limit)
        if impact is None:
            raise Denied("not_found")
        affected = []
        for target in impact.affected:
            paths = [path.model_dump(mode="json") for path in target.paths
                     if set(path.entity_ids) <= principal.readable]
            if paths:
                timeline = target.timeline
                if timeline in {"clear", "conflict"} and all(path["uncertain"] for path in paths):
                    timeline = "unknown"
                affected.append({"entity": _shared_entity(target.entity), "paths": paths, "timeline": timeline})
        return {"contract_version": 2, "graph_revision": impact.graph_revision, "root": _shared_entity(impact.root),
                "affected": affected, "completeness": "scoped", "depth_limit": args.depth,
                "result_limit": args.limit}
