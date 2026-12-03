"""Opt-in read of one explicitly authorized Viktor run through MCP."""

from datetime import UTC, datetime
import json
import os
import re
import stat

from mcp.types import TextContent
from pydantic import AwareDatetime, TypeAdapter, ValidationError

from watchforge.models import Authority
from watchforge.security import canonical, digest

from .events import accepted, envelope, item
from .identity import Denied
from .mcp_client import MCPDestination, OutboundMCP, VIKTOR_MCP

RECORD_ID = re.compile(r"[A-Za-z0-9_.:-]{1,128}")
STATUS = frozenset({"pending", "queued", "running", "completed", "requires_action", "failed", "cancelled", "timed_out"})
TIMESTAMP = TypeAdapter(AwareDatetime)


def read_credential(path):
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as handle:
            info = os.fstat(handle.fileno())
            if not stat.S_ISREG(info.st_mode) or (os.name == "posix" and
                    (info.st_uid != os.getuid() or info.st_mode & 0o077)):
                raise ValueError
            value = handle.read(2049)
        if len(value) > 2048:
            raise ValueError
        token = value.decode("ascii").strip()
        if not re.fullmatch(r"[A-Za-z0-9._~+/=-]{20,2048}", token):
            raise ValueError
        return token
    except (OSError, ValueError):
        raise Denied("invalid_provider_credential_file") from None


class ViktorRun:
    def __init__(self, workspace, run_id, token, *, transport=None):
        if not RECORD_ID.fullmatch(workspace) or not RECORD_ID.fullmatch(run_id):
            raise Denied("invalid_provider_binding")
        self.run_id = run_id
        self.authority = Authority("viktor-connector", "mcp-provider-viktor", digest(workspace), "observed_fact",
                                   frozenset({"activity.record"}), runtime_id="viktor")
        schema = {"type": "object", "properties": {"run_id": {"const": run_id}},
                  "required": ["run_id"], "additionalProperties": False}
        self.client = OutboundMCP(MCPDestination(url=VIKTOR_MCP, provider="viktor", allowed_tools={"get_run": schema}),
                                  token, transport=transport)

    def normalize(self, result):
        try:
            data = result.structuredContent
            if data is None and len(result.content) == 1 and isinstance(result.content[0], TextContent):
                data = json.loads(result.content[0].text)
            if not isinstance(data, dict):
                raise ValueError
            run = data.get("run", data)
            status = run["status"]
            if run["id"] != self.run_id or status not in STATUS:
                raise ValueError
            raw_time = run.get("updated_at") or run.get("completed_at")
            if not isinstance(raw_time, str):
                raise ValueError
            timestamp: datetime = TIMESTAMP.validate_python(raw_time)
            return {"status": status, "updated_at": timestamp.astimezone(UTC).isoformat()}
        except (ValueError, TypeError, KeyError, ValidationError):
            raise Denied("provider_invalid_run_response") from None

    async def capture(self, service):
        result = await self.client.run("get_run", {"run_id": self.run_id}, decode=self.normalize)
        observation = result["observation"]
        key = digest(["viktor-run", self.run_id, observation])
        event = envelope(self.authority, key, {"kind": "activity.record", "summary": "Viktor reported a run status"},
                         observation["updated_at"], source_record_id=self.run_id, correlation_id=key,
                         evidence=[item("viktor:run:" + key, canonical(observation), "tool_output")])
        receipt = service.ingest(event, self.authority)
        if not accepted(receipt):
            raise Denied("provider_observation_not_accepted")
        stored = service.receipt(receipt.event_key)
        manifest = self.client.tool_manifest or {}
        return {"provider": "viktor", "tool": "get_run", "tool_schema_sha256": digest(manifest.get("get_run")),
                "accepted_input_shape": {"run_id": "exact authorized ID"},
                "correlation_id": key, "record_sha256": digest(self.run_id), "status": observation["status"],
                "source_timestamp": observation["updated_at"], "event_key": receipt.event_key,
                "receipt": receipt.status, "graph_revision": service.graph_version().graph_revision,
                "classification": "observed_provider_status", "local_receipt_readback": bool(stored and accepted(stored))}
