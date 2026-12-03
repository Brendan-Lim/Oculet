"""Atomic conflict lifecycle and bounded projections."""

from datetime import datetime
import json

from . import consistency as checks
from . import queries
from .business_contracts import ProposedAction
from .repository import create_node, properties, rows, update_node, workspace
from .security import canonical, digest

PRIORITY = {"clear": 0, "unknown": 1, "potential": 2, "confirmed": 3}


def _combine(findings):
    grouped = {}
    for finding in findings:
        previous = grouped.get(finding["id"])
        if previous is None:
            grouped[finding["id"]] = finding
            continue
        if PRIORITY[finding["classification"]] < PRIORITY[previous["classification"]]:
            finding, previous = previous, finding
        for key in ("evidence_ids", "fact_categories", "entity_ids"):
            finding[key] = sorted(set(finding[key]) | set(previous[key]))
        finding["dependency_paths"] = list({canonical(path): path for path in
                                            [*finding["dependency_paths"], *previous["dependency_paths"]]}.values())
        grouped[finding["id"]] = finding
    return grouped


def _write(conn, anchor, finding, event_key, revision, now, state):
    key = finding["id"]
    previous = properties(conn, "ConsistencyFinding", key)
    value = canonical(finding)
    if previous and (previous["finding_json"], previous["state"]) == (value, state):
        return
    if previous is None and finding["classification"] == "clear":
        return
    props = {"anchor": anchor, "finding_json": value, "state": state,
             "trigger_event_key": event_key, "graph_revision": revision, "updated_at": now}
    if previous is None:
        create_node(conn, "Subject:ConsistencyFinding", {"id": key, **props})
    else:
        update_node(conn, "ConsistencyFinding", key, props)
    history_id = digest(["finding-history", key, event_key, revision, state, value, now])
    create_node(conn, "Subject:ConsistencyHistory", {"id": history_id, **props})
    conn.execute("""
        MATCH (f:ConsistencyFinding {id:$key}), (h:ConsistencyHistory {id:$history}), (e:Event {id:$event})
        CREATE (f)-[:HAS_FINDING_VERSION]->(h), (h)-[:TRIGGERED_BY]->(e)
    """, {"key": key, "history": history_id, "event": event_key})


def _current(conn, anchor):
    return rows(conn, """
        MATCH (f:ConsistencyFinding {anchor:$anchor})
        RETURN properties(f) AS finding ORDER BY f.id
    """, anchor=anchor)


def _update(conn, anchor, findings, bounded, event_key, revision, now, verified_change):
    grouped = _combine(findings)
    old = {row["finding"]["id"]: row["finding"] for row in _current(conn, anchor)}
    for key, finding in grouped.items():
        if bounded:
            finding["completeness"] = "bounded"
        classification = finding["classification"]
        if classification == "clear":
            if verified_change and not bounded:
                _write(conn, anchor, finding, event_key, revision, now, "resolved_by_state")
        else:
            state = "requires_evidence" if classification == "unknown" else "requires_founder_review"
            _write(conn, anchor, finding, event_key, revision, now, state)
    if bounded or not verified_change:
        return
    for key, previous in old.items():
        if key not in grouped and previous["state"] in {"requires_evidence", "requires_founder_review"}:
            value = json.loads(previous["finding_json"])
            if value["detector"] in {"CF-02", "CF-03"}:
                # Only a resource evaluation can discharge an explicit capacity comparison.
                continue
            value.update(classification="clear", constraint="indeterminate", founder_review=False,
                         completeness="evaluated", explanation="The prior comparison no longer applies to the current graph.",
                         next_step="Inspect the historical finding and the triggering business revision.")
            _write(conn, anchor, value, event_key, revision, now, "no_longer_applicable")


def _record_coverage(conn, event_key, revision, now, frontier):
    if not frontier:
        return
    key = digest(["consistency-coverage", event_key])
    if properties(conn, "ConsistencyCoverage", key) is not None:
        return
    create_node(conn, "Subject:ConsistencyCoverage", {
        "id": key, "trigger_event_key": event_key, "graph_revision": revision,
        "anchors": sorted(frontier), "state": "bounded", "recorded_at": now,
    })


def coverage(conn, limit=40):
    items = rows(conn, """
        MATCH (r:ConsistencyCoverage) RETURN properties(r) AS record
        ORDER BY r.graph_revision DESC, r.id LIMIT $limit
    """, limit=limit+1)
    return {"contract_version":3, "graph_revision":workspace(conn)["graph_revision"],
            "truncated":len(items)>limit, "bounded_events":[i["record"] for i in items[:limit]]}


def seed_existing(conn, now):
    """Rebuild current findings for older stores in one transaction."""
    graph = workspace(conn)
    if graph.get("consistency_contract") == 3:
        return
    entries = rows(conn, """
        MATCH (e:Entity)-[:HAS_REVISION]->(r:Revision)
        RETURN DISTINCT e.entity_id AS id ORDER BY id
    """)
    for entry in entries:
        anchor = entry["id"]
        record = queries.entity(conn, anchor)
        trigger = record.current.id if record.current else next(iter(record.candidates), None)
        if not trigger:
            continue
        findings, bounded = checks.evaluate_entity(conn, anchor, when=datetime.fromisoformat(now))
        _update(conn, anchor, findings, bounded, trigger, graph["graph_revision"], now, False)
        _record_coverage(conn, trigger, graph["graph_revision"], now, {anchor} if bounded else set())
    update_node(conn, "Workspace", "watchforge", {"consistency_contract": 3})


def after_event(conn, event, key, receipt, now):
    p = event.payload
    verified_change = event.verification in queries.TRUSTED_FACTS
    if p.kind == "activity.record":
        return
    if p.kind.startswith("resource."):
        anchor = p.resource_id
        requests = []
        for old in _current(conn, anchor):
            existing = json.loads(old["finding"]["finding_json"])
            if existing["detector"] in {"CF-02", "CF-03"} and "proposed_action" in existing["inputs"]:
                requests.append(ProposedAction.model_validate(existing["inputs"]["proposed_action"]))
        if p.kind == "resource.reserve" and receipt.reason == "insufficient_capacity":
            resource = queries.entity(conn, anchor)
            requests.append(ProposedAction(
                operation="reserve_resource" if p.window else "reserve_budget", target=anchor,
                quantity=p.quantity, window=p.window, unit=p.unit or (resource.unit if resource else None)))
        if requests:
            findings = []
            for request in requests:
                finding = checks.reservation(conn, checks.OPERATIONS[request.operation], request)
                finding["id"] = digest([finding["id"], request.model_dump(mode="json")])
                finding["inputs"]["proposed_action"] = request.model_dump(mode="json")
                findings.append(finding)
            # Held reservations and releases are verified local transactions even for agent submissions.
            _update(conn, anchor, findings, False, key, receipt.graph_revision, now, True)
        return
    if receipt.status != "accepted":
        return
    roots = {p.entity_id} if p.kind == "entity.revise" else {p.subject_id, p.object_id}
    if p.kind == "entity.revise" and p.entity_kind == "Action":
        action_history = queries.history(conn, p.entity_id, 2)
        for item in action_history.revisions:
            action = checks.fields(item).action
            if action:
                roots.add(action.target)
    if p.kind == "entity.revise" and p.business and p.business.policy:
        roots.update(p.business.policy.targets)
        old_policy = queries.history(conn, p.entity_id, 2)
        if old_policy and len(old_policy.revisions) > 1:
            old = checks.fields(old_policy.revisions[1]).policy
            if old:
                roots.update(old.targets)
    anchors = set(roots)
    bounded_anchors = set()
    for root in roots:
        related_actions = rows(conn, """
            MATCH (a:Action)-[:TARGETS]->(:Entity {id:$id})
            RETURN a.entity_id AS entity ORDER BY entity LIMIT $limit
        """, id=f"entity:{root}", limit=checks.SCOPE_LIMIT + 1)
        anchors.update(item["entity"] for item in related_actions[:checks.SCOPE_LIMIT])
        affected, limited = checks.graph_paths(conn, root, direction="in")
        if limited or len(related_actions) > checks.SCOPE_LIMIT:
            bounded_anchors.add(root)
        anchors.update(affected)
        context = queries.context(conn, root, limit=queries.MAX_PAGE)
        if context:
            if context.truncated:
                bounded_anchors.add(root)
            anchors.update(link.object_id for link in context.relationships if
                           link.kind == "AFFECTS" and link.subject_id == root)
            anchors.update(link.subject_id for link in context.relationships if
                           link.kind == "AFFECTS" and link.object_id == root)
    for anchor in sorted(anchors):
        findings, bounded = checks.evaluate_entity(conn, anchor, when=datetime.fromisoformat(now))
        _update(conn, anchor, findings, bounded, key, receipt.graph_revision, now, verified_change)
        if bounded:
            bounded_anchors.add(anchor)
    _record_coverage(conn, key, receipt.graph_revision, now, bounded_anchors)


def list_findings(conn, scope=None, *, limit=40, identity=None, anchors=None):
    values = rows(conn, """
        MATCH (f:ConsistencyFinding)
        WHERE ($all OR f.anchor IN $scope) AND ($collection OR f.id=$key)
          AND ($all_anchors OR f.anchor IN $anchors)
        RETURN properties(f) AS finding ORDER BY f.graph_revision DESC, f.id LIMIT $limit
    """, all=scope is None, scope=sorted(scope or ()), collection=identity is None,
                  key=identity or "", all_anchors=anchors is None, anchors=sorted(anchors or ()), limit=limit + 1)
    findings = []
    for row in values[:limit]:
        stored = row["finding"]
        record = json.loads(stored["finding_json"])
        if scope is not None and not set(record["entity_ids"]) <= scope:
            continue
        output = {**record, **{k: stored[k] for k in ("state", "graph_revision", "trigger_event_key", "updated_at")}}
        if scope is not None:
            output.pop("trigger_event_key")
        findings.append(output)
    return {"contract_version": 3, "graph_revision": workspace(conn)["graph_revision"],
            "completeness": "bounded" if len(values) > limit else ("scoped" if scope is not None else "evaluated"),
            "findings": findings}


def finding_history(conn, identity, limit=40):
    found = rows(conn, """
        MATCH (:ConsistencyFinding {id:$id})-[:HAS_FINDING_VERSION]->(h:ConsistencyHistory)
        RETURN properties(h) AS entry ORDER BY h.graph_revision DESC, h.updated_at DESC LIMIT $limit
    """, id=identity, limit=limit+1)
    return {"contract_version": 3, "graph_revision": workspace(conn)["graph_revision"],
            "truncated": len(found)>limit,
            "history": [{**json.loads(row["entry"]["finding_json"]),
                         **{k: row["entry"][k] for k in ("state", "trigger_event_key", "graph_revision", "updated_at")}}
                        for row in found[:limit]]}
