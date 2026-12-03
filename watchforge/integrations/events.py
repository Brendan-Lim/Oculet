"""Shared source binding and full bounded content ingestion."""

from datetime import UTC, datetime
import hashlib
from threading import Lock
from typing import Annotated, Literal

from pydantic import AwareDatetime, Field, StringConstraints

from watchforge.models import Authority, Contract, Identifier
from watchforge.security import digest, redact

MAX_CONTENT_BYTES = 524288
CHUNK_CHARS = 12000
_OBSERVATION_LOCK = Lock()


class Observation(Contract):
    observation_id: Identifier
    activity: Literal["session.start", "session.stop", "tool.start", "tool.result", "tool.error", "message", "progress"]
    observed_session_id: Identifier | None = None
    time_basis: Literal["runtime_reported", "received"] = "runtime_reported"
    occurred_at: AwareDatetime
    entity_id: Identifier | None = None
    content: Annotated[str, StringConstraints(max_length=MAX_CONTENT_BYTES)]
    format: Literal["message", "tool_output", "structured_record"] = "structured_record"


def envelope(authority: Authority, identity, payload, occurred_at, *, source_record_id=None,
             source_revision=None, evidence=(), correlation_id=None):
    return {"schema_version": 1, "event_id": identity, "source_namespace": authority.namespace,
            "source_scope": authority.scope, "source_record_id": source_record_id or identity,
            "source_revision": source_revision, "actor_id": authority.actor_id, "agent_id": authority.agent_id,
            "runtime_id": authority.runtime_id, "session_id": authority.session_id,
            "occurred_at": occurred_at, "observed_at": datetime.now(UTC).isoformat(),
            "verification": authority.verification, "payload": payload,
            "correlation_id": correlation_id, "evidence": list(evidence)}


def item(key, content, kind="structured_record"):
    return {"id": "primary", "source_ref": key, "content": content, "format": kind}


def activity_events(authority, identity, summary, occurred_at, text, kind, related=None, session=None):
    if len(text.encode("utf-8")) > MAX_CONTENT_BYTES:
        raise ValueError("content_too_large")
    text = redact(text)
    payload = {"kind": "activity.record", "summary": summary[:200], "related_entity_id": related}
    stable = digest([identity, session])
    if len(text) <= CHUNK_CHARS:
        return [envelope(authority, identity, payload, occurred_at,
                         evidence=[item("observation:" + identity, text, kind)], correlation_id=session)]
    chunks = [text[at:at + CHUNK_CHARS] for at in range(0, len(text), CHUNK_CHARS)]
    # Chunk identities do not depend on the content. An inconsistent replay must quarantine.
    result = [envelope(authority, digest([stable, index]), payload, occurred_at,
                       evidence=[item("chunk:" + str(index), chunk, kind)], correlation_id=stable)
              for index, chunk in enumerate(chunks)]
    import json
    manifest = {"kind": "chunk_manifest", "bytes": len(text.encode()), "chunks": [row["event_id"] for row in result],
                "sha256": hashlib.sha256(text.encode()).hexdigest(), "reported_session": session}
    result.append(envelope(authority, identity, payload, occurred_at,
                           evidence=[item("manifest:" + identity, json.dumps(manifest, separators=(",", ":")))],
                           correlation_id=stable))
    return result


def accepted(receipt):
    return receipt.status == "accepted" or (
        receipt.status == "duplicate" and receipt.original_status == "accepted"
    )


def observe(service, principal, observation: Observation):
    if principal.role != "observer" or "activity.record" not in principal.event_kinds:
        raise PermissionError("permission_denied")
    if observation.entity_id is not None and observation.entity_id not in principal.writable:
        raise PermissionError("permission_denied")
    authority = principal.authority()
    summary = "Runtime " + observation.activity
    arguments = (observation.content, observation.format, observation.entity_id, observation.observed_session_id)
    stamp = observation.occurred_at.isoformat()
    # The first receipt anchors time if the runtime has no source timestamp.
    with _OBSERVATION_LOCK:
        events = activity_events(authority, observation.observation_id, summary, stamp, *arguments)
        if observation.time_basis == "received":
            for raw in events:
                key = digest([authority.namespace, authority.scope, raw["event_id"]])
                prior = service.event_attribution(key)
                if prior:
                    events = activity_events(authority, observation.observation_id, summary,
                                             prior["occurred_at"], *arguments)
                    break
        receipt = None
        for raw in events:
            receipt = service.ingest(raw, authority)
            if not accepted(receipt):
                return {"status": "partial", "complete": False, "receipt": receipt.model_dump(mode="json")}
        return {"status": "captured", "complete": True, "chunks": max(0, len(events) - 1),
                "receipt": receipt.model_dump(mode="json")}
