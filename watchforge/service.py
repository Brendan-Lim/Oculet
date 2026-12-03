"""Public local domain service used by the API, fixtures and future adapters."""

from datetime import UTC, datetime
from pathlib import Path

import relate

from . import business_views, conflicts, consistency, queries
from .integrations import reconcile
from .models import Authority, EventEnvelope, Receipt, utc_text
from .repository import (
    DomainOutcome, apply_event, checkpoint, properties, quarantine, record_event,
    rows, slot_key, stream_key, update_node, workspace,
)
from .security import digest, trusted_event
from .store import GraphStore, StoreUnavailable
from .simulation_records import SimulationRecords


def _receipt(record, *, duplicate=False):
    state = record["status"]
    return Receipt(
        event_key=record["id"], status="duplicate" if duplicate else state,
        original_status=state if duplicate else None, reason=record.get("reason"),
        graph_revision=record.get("graph_revision"), payload_hash=record["payload_hash"],
        checkpoint_sequence=record.get("checkpoint_sequence"), checkpoint_cursor=record.get("checkpoint_cursor"),
    )


def _persist(conn, event, key, fingerprint, now, status, reason):
    record_event(conn, event, key, fingerprint, now)
    sequence, cursor = checkpoint(conn, event, key, accepted=status == "accepted")
    revision = workspace(conn)["graph_revision"]
    if status == "accepted":
        revision += 1
        update_node(conn, "Workspace", "watchforge", {"graph_revision": revision})
    update_node(conn, "Event", key, {
        "status": status, "reason": reason, "graph_revision": revision,
        "checkpoint_sequence": sequence, "checkpoint_cursor": cursor,
    })
    receipt = _receipt(properties(conn, "Event", key))
    conflicts.after_event(conn, event, key, receipt, now)
    return receipt


def _ingest(conn, event, key, fingerprint, now, reservation_principal=None, *, replaces=None):
    prior = properties(conn, "Event", key)
    if prior is not None:
        if prior["payload_hash"] != fingerprint:
            reason = "event_identity_conflict"
            quarantine(conn, key, fingerprint, reason, now)
            return Receipt(event_key=key, status="quarantined", reason=reason, payload_hash=fingerprint)
        if prior["status"] != "deferred":
            return _receipt(prior, duplicate=True)
    if event.checkpoint:
        claim = properties(conn, "SourceSlot", slot_key(stream_key(event), event.checkpoint.sequence))
        if claim is not None and claim["event_key"] != key:
            reason = "source_slot_conflict"
            quarantine(conn, key, fingerprint, reason, now)
            return Receipt(event_key=key, status="quarantined", reason=reason, payload_hash=fingerprint)
    record_event(conn, event, key, fingerprint, now)
    if reservation_principal is not None:
        _check_reservation_policy(conn, event, reservation_principal, datetime.fromisoformat(now))
    outcome = apply_event(conn, event, key, now, replaces=replaces)
    return _persist(conn, event, key, fingerprint, now, "accepted", outcome)


def _check_reservation_policy(conn, event, principal, when):
    from .business_contracts import ProposedAction
    p = event.payload
    if (p.kind not in {"resource.reserve", "resource.release"} or principal.role != "agent" or principal.id != event.actor_id
            or principal.revoked or principal.expires_at <= when
            or p.resource_id not in principal.resource_ids):
        raise DomainOutcome("rejected", "resource_permission_denied")
    if p.kind == "resource.release":
        action = ProposedAction(operation="internal_update", target=p.resource_id, channel="resource_release")
        verdict, _, bounded = consistency.policy_evaluation(
            conn, principal.id, principal.role, principal.scope, action, when)
        if verdict != "allow" or bounded:
            raise DomainOutcome("rejected", "resource_policy_denied_release")
        return
    resource = queries.entity(conn, p.resource_id)
    action = ProposedAction(operation="reserve_resource" if p.window else "reserve_budget",
                            target=p.resource_id, quantity=p.quantity, unit=p.unit or (resource.unit if resource else None),
                            window=p.window)
    preview = consistency.preview(conn, principal.id, principal.role, principal.scope, action, when=when)
    if preview["outcome"] != "allow_within_policy":
        if preview["outcome"] == "block" and preview["policy_decision"] == "allow":
            raise DomainOutcome("rejected", "insufficient_capacity")
        raise DomainOutcome("rejected", "resource_policy_" + preview["outcome"])


class WatchForge:
    def __init__(self, data_dir: Path | str, *, clock=None):
        self._clock = clock or (lambda: datetime.now(UTC))
        self._store = GraphStore(Path(data_dir))
        self._simulations = SimulationRecords(self._store._path.parent)

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def close(self):
        self._store.close()

    def ingest(self, raw: dict | bytes | EventEnvelope, authority: Authority | None, *, reservation_principal=None) -> Receipt:
        try:
            event = trusted_event(raw, authority)
        except (PermissionError, ValueError) as error:
            return Receipt(status="rejected", reason=str(error))
        key = digest([event.source_namespace, event.source_scope, event.event_id])
        # Delivery observations can change across retries without changing the source event.
        data = event.model_dump(mode="json", exclude={"observed_at"})
        # Omit absent optional metadata to preserve stored fingerprints on replay.
        for field in ("runtime_id", "session_id"):
            if data.get(field) is None:
                data.pop(field, None)
        # Preserve fingerprints for older event envelopes.
        for field in ("business", "unit", "window"):
            if data["payload"].get(field) is None:
                data["payload"].pop(field, None)
        data["evidence"].sort(key=lambda item: item["id"])
        fingerprint = digest(data)
        now = None

        def write(conn):
            nonlocal now
            now = utc_text(self._clock())
            return _ingest(conn, event, key, fingerprint, now, reservation_principal)

        try:
            return self._store.write(
                write,
                lambda conn, outcome: _persist(conn, event, key, fingerprint, now, outcome.status, str(outcome)),
            )
        except (relate.Error, StoreUnavailable):
            return Receipt(event_key=key, status="failed", reason="graph_unavailable", payload_hash=fingerprint)

    def preview_action(self, principal, action):
        from .business_contracts import ProposedAction
        from .integrations.identity import Denied, Principal
        action = ProposedAction.model_validate(action)
        if (not isinstance(principal, Principal) or principal.role not in {"agent", "operator"}
                or principal.revoked or principal.expires_at <= self._clock()
                or action.target not in principal.readable | principal.resource_ids):
            raise Denied("permission_denied")
        return self._store.read(consistency.preview, principal.id, principal.role, principal.scope,
                                action, principal.readable | principal.resource_ids, self._clock())

    def conflicts(self, scope=None, limit=40, identity=None):
        queries._limit(limit, queries.MAX_PAGE)
        return self._store.read(lambda conn: conflicts.list_findings(conn, scope, limit=limit, identity=identity))

    def consistency_coverage(self, limit=40):
        queries._limit(limit, queries.MAX_PAGE)
        return self._store.read(conflicts.coverage, limit)

    def conflict_history(self, identity, limit=40):
        queries._limit(limit, queries.MAX_PAGE)
        return self._store.read(conflicts.finding_history, identity, limit)

    def relevant_context(self, principal, request):
        return self._store.read(business_views.relevant_context, request, principal)

    def blast_radius(self, identity, scope=None, limit=40):
        queries._limit(limit, queries.MAX_PAGE)
        return self._store.read(business_views.blast_radius, identity, scope, limit)

    def metrics(self, registry_entries=()):
        return self._store.read(business_views.metrics, registry_entries, self._simulations.ids())

    def graph_version(self):
        return self._store.read(queries.graph_version)

    def entity(self, entity_id):
        return self._store.read(queries.entity, entity_id)

    def context(self, entity_id, limit=40):
        return self._store.read(queries.context, entity_id, limit)

    def history(self, entity_id, limit=40):
        return self._store.read(queries.history, entity_id, limit)

    def projection(self, limit=40):
        return self._store.read(queries.projection, limit)

    def impact(self, entity_id, depth=4, limit=40):
        return self._store.read(queries.impact, entity_id, depth, limit)

    def evidence(self, evidence_id):
        return self._store.read(queries.evidence, evidence_id)

    def extraction_status(self, evidence_id):
        return self._store.read(queries.extraction_status, evidence_id)

    def receipt(self, event_key):
        raw = self._store.read(properties, "Event", event_key)
        return _receipt(raw) if raw else None

    def event_attribution(self, event_key):
        raw = self._store.read(properties, "Event", event_key)
        if raw is None:
            return None
        return {key: raw.get(key) for key in (
            "actor_id", "agent_id", "source_namespace", "source_scope", "runtime_id", "session_id", "ingested_at", "occurred_at", "correlation_id",
        )}

    def activity(self, limit=40, status=None):
        return self._store.read(queries.activity, limit, status)

    def reconciliation(self, authority: Authority, limit=40):
        return self._store.read(queries.reconciliation, authority, limit)

    def connector_state(self, authority: Authority):
        return self._store.read(reconcile.state, authority)

    def stage_connector_batch(self, authority, expected_cursor, records, next_cursor, gap=None):
        batch = reconcile.prepare(authority, records, next_cursor, gap)
        return self._store.write(
            lambda conn: reconcile.stage(conn, authority, expected_cursor, batch), None,
        )

    def advance_connector(self, authority, batch_id, index, mode, value, operator=None):
        return self._store.write(
            lambda conn: reconcile.advance(conn, authority, batch_id, index, mode, value, operator), None,
        )

    def connector_error(self, authority, code, retry_after=None):
        return self._store.write(lambda conn: reconcile.mark_error(conn, authority, code, retry_after), None)

    def integration_status(self):
        from datetime import timedelta
        result = self._store.read(reconcile.health)
        present = {row["provider"] for row in result}
        for row in result:
            if row["last_error"]:
                row["state"] = "degraded"
            elif not row["last_sync"]:
                row["state"] = "configured_unverified"
            elif datetime.now(UTC) - datetime.fromisoformat(row["last_sync"]) > timedelta(minutes=15):
                row["state"] = "stale"
            else:
                row["state"] = "authenticated"
        for provider in sorted({"gmail", "github", "ollama", "openai", "anthropic"} - present):
            result.append({"provider": provider, "state": "blocked", "reason": "no_verified_local_session"})
        return result

    def direct_integration_status(self):
        def read(conn):
            return [{
                "provider": provider,
                "adapter_available": True,
                "configuration": "unknown",
                "authorization": "unknown",
                "credential_expires_at": None,
                "last_authorized_read_at": None,
                "last_recorded_receipt": next(iter(rows(conn, """
                    MATCH (e:Event {source_namespace:$namespace, actor_id:$actor, status:'accepted',
                                    verification:'observed_fact', event_kind:'activity.record'})
                    RETURN e.ingested_at AS recorded_at, e.graph_revision AS graph_revision
                    ORDER BY recorded_at DESC, e.id LIMIT 1
                """, namespace=f"mcp-provider-{provider}", actor=f"{provider}-connector")), None),
                "scheduled_sync_available": False,
            } for provider in ("wispr", "viktor")]
        # The standalone exact-read commands own credential state; the server only sees durable receipts.
        return self._store.read(read)
