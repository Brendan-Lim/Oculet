"""Relate-backed connector journal and deterministic recovery."""

from datetime import UTC, datetime, timedelta
import json
from threading import Lock

from pydantic import ValidationError

from watchforge.models import Authority, utc_text
from watchforge.repository import create_node, properties, rows, update_node
from watchforge.security import canonical, digest, redact, trusted_event

from .events import accepted
from .identity import Denied, Principal

MAX_BATCH_BYTES = 4000000
MAX_BATCH_ITEMS = 512


def _binding(authority):
    if (not isinstance(authority, Authority) or authority.verification != "observed_fact" or
            authority.namespace not in {"gmail", "github"} or authority.runtime_id != authority.namespace or
            authority.agent_id is not None):
        raise Denied("source_binding_required")
    return "connector:" + digest([authority.namespace, authority.scope, authority.actor_id])


def state(conn, authority):
    key = _binding(authority)
    stored = properties(conn, "ConnectorState", key)
    if stored is None:
        return {"cursor": None, "position": 0, "batch": None,
                "completeness": "unverified", "last_error": None, "last_sync": None, "retry_at": None}
    return {"cursor": stored.get("provider_cursor"), "position": stored["position"],
            "batch": json.loads(stored["batch_json"]) if "batch_json" in stored else None,
            "completeness": stored["completeness"], "last_error": stored.get("last_error"),
            "last_sync": stored.get("last_sync"), "retry_at": stored.get("retry_at")}


def _safe_cursor(cursor):
    if not isinstance(cursor, str) or not 1 <= len(cursor) <= 512 or any(
            not 33 <= ord(char) <= 126 for char in cursor) or redact(cursor) != cursor:
        raise Denied("invalid_provider_cursor")
    return cursor


def prepare(authority, records, next_cursor, gap):
    _binding(authority)
    _safe_cursor(next_cursor)
    if gap not in {None, "history_expired", "source_snapshot_gap"}:
        raise Denied("invalid_gap")
    if len(records) > MAX_BATCH_ITEMS:
        raise Denied("batch_exceeds_limit")
    entries = []
    for raw in records:
        try:
            event = trusted_event(raw, authority).model_dump(mode="json")
            entries.append({"event": event})
        except (ValueError, PermissionError, ValidationError):
            entries.append({"problem": "invalid_source_record"})
    output = {"next_cursor": next_cursor, "entries": entries, "gap": gap, "index": 0}
    if len(canonical(output).encode()) > MAX_BATCH_BYTES:
        raise Denied("batch_exceeds_limit")
    output["id"] = digest([next_cursor, entries, gap])
    return output


def stage(conn, authority, expected_cursor, batch):
    key = _binding(authority)
    current = state(conn, authority)
    if current["batch"] is not None or current["cursor"] != expected_cursor:
        raise Denied("source_position_changed")
    props = {"batch_json": canonical(batch), "last_error": None, "retry_at": None}
    if properties(conn, "ConnectorState", key) is None:
        create_node(conn, "SourceStream:ConnectorState", {
            "id": key, "provider": authority.namespace, "scope": authority.scope, "position": 0,
            "completeness": "unverified", **props,
        })
    else:
        update_node(conn, "ConnectorState", key, props)


def _audit(conn, key, batch_id, position, reason, actor):
    ident = digest([key, batch_id, position, reason])
    if properties(conn, "ConnectorGap", ident) is None:
        create_node(conn, "Quarantine:ConnectorGap", {
            "id": ident, "connector_key": key, "batch_id": batch_id, "source_position": position,
            "reason": reason, "acknowledged_by": actor, "completeness": "partial",
            "recorded_at": utc_text(datetime.now(UTC)),
        })


def _at(conn, authority, batch_id, slot):
    current = state(conn, authority)
    batch = current["batch"]
    if not batch or batch["id"] != batch_id or batch["index"] != slot:
        raise Denied("source_position_changed")
    return _binding(authority), current, batch


def advance(conn, authority, batch_id, index, mode, value, operator=None):
    key, current, batch = _at(conn, authority, batch_id, index)
    last = current["position"]
    props = {}
    if mode == "block":
        if value not in {"invalid_source_record", "deferred", "rejected", "quarantined", "failed", "duplicate"}:
            raise Denied("invalid_connector_error")
        update_node(conn, "ConnectorState", key, {"last_error": value})
        return
    if mode in {"accept", "repair"}:
        if index >= len(batch["entries"]):
            raise Denied("source_position_changed")
        last += 1
        if mode == "repair":
            if (not isinstance(operator, Principal) or operator.role != "operator" or operator.revoked
                    or operator.expires_at <= datetime.now(UTC)):
                raise Denied("repair_requires_operator")
            if current["last_error"] not in {"invalid_source_record", "deferred", "rejected", "quarantined", "duplicate"}:
                raise Denied("repair_requires_recorded_gap")
            if not isinstance(value, str) or not 5 <= len(value) <= 256:
                raise Denied("repair_reason_required")
            _audit(conn, key, batch_id, last, redact(value), operator.id)
            props["completeness"] = "partial"
        else:
            event = batch["entries"][index].get("event")
            if not event:
                raise Denied("missing_committed_receipt")
            expected_key = digest([authority.namespace, authority.scope, event["event_id"]])
            if value != expected_key:
                raise Denied("missing_committed_receipt")
            durable = properties(conn, "Event", value)
            if not durable or durable["status"] != "accepted":
                raise Denied("missing_committed_receipt")
        batch["index"] += 1
    elif mode == "finish":
        if index != len(batch["entries"]):
            raise Denied("undelivered_batch")
        if batch["gap"]:
            _audit(conn, key, batch_id, last, batch["gap"], authority.actor_id)
            props["completeness"] = "partial"
        elif current["completeness"] != "partial":
            props["completeness"] = "snapshot_and_replay"
        props.update(provider_cursor=batch["next_cursor"], last_sync=utc_text(datetime.now(UTC)))
        batch = None
    else:
        raise Denied("unsupported_operation")
    props.update(position=last, batch_json=canonical(batch) if batch else None, last_error=None)
    update_node(conn, "ConnectorState", key, props)


def mark_error(conn, authority, code, retry_after):
    key = _binding(authority)
    _safe_cursor(code)
    retry_at = utc_text(datetime.now(UTC) + timedelta(seconds=retry_after)) if retry_after else None
    if properties(conn, "ConnectorState", key) is None:
        create_node(conn, "SourceStream:ConnectorState", {
            "id": key, "provider": authority.namespace, "scope": authority.scope, "position": 0,
            "completeness": "unverified", "last_error": code, "retry_at": retry_at,
        })
    elif state(conn, authority)["batch"] is None:
        update_node(conn, "ConnectorState", key, {"last_error": code, "retry_at": retry_at})


def health(conn):
    return rows(conn, """
        MATCH (s:ConnectorState) RETURN s.provider AS provider, s.scope AS scope, s.position AS position,
            s.completeness AS completeness, s.last_sync AS last_sync, s.last_error AS last_error, s.retry_at AS retry_at,
            s.batch_json IS NOT NULL AS pending ORDER BY provider,scope LIMIT 100
    """)


class Coordinator:
    def __init__(self, service, source):
        self.service = service
        self.source = source
        self.authority = source.authority
        self._lock = Lock()

    def sync(self):
        with self._lock:
            current = self.service.connector_state(self.authority)
            if current["batch"] is None:
                if current["retry_at"] and datetime.fromisoformat(current["retry_at"]) > datetime.now(UTC):
                    raise Denied("retry_scheduled")
                try:
                    events, cursor, gap = self.source.fetch(current["cursor"])
                    self.service.stage_connector_batch(self.authority, current["cursor"], events, cursor, gap)
                except Denied as error:
                    self.service.connector_error(self.authority, str(error), getattr(error, "retry_after", None))
                    raise
            return self._resume()

    def _resume(self):
        service, owner = self.service, self.authority
        receipts = []
        while True:
            batch = service.connector_state(owner)["batch"]
            if not batch:
                break
            index = batch["index"]
            if index == len(batch["entries"]):
                service.advance_connector(owner, batch["id"], index, "finish", None)
                break
            raw = batch["entries"][index].get("event")
            if raw is None:
                service.advance_connector(owner, batch["id"], index, "block", "invalid_source_record")
                break
            receipt = service.ingest(raw, owner)
            receipts.append(receipt)
            if not accepted(receipt):
                service.advance_connector(owner, batch["id"], index, "block", receipt.status)
                break
            service.advance_connector(owner, batch["id"], index, "accept", receipt.event_key)
        return receipts
