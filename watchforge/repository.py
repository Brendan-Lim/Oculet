"""Persist immutable facts and project effective state inside one writer transaction."""

from collections import defaultdict
from datetime import UTC, datetime
import hashlib
import json
from typing import get_args

from .models import EntityKind, EventEnvelope, RelationshipKind, utc_text
from .security import canonical, digest

TRUST = {"ai_interpretation": 0, "agent_claim": 1, "observed_fact": 2, "founder_confirmed": 3}


class DomainOutcome(Exception):
    def __init__(self, status, reason):
        super().__init__(reason)
        self.status = status


def rows(conn, query, **params):
    return conn.execute(query, params).fetchall()


def one(conn, query, **params):
    found = rows(conn, query, **params)
    return found[0] if found else None


def properties(conn, label, identity):
    # Internal labels are literals at call sites. Identifiers are always parameters.
    result = one(conn, f"MATCH (n:{label} {{id:$id}}) RETURN properties(n) AS node", id=identity)
    return result["node"] if result else None


def create_node(conn, labels, attrs):
    conn.execute(f"CREATE (n:{labels}) SET n += $attributes", {"attributes": attrs})


def update_node(conn, label, identity, attrs):
    conn.execute(f"MATCH (n:{label} {{id:$id}}) SET n += $attributes",
                 {"id": identity, "attributes": attrs})


def workspace(conn):
    return properties(conn, "Workspace", "watchforge")


def record_event(conn, event: EventEnvelope, event_key, payload_hash, now):
    if properties(conn, "Event", event_key) is not None:
        return
    raw = event.model_dump(mode="json")
    keep = ("event_id", "source_namespace", "source_scope", "source_record_id", "source_revision",
            "actor_id", "agent_id", "runtime_id", "session_id", "correlation_id", "causation_id", "verification")
    attrs = {key: raw[key] for key in keep}
    attrs.update(
        id=event_key, payload_hash=payload_hash, status="deferred",
        event_kind=event.payload.kind, occurred_at=utc_text(event.occurred_at), observed_at=utc_text(event.observed_at),
        ingested_at=now, effective_at=utc_text(event.effective_at or event.occurred_at),
        activity_summary=getattr(event.payload, "summary", None),
        slot_sequence=event.checkpoint.sequence if event.checkpoint else None,
    )
    create_node(conn, "Event", attrs)
    for item in event.evidence:
        identity = digest([event_key, item.id])
        content_only = item.format in {"message", "tool_output"}
        create_node(conn, "Evidence", {
            "id": identity, "event_key": event_key, "source_ref": item.source_ref,
            "format": item.format, "verification": event.verification,
            "recorded_content_only": content_only, "content": item.content,
            "content_sha256": hashlib.sha256(item.content.encode("utf-8")).hexdigest(), "observed_at": attrs["observed_at"],
        })
        conn.execute("MATCH (a:Event {id:$event}), (e:Evidence {id:$id}) CREATE (a)-[:HAS_EVIDENCE]->(e)",
                     {"event": event_key, "id": identity})


def quarantine(conn, event_key, payload_hash, reason, now):
    conn.execute(
        "MERGE (q:Quarantine {id:$id}) "
        "ON CREATE SET q.event_key=$event_key, q.payload_hash=$hash, q.reason=$reason, q.recorded_at=$now",
        {"id": digest([event_key, payload_hash, reason]), "event_key": event_key,
         "hash": payload_hash, "reason": reason, "now": now},
    )


def stream_key(event):
    return digest([event.source_namespace, event.source_scope])


def slot_key(stream_id, sequence):
    return digest([stream_id, sequence])


def checkpoint(conn, event, event_key, *, accepted):
    if event.checkpoint is None:
        return None, None
    stream_id = stream_key(event)
    sequence = event.checkpoint.sequence
    seq_key = slot_key(stream_id, sequence)
    conn.execute(
        "MERGE (s:SourceStream {id:$stream}) ON CREATE SET s.sequence=0,"
        "s.source_namespace=$namespace, s.source_scope=$scope",
        {"stream": stream_id, "namespace": event.source_namespace, "scope": event.source_scope},
    )
    conn.execute(
        "MERGE (s:SourceSlot {id:$id}) ON CREATE SET s.event_key=$event, s.cursor=$cursor,"
        "s.accepted=false SET s.accepted=$accepted",
        {"id": seq_key, "event": event_key, "cursor": event.checkpoint.cursor, "accepted": accepted},
    )
    stream = properties(conn, "SourceStream", stream_id)
    # Persist a contiguous accepted prefix, even if later slots arrived first.
    cursor = stream.get("cursor")
    position = stream["sequence"]
    if accepted and position + 1 == sequence:
        while position < 2**63 - 1:
            next_slot = properties(conn, "SourceSlot", slot_key(stream_id, position + 1))
            if next_slot is None or not next_slot["accepted"]:
                break
            position += 1
            cursor = next_slot["cursor"]
        update_node(conn, "SourceStream", stream_id, {"sequence": position, "cursor": cursor})
    return position, cursor


def _subject(entity_id):
    return f"entity:{entity_id}"


def _stream(revision):
    return (revision["source_namespace"], revision["source_scope"], revision["source_record_id"],
            revision["verification"])


def _same_projection(revisions):
    return len({item["fields_json"] for item in revisions}) == 1


def _heads(revisions):
    numbered = [revision for revision in revisions if revision.get("source_revision") is not None]
    unnumbered = [revision for revision in revisions if revision.get("source_revision") is None]
    if not numbered:
        return unnumbered
    latest = max(item["source_revision"] for item in numbered)
    return unnumbered + [item for item in numbered if item["source_revision"] == latest]


def _choose(revisions):
    decisions = [item for item in revisions if item.get("resolution_override")]
    if decisions:
        # An explicitly approved internal decision changes the active projection.
        # Newer founder decisions in the regular event stream remain eligible.
        last_decision = max(item["effective_at"] for item in decisions)
        founder_changes = [item for item in revisions if item["verification"] == "founder_confirmed"
                           and item["effective_at"] > last_decision]
        revisions = founder_changes or decisions
    eligible = [item for item in revisions if TRUST[item["verification"]] > 0]
    if not eligible:
        return "candidate_only", None, sorted(item["id"] for item in revisions)
    rank = max(TRUST[item["verification"]] for item in eligible)
    scopes = defaultdict(list)
    for item in eligible:
        if TRUST[item["verification"]] == rank:
            scopes[_stream(item)].append(item)
    heads = [candidate for stream in scopes.values() for candidate in _heads(stream)]
    candidates = sorted(item["id"] for item in heads)
    if _same_projection(heads):
        return "current", min(heads, key=lambda item: item["id"]), candidates
    return "ambiguous", None, candidates


def _supersession(conn, revisions, stream):
    numbered = defaultdict(list)
    for item in revisions:
        if _stream(item) == stream and item.get("source_revision") is not None:
            numbered[item["source_revision"]].append(item)
    for versions in numbered.values():
        conn.execute(
            "MATCH (new:Revision)-[link:SUPERSEDES]->() WHERE new.id IN $ids AND NOT coalesce(link.approval_override, false) DELETE link",
            {"ids": [item["id"] for item in versions]},
        )
    groups = [numbered[key] for key in sorted(numbered)]
    for before, after in zip(groups, groups[1:]):
        if _same_projection(before) and _same_projection(after):
            conn.execute(
                "MATCH (a:Revision {id:$after}), (b:Revision {id:$before}) CREATE (a)-[:SUPERSEDES]->(b)",
                {"after": min(item["id"] for item in after), "before": min(item["id"] for item in before)},
            )


def _revision(conn, event, event_key, subject_id, fields, now, *, replaces=None):
    event_record = properties(conn, "Event", event_key)
    revision = {key: event_record.get(key) for key in (
        "source_namespace", "source_scope", "source_record_id", "source_revision", "verification",
        "effective_at", "occurred_at", "observed_at", "ingested_at", "correlation_id", "causation_id",
    )}
    revision.update(id=event_key, event_key=event_key, applied_at=now,
                    fields_json=canonical(fields), evidence_ids=[digest([event_key, e.id]) for e in event.evidence])
    if replaces:
        revision["resolution_override"] = True
    create_node(conn, "Revision", revision)
    conn.execute(
        "MATCH (s:Subject {id:$subject}), (r:Revision {id:$rev}), (e:Event {id:$rev}) "
        "CREATE (s)-[:HAS_REVISION]->(r), (r)-[:ATTESTED_BY]->(e)",
        {"subject": subject_id, "rev": event_key},
    )
    conn.execute(
        "MATCH (r:Revision {id:$rev}), (e:Evidence) WHERE e.id IN $ids CREATE (r)-[:DERIVED_FROM]->(e)",
        {"rev": event_key, "ids": revision["evidence_ids"]},
    )
    versions = rows(conn,
                    "MATCH (:Subject {id:$subject})-[:HAS_REVISION]->(r:Revision) RETURN properties(r) AS rev",
                    subject=subject_id)
    revisions = [item["rev"] for item in versions]
    _supersession(conn, revisions, _stream(revision))
    if replaces:
        conn.execute("""
            MATCH (new:Revision {id:$id}), (old:Revision {id:$old})
            WHERE NOT (new)-[:SUPERSEDES]->(old)
            CREATE (new)-[:SUPERSEDES {approval_override:true}]->(old)
        """, {"id": event_key, "old": replaces})
    state, current, candidates = _choose(revisions)
    conn.execute(
        "MATCH (:Subject {id:$subject})-[link:CURRENT]->() DELETE link", {"subject": subject_id},
    )
    update_node(conn, "Subject", subject_id, {"state": state, "candidates": candidates})
    if current:
        conn.execute(
            "MATCH (s:Subject {id:$subject}), (r:Revision {id:$rev}) CREATE (s)-[:CURRENT]->(r)",
            {"subject": subject_id, "rev": current["id"]},
        )
    return current


def _write_entity(conn, event, event_key, now, *, replaces=None):
    payload = event.payload
    if payload.entity_kind == "Resource":
        raise DomainOutcome("rejected", "resource_requires_controlled_operation")
    identity = _subject(payload.entity_id)
    old = properties(conn, "Entity", identity)
    if old is not None and old["kind"] != payload.entity_kind:
        raise DomainOutcome("rejected", "entity_kind_conflict")
    if old is None:
        assert payload.entity_kind in get_args(EntityKind)
        create_node(conn, f"Subject:Entity:{payload.entity_kind}", {
            "id": identity, "entity_id": payload.entity_id, "kind": payload.entity_kind,
        })
    intended = payload.business.action if payload.business else None
    if intended and properties(conn, "Entity", _subject(intended.target)) is None:
        raise DomainOutcome("deferred", "missing_action_target")
    fields = payload.model_dump(mode="json", exclude={"kind", "entity_id", "entity_kind"})
    if fields["business"] is None:
        del fields["business"]
    for name in ("due_at", "available_at"):
        if getattr(payload, name) is not None:
            fields[name] = utc_text(getattr(payload, name))
    current = _revision(conn, event, event_key, identity, fields, now, replaces=replaces)
    if payload.entity_kind == "Action":
        conn.execute("MATCH (:Action {id:$id})-[link:TARGETS]->() DELETE link", {"id": identity})
        if current:
            action = (json.loads(current["fields_json"]).get("business") or {}).get("action")
            if action:
                conn.execute("""
                    MATCH (a:Action {id:$id}), (target:Entity {id:$target})
                    CREATE (a)-[link:TARGETS]->(target)
                    SET link += $fields
                """, {"id": identity, "target": _subject(action["target"]), "fields":{
                    "id": digest([identity, "TARGETS", action["target"]]),
                    "verification": current["verification"], "quality": "direct",
                    "evidence_ids": current["evidence_ids"],
                }})


def _write_dependency(conn, event, event_key, now):
    payload = event.payload
    subject, target = _subject(payload.subject_id), _subject(payload.object_id)
    if any(properties(conn, "Entity", key) is None for key in (subject, target)):
        raise DomainOutcome("deferred", "missing_dependency_endpoints")
    relation = payload.relationship
    assert relation in get_args(RelationshipKind)
    dep_key = digest([subject, relation, target])
    if properties(conn, "Dependency", dep_key) is None:
        create_node(conn, "Subject:Dependency", {
            "id": dep_key, "subject_id": payload.subject_id, "object_id": payload.object_id, "kind": relation,
        })
    current = _revision(conn, event, event_key, dep_key,
                        {"quality": payload.quality, "active": payload.active}, now)
    conn.execute(
        f"MATCH (:Entity {{id:$subject}})-[r:{relation} {{id:$id}}]->(:Entity {{id:$target}}) DELETE r",
        {"subject": subject, "target": target, "id": dep_key},
    )
    if current:
        fields = json.loads(current["fields_json"])
        if fields["active"]:
            conn.execute(
                f"MATCH (s:Entity {{id:$subject}}), (t:Entity {{id:$target}}) CREATE (s)-[r:{relation}]->(t) "
                "SET r += $props",
                {"subject": subject, "target": target, "props": {
                    "id": dep_key, "quality": fields["quality"],
                    "revision_id": current["id"], "evidence_ids": current["evidence_ids"],
                    "verification": current["verification"],
                }},
            )


def _balance(conn, event_key, resource, available, now):
    create_node(conn, "ResourceBalance", {
        "id": event_key, "available": available, "recorded_at": now,
        "graph_revision": workspace(conn)["graph_revision"] + 1,
    })
    conn.execute(
        "MATCH (n:Resource {id:$resource}), (b:ResourceBalance {id:$event}), (e:Event {id:$event}) "
        "CREATE (n)-[:HAS_BALANCE]->(b), (b)-[:ATTESTED_BY]->(e)",
        {"resource": resource, "event": event_key},
    )


def _define_resource(conn, event, event_key, now):
    payload = event.payload
    identity = _subject(payload.resource_id)
    if properties(conn, "Entity", identity):
        raise DomainOutcome("rejected", "resource_already_defined")
    create_node(conn, "Subject:Entity:Resource", {
        "id": identity, "entity_id": payload.resource_id, "kind": "Resource",
        "capacity": payload.capacity, "available": payload.capacity, "unit": payload.unit,
    })
    _revision(conn, event, event_key, identity, {
        "title": payload.title, "capacity": payload.capacity, "unit": payload.unit,
    }, now)
    _balance(conn, event_key, identity, payload.capacity, now)


def held_reservations(conn, identity):
    return [row["hold"] for row in rows(conn, """
        MATCH (r:Reservation {state:'held'})-[:RESERVES]->(:Resource {id:$resource})
        RETURN properties(r) AS hold
    """, resource=identity)]


def peak_reserved(holds, window=None):
    baseline = 0
    changes = defaultdict(int)
    start = utc_text(window.start) if window else None
    end = utc_text(window.end) if window else None
    for hold in holds:
        left, right = hold.get("window_start"), hold.get("window_end")
        if left is None:
            baseline += hold["quantity"]
        elif window is None or (left < end and start < right):
            changes[max(left, start) if start else left] += hold["quantity"]
            changes[min(right, end) if end else right] -= hold["quantity"]
    total = peak = baseline
    for instant in sorted(changes):
        total += changes[instant]
        peak = max(peak, total)
    return peak


def _resize_resource(conn, event, event_key, now):
    payload = event.payload
    identity = _subject(payload.resource_id)
    resource = properties(conn, "Resource", identity)
    if resource is None:
        raise DomainOutcome("deferred", "missing_resource")
    reserved = resource["capacity"] - resource["available"]
    if payload.capacity < reserved:
        raise DomainOutcome("rejected", "insufficient_capacity")
    fields = json.loads(one(conn, """
        MATCH (:Resource {id:$id})-[:CURRENT]->(r:Revision) RETURN r.fields_json AS fields
    """, id=identity)["fields"])
    fields["capacity"] = payload.capacity
    # A resource has one authoritative capacity stream, independent of the command delivery ID.
    fields["unit"] = resource["unit"]
    current = _revision(conn, event, event_key, identity, fields, now)
    if current is None or current["event_key"] != event_key:
        raise DomainOutcome("rejected", "resource_capacity_revision_not_current")
    available = payload.capacity - reserved
    update_node(conn, "Resource", identity, {"capacity": payload.capacity, "available": available})
    _balance(conn, event_key, identity, available, now)


def _reserve(conn, event, event_key, now):
    payload = event.payload
    identity = _subject(payload.resource_id)
    resource = properties(conn, "Resource", identity)
    if resource is None:
        raise DomainOutcome("deferred", "missing_resource")
    if (payload.unit and payload.unit != resource["unit"]) or (payload.window and payload.unit is None):
        raise DomainOutcome("rejected", "resource_unit_mismatch")
    start = utc_text(payload.window.start) if payload.window else None
    end = utc_text(payload.window.end) if payload.window else None
    previous = properties(conn, "Reservation", payload.reservation_id)
    if previous is not None:
        previous_owner = (previous["actor_id"], previous["source_namespace"], previous["source_scope"])
        owner = (event.actor_id, event.source_namespace, event.source_scope)
        if previous_owner != owner or (previous["resource_id"], previous["quantity"],
                                       previous.get("window_start"), previous.get("window_end")) != (
                payload.resource_id, payload.quantity, start, end):
            raise DomainOutcome("rejected", "reservation_identity_conflict")
        return "reservation_already_recorded"
    holds = held_reservations(conn, identity) if payload.window or resource.get("timed_holds") else []
    available = resource["capacity"] - peak_reserved(holds, payload.window) if payload.window else resource["available"]
    if payload.quantity > available:
        raise DomainOutcome("rejected", "insufficient_capacity")
    create_node(conn, "Reservation", {
        "id": payload.reservation_id, "resource_id": payload.resource_id, "actor_id": event.actor_id,
        "source_namespace": event.source_namespace, "source_scope": event.source_scope, "quantity": payload.quantity, "state": "held", "reserved_at": now, "reservation_event": event_key,
        "window_start": start, "window_end": end,
    })
    remaining = resource["available"] - payload.quantity
    if payload.window:
        holds.append({"window_start": start, "window_end": end, "quantity": payload.quantity})
        remaining = resource["capacity"] - peak_reserved(holds)
    update_node(conn, "Resource", identity, {"available": remaining,
                                             "timed_holds": bool(payload.window or resource.get("timed_holds"))})
    _balance(conn, event_key, identity, remaining, now)
    conn.execute(
        "MATCH (r:Reservation {id:$id}), (n:Resource {id:$resource}), (e:Event {id:$event}) "
        "CREATE (r)-[:RESERVES]->(n), (r)-[:ATTESTED_BY]->(e)",
        {"id": payload.reservation_id, "resource": identity, "event": event_key},
    )


def _release(conn, event, event_key, now):
    payload = event.payload
    reservation = properties(conn, "Reservation", payload.reservation_id)
    if reservation is None:
        raise DomainOutcome("deferred", "missing_reservation")
    owner = (reservation["actor_id"], reservation["source_namespace"], reservation["source_scope"])
    caller = (event.actor_id, event.source_namespace, event.source_scope)
    if (reservation["resource_id"] != payload.resource_id or
            (owner != caller and event.verification != "founder_confirmed")):
        raise DomainOutcome("rejected", "reservation_scope_mismatch")
    if reservation["state"] == "released":
        return "reservation_already_released"
    identity = _subject(payload.resource_id)
    resource = properties(conn, "Resource", identity)
    updated = resource["available"] + reservation["quantity"]
    if resource.get("timed_holds"):
        holds = [item for item in held_reservations(conn, identity) if item["id"] != reservation["id"]]
        updated = resource["capacity"] - peak_reserved(holds)
    if not 0 <= updated <= resource["capacity"]:
        raise RuntimeError("Stored capacity invariant violated")
    update_node(conn, "Reservation", payload.reservation_id, {
        "state": "released", "released_at": now, "release_event": event_key,
    })
    update_node(conn, "Resource", identity, {"available": updated})
    _balance(conn, event_key, identity, updated, now)
    conn.execute(
        "MATCH (r:Reservation {id:$id}), (e:Event {id:$event}) CREATE (r)-[:RELEASED_BY]->(e)",
        {"id": payload.reservation_id, "event": event_key},
    )


def _record_activity(conn, event, event_key, now):
    related = event.payload.related_entity_id
    if related is not None:
        identity = _subject(related)
        if properties(conn, "Entity", identity) is None:
            raise DomainOutcome("deferred", "missing_activity_entity")
        conn.execute(
            "MATCH (e:Event {id:$event}), (n:Entity {id:$id}) CREATE (e)-[:RELATES_TO]->(n)",
            {"event": event_key, "id": identity},
        )


_OPERATIONS = {
    "entity.revise": _write_entity,
    "dependency.revise": _write_dependency,
    "resource.define": _define_resource,
    "resource.resize": _resize_resource,
    "resource.reserve": _reserve,
    "resource.release": _release,
    "activity.record": _record_activity,
}


def apply_event(conn, event, event_key, now, *, replaces=None):
    if event.effective_at is not None and event.effective_at > datetime.fromisoformat(now):
        raise DomainOutcome("deferred", "effective_time_not_reached")
    if replaces:
        return _write_entity(conn, event, event_key, now, replaces=replaces)
    return _OPERATIONS[event.payload.kind](conn, event, event_key, now)
