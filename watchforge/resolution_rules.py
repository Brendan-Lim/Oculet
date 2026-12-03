"""Production graph operations shared by live decisions and isolated futures."""

from collections import defaultdict
from datetime import datetime
from time import perf_counter

from . import conflicts, consistency, queries
from .business_contracts import ProposedAction
from .models import Authority, utc_text
from .repository import DomainOutcome, properties, rows, workspace
from .resolution_contracts import Draft, EXTERNAL, MilestoneTitle, Release, Reserve, Revise
from .security import digest, trusted_event
from .service import _ingest

# Targeted reconciliation expands further than normal ingestion and still has a hard limit.
REVIEW_LIMITS = (8, 64, 512)
ANCHOR_LIMIT = 128
ACTIVE = {"requires_evidence", "requires_founder_review"}


def operation_action(operation):
    if isinstance(operation, Reserve):
        return ProposedAction(operation="reserve_resource" if operation.window else "reserve_budget",
                              target=operation.target, quantity=operation.quantity,
                              unit=operation.unit, window=operation.window)
    return ProposedAction(operation="external_write" if isinstance(operation, EXTERNAL) else "internal_update",
                          target=operation.target, channel=operation.kind)


def operation_guard(conn, principal, operation, when):
    action = operation_action(operation)
    target = queries.entity(conn, operation.target)
    evidence = {}
    decision, matches, bounded = consistency.policy_evaluation(
        conn, principal.id, principal.role, principal.scope, action, when)
    evidence.update(target=operation.target, operation=operation.kind, decision=decision,
                    target_revision=target.current.id if target and target.current else None,
                    policies=[{"id": name, "revision": version.id, "decision": verdict,
                               "evidence_ids": version.evidence_ids} for name, version, verdict in matches],
                    bounded=bounded)
    if not target or not consistency.reliable(target.current) or (
            datetime.fromisoformat(target.current.effective_at) > when):
        evidence["reason"] = "unverified_or_not_effective_target"
    elif decision not in {"allow", "review"} or bounded:
        evidence["reason"] = "policy_" + decision if not bounded else "policy_coverage_bounded"
    elif isinstance(operation, Reserve):
        finding = consistency.reservation(conn, consistency.OPERATIONS[action.operation], action)
        evidence["constraint"] = finding
        if finding["classification"] != "clear" or (operation.window and operation.window.end <= when):
            evidence["reason"] = "capacity_unavailable_or_interval_elapsed"
    elif isinstance(operation, Release):
        reservation = properties(conn, "Reservation", operation.reservation_id)
        if not reservation or reservation["resource_id"] != target.id or reservation["state"] != "held":
            evidence["reason"] = "reservation_not_held"
    elif isinstance(operation, Revise):
        expected_kind = "Milestone" if operation.kind == "revise_milestone" else "Commitment"
        if target.kind != expected_kind:
            evidence["reason"] = "operation_target_kind_mismatch"
    elif isinstance(operation, Draft) and target.kind not in {"Lead", "Customer", "Commitment"}:
        evidence["reason"] = "operation_target_kind_mismatch"
    elif isinstance(operation, MilestoneTitle) and target.kind != "Milestone":
        evidence["reason"] = "operation_target_kind_mismatch"
    return evidence


def _scopes(conn, roots):
    entities = set(roots)
    paths = defaultdict(list)
    incomplete = set()
    for root in sorted(roots):
        for direction in ("out", "in"):
            relevant, limited = consistency.graph_paths(conn, root, direction, limits=REVIEW_LIMITS)
            if limited:
                incomplete.add(root)
            entities.update(relevant)
            for entity, evidence in relevant.items():
                paths[entity].extend(evidence)
    if len(entities) > ANCHOR_LIMIT:
        incomplete.update(roots)
    for root in sorted(entities)[:ANCHOR_LIMIT]:
        linked_actions = rows(conn, """
            MATCH (a:Action)-[:TARGETS]->(:Entity {id:$id})
            RETURN a.entity_id AS id ORDER BY id LIMIT $limit
        """, id=f"entity:{root}", limit=REVIEW_LIMITS[1] + 1)
        if len(linked_actions) > REVIEW_LIMITS[1]:
            incomplete.add(root)
        entities.update(action["id"] for action in linked_actions[:REVIEW_LIMITS[1]])
        context = queries.context(conn, root, queries.MAX_PAGE)
        if context:
            if context.truncated:
                incomplete.add(root)
            # Work peers and departmental ownership may be relevant without expressing a hard dependency.
            for link in context.relationships:
                if link.kind in {"AFFECTS", "RESPONSIBLE_FOR", "PERFORMS", "SUPPORTS"}:
                    entities.update((link.subject_id, link.object_id))
    if len(entities) > ANCHOR_LIMIT:
        incomplete.update(roots)
    return sorted(entities)[:ANCHOR_LIMIT], dict(paths), incomplete


def assessment(conn, roots, when):
    anchors, paths, incomplete = _scopes(conn, roots)
    live = conflicts.list_findings(conn, limit=queries.MAX_PAGE, anchors=anchors)
    if live["completeness"] == "bounded":
        incomplete.update(roots)
    checked = []
    for anchor in anchors:
        findings, bounded = consistency.evaluate_entity(conn, anchor, when=when, graph_limits=REVIEW_LIMITS)
        if bounded:
            incomplete.add(anchor)
        checked.extend(findings)
    # Rejections and resource proposals may live only as recorded capacity findings.
    represented = {finding["id"] for finding in checked}
    for finding in live["findings"]:
        if finding["id"] in represented or finding["state"] not in ACTIVE:
            continue
        if finding["detector"] in {"CF-02", "CF-03"} and "proposed_action" in finding["inputs"]:
            action = ProposedAction.model_validate(finding["inputs"]["proposed_action"])
            updated = consistency.reservation(conn, finding["detector"], action)
            checked.append({**updated, "id": finding["id"]})
    findings = conflicts._combine(checked)
    targets = [queries.entity(conn, anchor) for anchor in anchors]
    stale_deferred = rows(conn, """
        MATCH (e:Event {status:'deferred', reason:'effective_time_not_reached'})
        WHERE e.effective_at <= $when RETURN e.id AS id LIMIT 1
    """, when=utc_text(when))
    return {"entities": anchors, "dependency_paths": paths,
            "path_count": sum(len(value) for value in paths.values()),
            "bounded_anchors": sorted(incomplete), "scheduled_replay_required": bool(stale_deferred),
            "complete": not (incomplete or stale_deferred), "findings": findings,
            "evaluated_constraints": sorted({f["detector"] for f in checked}),
            "resources": {t.id: {"capacity": t.capacity, "available": t.available, "unit": t.unit}
                          for t in targets if t and t.kind == "Resource"},
            "commitments": [t.id for t in targets if t and t.kind == "Commitment"],
            "departments": [t.id for t in targets if t and t.kind == "BusinessFunction"]}


def reconcile_neighborhood(conn, roots, trigger, when):
    """Reevaluate selected anchors from current evidence after a verified change."""
    current = assessment(conn, roots, when)
    if not current["complete"]:
        return current
    revision = workspace(conn)["graph_revision"]
    for anchor in current["entities"]:
        findings, bounded = consistency.evaluate_entity(conn, anchor, when=when, graph_limits=REVIEW_LIMITS)
        # Resource rejection lifecycle is already maintained by the resource event path.
        current_entity = queries.entity(conn, anchor)
        if current_entity and current_entity.kind != "Resource":
            conflicts._update(conn, anchor, findings, bounded, trigger, revision, utc_text(when), True)
    return current


def apply_internal(conn, principal, operation, identity, when, conflicts_ids):
    current = queries.entity(conn, operation.target)
    replaces = None
    if isinstance(operation, Revise):
        replaces = current.current.id
        payload = {"kind": "entity.revise", "entity_id": current.id, "entity_kind": current.kind,
                   **current.current.fields}
        if operation.kind == "withdraw_commitment":
            payload["status"] = "withdrawn"
        else:
            payload["available_at" if operation.kind == "revise_milestone" else "due_at"] = utc_text(operation.date)
    elif isinstance(operation, Reserve):
        payload = {"kind": "resource.reserve", "resource_id": current.id,
                   "reservation_id": identity, "quantity": operation.quantity, "unit": operation.unit,
                   "window": operation.window.model_dump(mode="json") if operation.window else None}
    elif isinstance(operation, Release):
        payload = {"kind": "resource.release", "resource_id": current.id,
                   "reservation_id": operation.reservation_id}
    else:
        raise ValueError("Unsupported internal operation")
    authority = Authority(principal.id, "founder-resolution", "workspace", "founder_confirmed",
                          frozenset({payload["kind"]}), resource_ids=frozenset({current.id}))
    now = utc_text(when)
    raw = {"schema_version": 1, "event_id": identity, "source_namespace": authority.namespace,
           "source_scope": authority.scope, "source_record_id": current.id,
           "source_revision": workspace(conn)["graph_revision"] + 1, "actor_id": principal.id,
           "occurred_at": now, "observed_at": now, "effective_at": now, "causation_id": identity,
           "verification": authority.verification, "payload": payload,
           "evidence": [{"id": "resolution-intent", "format": "structured_record",
                         "source_ref": "watchforge:resolution",
                         "content": "Approved operation " + identity + " for findings " + ", ".join(conflicts_ids)}]}
    event = trusted_event(raw, authority)
    key = digest([authority.namespace, authority.scope, identity])
    receipt = _ingest(conn, event, key, digest(event.model_dump(mode="json")), now, replaces=replaces)
    if receipt.status != "accepted":
        raise DomainOutcome("rejected", receipt.reason or "operation_not_applied")
    return receipt.model_dump(mode="json")


def compare_branch(conn, proposal, principal, origin, snapshot, when):
    started = perf_counter()
    operations = proposal["input"].operations
    roots = {op.target for op in operations} | set(proposal["subjects"])
    before = assessment(conn, roots, when)
    outcomes, receipts = [], []
    failed = None
    for index, operation in enumerate(operations):
        outcome = operation_guard(conn, principal, operation, when)
        if origin.id != principal.id:
            outcome["origin_authority"] = operation_guard(conn, origin, operation, when)
        outcomes.append(outcome)
        if outcome.get("reason") or outcome.get("origin_authority", {}).get("reason"):
            failed = outcome.get("reason") or outcome["origin_authority"]["reason"]
            break
        if not isinstance(operation, EXTERNAL):
            try:
                receipts.append(apply_internal(conn, principal, operation,
                    digest(["branch", proposal["id"], proposal["version"], index]), when, proposal["input"].conflicts))
            except DomainOutcome as error:
                failed = str(error)
                break
    after = assessment(conn, roots, when)
    differences = compare_findings(before, after)
    branch_complete = differences["complete"]
    return {
        "proposal_id": proposal["id"], "proposal_version": proposal["version"],
        "operation_digest": proposal["operation_digest"], "source_graph_revision": snapshot.graph_revision,
        "source_state_fingerprint": snapshot.fingerprint,
        "operations": [op.model_dump(mode="json") for op in operations],
        "proposed_benefit": proposal["input"].expected_benefit,
        "uncertainty": list(proposal["input"].uncertainty), "original_conflicts": list(proposal["input"].conflicts),
        "new_or_worsened": differences["regressions"], "remaining": differences["remaining"],
        "resolved_or_no_longer_applicable": differences["resolved"],
        "affected_entities": after["entities"], "affected_departments": after["departments"],
        "affected_commitments": after["commitments"], "dependency_paths": after["dependency_paths"],
        "resource_impact": {"before": before["resources"], "after": after["resources"]},
        "required_external_operations": [op.kind for op in operations if isinstance(op, EXTERNAL)],
        "necessary_decisions": ["exact_founder_approval"],
        "coverage": {"complete": branch_complete, "evaluated_constraints": after["evaluated_constraints"],
                     "bounded_anchors": sorted(set(before["bounded_anchors"]) | set(after["bounded_anchors"])),
                     "scheduled_replay_required": before["scheduled_replay_required"] or after["scheduled_replay_required"],
                     "unresolved_evidence": differences["unresolved_evidence"], "path_count": after["path_count"]},
        "eligible_for_approval": branch_complete and not (failed or differences["regressions"]),
        "failure": failed, "policy_outcomes": outcomes, "hypothetical_receipts": receipts,
        "runtime_ms": round((perf_counter() - started) * 1000, 3), "external_effects": "none",
    }


def compare_findings(before, after):
    old = {k: v for k, v in before["findings"].items() if v["classification"] != "clear"}
    new = {k: v for k, v in after["findings"].items() if v["classification"] != "clear"}
    regressions = [value for k, value in new.items() if k not in old or
                   conflicts.PRIORITY[value["classification"]] > conflicts.PRIORITY[old[k]["classification"]]]
    unresolved_evidence = [item["id"] for item in new.values() if item["classification"] == "unknown"]
    branch_complete = before["complete"] and after["complete"] and not unresolved_evidence
    return {"regressions": regressions, "complete": branch_complete,
            "unresolved_evidence": unresolved_evidence,
            "remaining": [v for k, v in new.items() if k in old],
            "resolved": [v for k, v in old.items() if k not in new]}


def resolution_templates(conn, finding, writable):
    """Derive form-ready suggestions from a scoped current finding."""
    subjects = finding["entity_ids"]
    if finding["detector"] in {"CF-01", "CF-05"}:
        for path in finding["dependency_paths"]:
            endpoints = [path["entity_ids"][0], path["entity_ids"][-1]]
            if digest([finding["rule_version"], finding["detector"], *sorted(set(endpoints))]) == finding["id"]:
                subjects = endpoints
                break
    entities = [queries.entity(conn, identity) for identity in subjects]
    selected = {entity.kind: entity for entity in entities if entity and entity.id in writable}
    commitment = selected.get("Commitment")
    milestone = selected.get("Milestone")
    inputs = finding["inputs"]
    detector = finding["detector"]
    options = []
    if detector == "CF-01":
        if milestone and inputs.get("due_at"):
            options.append({"title": "Move internal milestone to the recorded commitment date",
                            "operations": [{"kind": "revise_milestone", "target": milestone.id,
                                            "date": inputs["due_at"]}]})
        if commitment and inputs.get("available_at"):
            options.append({"title": "Move internal commitment to planned availability",
                            "operations": [{"kind": "revise_commitment", "target": commitment.id,
                                            "date": inputs["available_at"]}]})
    if detector in {"CF-01", "CF-05"} and commitment:
        options.append({"title": "Withdraw the internal commitment",
                        "operations": [{"kind": "withdraw_commitment", "target": commitment.id}]})
    if detector == "CF-05":
        options.append({"title": "Prepare an unsent clarification",
                        "required_fields": ["linked_prospect", "exact_recipient", "subject", "body",
                                            "separate_provider_authorization"], "operations": []})
    resource = selected.get("Resource")
    if detector in {"CF-02", "CF-03"} and resource and inputs.get("proposed_action"):
        request = ProposedAction.model_validate(inputs["proposed_action"])
        remaining = inputs.get("capacity", 0) - inputs.get("peak_held", 0)
        for amount in sorted({remaining, remaining // 2} - {0}, reverse=True):
            if 0 < amount < request.quantity:
                options.append({"title": f"Reserve {amount} recorded units",
                                "operations": [Reserve(kind="reserve_capacity", target=resource.id,
                                                       quantity=amount, unit=resource.unit,
                                                       window=request.window).model_dump(mode="json")]})
    return {"conflict_id": finding["id"], "templates": options,
            "required_next_step": "simulate_and_review_exact_version"}
