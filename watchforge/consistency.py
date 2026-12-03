"""Deterministic consistency calculations over one Relate transaction."""

from collections import defaultdict, deque
from datetime import UTC, datetime
from itertools import combinations
from typing import get_args

from . import queries
from .business_contracts import BusinessFields, Fact, Operation, ProposedAction, Window
from .repository import _heads, _stream, held_reservations, peak_reserved, properties, rows
from .security import digest
from .models import utc_text
from .rule_predicates import violated

RULE_VERSION = 1
SCOPE_LIMIT = 80
DEPENDENCIES = {"DEPENDS_ON", "REQUIRES", "RELIES_ON", "CONSUMES"}
OPERATIONS = {"reserve_budget": "CF-02", "reserve_resource": "CF-03"}


def fields(revision):
    return BusinessFields.model_validate(revision.fields.get("business") or {}) if revision else BusinessFields()


def result(detector, ids, status, detail, *, revisions=(), paths=(), coefficients=None, evidence_ids=()):
    observed = [r for r in revisions if r]
    evidence = set(evidence_ids) | {e for r in observed for e in r.evidence_ids}
    evidence.update(e for p in paths for e in p["evidence_ids"])
    entities = sorted(set(ids) | {node for path in paths for node in path["entity_ids"]})
    severity = "high" if detector in {"CF-01", "CF-02", "CF-03", "CF-04", "CF-05"} else "medium"
    return {
        "id": digest([RULE_VERSION, detector, *sorted(set(ids))]), "detector": detector,
        "rule_version": RULE_VERSION, "classification": status,
        "constraint": "violated" if status in {"confirmed", "potential"} else
                      ("satisfied" if status == "clear" else "indeterminate"),
        "entity_ids": entities, "evidence_ids": sorted(evidence),
        "dependency_paths": list(paths), "fact_categories": sorted({r.verification for r in observed}),
        "completeness": "insufficient" if status == "unknown" else "evaluated",
        "severity": severity, "founder_review": status != "clear",
        "explanation": detail, "next_step": {
            "confirmed": "Review the verified conflict and the affected commitments.",
            "potential": "Verify the source claims and dependency evidence.",
            "unknown": "Supply the missing or ambiguous business evidence.",
            "clear": "Recheck the current graph revision immediately before any controlled action.",
        }[status], "inputs": coefficients or {},
    }


def classified(violation, trusted):
    return ("confirmed" if trusted else "potential") if violation else ("clear" if trusted else "unknown")


def reliable(revision):
    return bool(revision and revision.verification in queries.TRUSTED_FACTS)


def graph_paths(conn, root, direction="out", scope=None, *, limits=None):
    depth, fanout, path_limit = limits or (queries.MAX_DEPTH, queries.FANOUT, queries.PATH_LIMIT)
    frontier = deque([(root, [root], [], [], False)])
    found = defaultdict(list)
    truncated = False
    count = 0
    while frontier:
        anchor, ids, links, proof, uncertain = frontier.popleft()
        context = queries.context(conn, anchor, limit=queries.MAX_PAGE)
        if not context:
            continue
        truncated |= context.truncated
        candidates = [
            (link, link.object_id if direction == "out" else link.subject_id)
            for link in context.relationships
            if link.kind in DEPENDENCIES
            and (link.subject_id if direction == "out" else link.object_id) == anchor
        ]
        truncated |= scope is not None and any(target not in scope for _, target in candidates)
        candidates = [(link, target) for link, target in candidates if target not in ids
                      and (scope is None or target in scope)]
        truncated |= len(candidates) > fanout
        if len(links) >= depth:
            truncated |= bool(candidates)
            continue
        crossing = queries.entity(conn, anchor)
        middle_uncertain = len(links) > 0 and not reliable(crossing.current)
        for link, target in candidates[:fanout]:
            if count >= path_limit:
                return found, True
            next_ids, next_links = [*ids, target], [*links, link.id]
            next_proof = sorted(set(proof) | set(link.evidence_ids))
            suspect = uncertain or middle_uncertain or link.quality != "direct" or link.verification not in queries.TRUSTED_FACTS
            found[target].append({"entity_ids": next_ids, "relationship_ids": next_links,
                                  "evidence_ids": next_proof, "uncertain": suspect})
            frontier.append((target, next_ids, next_links, next_proof, suspect))
            count += 1
    return found, truncated


def evaluate_commitment(conn, commitment, obligation, subject, prerequisite, paths, proposed=False, due=None, timing=True, capability=True):
    verified = reliable(prerequisite) and (proposed or reliable(obligation))
    verified &= any(not item["uncertain"] for item in paths) if paths else proposed
    available = prerequisite.fields.get("available_at") if prerequisite else None
    due = due or (obligation.fields.get("due_at") if obligation else None)
    ids = [commitment, subject]
    revs = [obligation, prerequisite]
    findings = []
    if timing or available is not None:
        comparison = (classified(violated(conn, "timeline",
                                           due=utc_text(datetime.fromisoformat(due)),
                                           available=utc_text(datetime.fromisoformat(available))), verified)
                      if due and available else "unknown")
        findings.append(result("CF-01", ids, comparison, "Compare commitment due time with prerequisite availability.",
                               revisions=revs, paths=paths, coefficients={"due_at": due, "available_at": available}))
    status = prerequisite.fields.get("status") if prerequisite else None
    if capability or status in {"cancelled", "withdrawn", "unavailable"}:
        violation = violated(conn, "capability", status=status)
        comparison = "unknown" if violation is None else classified(violation, verified)
        findings.append(result("CF-05", ids, comparison, "Check the current status of the required capability or decision.",
                               revisions=revs, paths=paths, coefficients={"prerequisite_status": status}))
    return findings


def reservation(conn, detector, action):
    source = queries.entity(conn, action.target)
    if (source is None or source.kind != "Resource" or not reliable(source.current)
            or not action.quantity or action.unit != source.unit
            or (detector == "CF-03" and action.window is None)):
        return result(detector, [action.target], "unknown", "Supply verified capacity, matching units and any required interval.",
                      revisions=[source.current] if source else [])
    holds = held_reservations(conn, f"entity:{action.target}")
    reserved = peak_reserved(holds, action.window)
    related = [item for item in holds if action.window is None or not item.get("window_start")
               or action.window.overlaps(Window(
                   start=item["window_start"], end=item["window_end"]))]
    keys = [item["reservation_event"] for item in related]
    evidence = rows(conn, """
        MATCH (e:Event)-[:HAS_EVIDENCE]->(v:Evidence)
        WHERE e.id IN $ids RETURN v.id AS id ORDER BY v.id
    """, ids=keys) if keys else []
    return result(detector, [action.target], "confirmed" if violated(
        conn, "capacity", reserved=reserved, requested=action.quantity, capacity=source.capacity) else "clear",
                  "Compare requested units plus peak held capacity with recorded capacity.",
                  revisions=[source.current], evidence_ids=[r["id"] for r in evidence],
                  coefficients={"requested": action.quantity, "peak_held": reserved,
                                "capacity": source.capacity, "unit": source.unit})


def policy_evaluation(conn, actor, role, scope, action, when, readable=None):
    matches = []
    alternatives = rows(conn, """
        MATCH (p:Policy)-[:HAS_REVISION]->(r:Revision)
        WHERE r.id IN p.candidates
        RETURN p.entity_id AS entity, p.state AS state, properties(r) AS revision ORDER BY p.entity_id, r.id LIMIT $limit
    """, limit=SCOPE_LIMIT + 1)
    incomplete = len(alternatives) > SCOPE_LIMIT
    evaluation = "unknown"
    for row in alternatives[:SCOPE_LIMIT]:
        revision = queries._revision(row["revision"])
        rule = fields(revision).policy
        if not rule or not reliable(revision) or rule.operation != action.operation or action.target not in rule.targets:
            continue
        if actor not in rule.actors and role not in rule.roles:
            continue
        if rule.scope is not None and rule.scope != scope:
            continue
        if rule.window and not (rule.window.start <= when < rule.window.end):
            continue
        if row["state"] != "current":
            verdict = "unknown"
        elif ((rule.channel is not None and action.channel is None)
              or (rule.max_quantity is not None and (action.quantity is None or action.unit != rule.unit))):
            verdict = "unknown"
        elif ((rule.channel is not None and rule.channel != action.channel)
              or (rule.max_quantity is not None and action.quantity > rule.max_quantity)):
            verdict = "deny" if rule.effect in {"allow", "review"} else "no_match"
        else:
            verdict = rule.effect
        if verdict != "no_match":
            matches.append((row["entity"], revision, verdict))
    verdicts = {m[2] for m in matches}
    if "deny" in verdicts:
        evaluation = "deny"
    elif not incomplete and "unknown" not in verdicts:
        if "review" in verdicts:
            evaluation = "review"
        elif "allow" in verdicts:
            evaluation = "allow"
    visible = [m for m in matches if readable is None or m[0] in readable]
    return evaluation, visible, incomplete


def stale(conn, identity, reference, subject, current, *, historical=False, supporting=(), paths=()):
    if historical or (reference and current and reference == current.id and reliable(current)):
        return result("CF-06", [identity, subject], "clear", "Reference is current or explicitly historical.",
                      revisions=[current, *supporting], paths=paths)
    match = None
    if reference and current:
        hits = rows(conn, """
            MATCH (r:Revision {id:$current})-[:SUPERSEDES*1..16]->(old:Revision {id:$old})
            RETURN properties(old) AS revision LIMIT 1
        """, current=current.id, old=reference)
        match = queries._revision(hits[0]["revision"]) if hits else None
    verified = reliable(current) and reliable(match) and all(reliable(r) for r in supporting)
    verified &= not paths or any(not p["uncertain"] for p in paths)
    return result("CF-06", [identity, subject], classified(True, verified) if match else "unknown",
                  "Check the relied-on revision against its supersession chain.",
                  revisions=[current, match, *supporting], paths=paths)


def work_rows(conn, target, scope=None):
    return rows(conn, """
        MATCH (work:Entity)-[edge:AFFECTS|TARGETS]->(:Entity {id:$id})
        MATCH (work)-[:CURRENT]->(r:Revision)-[:ATTESTED_BY]->(e:Event)
        WHERE work.kind IN ['Task','Action'] AND ($unrestricted OR work.entity_id IN $scope)
        RETURN work.entity_id AS entity, properties(r) AS revision, e.actor_id AS actor,
               edge.verification AS verification, edge.quality AS quality, edge.id AS relationship_id,
               edge.evidence_ids AS evidence_ids ORDER BY entity LIMIT $limit
    """, id=f"entity:{target}", unrestricted=scope is None, scope=sorted(scope or ()), limit=SCOPE_LIMIT + 1)


def duplicate_work(target, peer, purpose, window, actor, *, identity=None, work=None, paths=()):
    other = queries._revision(peer["revision"])
    peer_fields = fields(other)
    if peer_fields.purpose and purpose and peer_fields.purpose != purpose:
        return None
    if peer["actor"] == actor or other.fields.get("status") in {"cancelled", "withdrawn"}:
        return None
    if not purpose or not peer_fields.purpose or not window or not peer_fields.window:
        status = "unknown"
    elif not window.overlaps(peer_fields.window):
        return None
    else:
        verified = reliable(work) and reliable(other) and peer_fields.exclusive_work and fields(work).exclusive_work
        status = classified(True, verified and all(not p["uncertain"] for p in paths))
    return result("CF-07", [target, peer["entity"], identity or target], status,
                  "Compare independently attributed work on the same target and purpose.",
                  revisions=[other, work], paths=paths)


def comparison_fact(revision):
    explicit = fields(revision).fact
    if explicit:
        return explicit
    available = revision.fields.get("available_at")
    if available:
        canonical_time = datetime.fromisoformat(available).astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
        return Fact(property="availability", unit="utc", value=canonical_time)
    return None


def contradictions(conn, entity, when=None):
    effective = utc_text(when or datetime.now(UTC))
    versions = rows(conn, """
       MATCH (:Entity {id:$id})-[:HAS_REVISION]->(r:Revision)
       WHERE r.effective_at <= $effective
       RETURN properties(r) AS revision ORDER BY r.effective_at DESC, r.id LIMIT $limit
    """, id=f"entity:{entity}", effective=effective, limit=SCOPE_LIMIT + 1)
    streams = defaultdict(list)
    for row in versions[:SCOPE_LIMIT]:
        raw = row["revision"]
        streams[_stream(raw)].append(raw)
    heads = [queries._revision(r) for distinct in streams.values() for r in _heads(distinct)]
    findings = []
    for a, b in combinations(heads, 2):
        if (a.source_namespace, a.source_scope) == (b.source_namespace, b.source_scope):
            continue
        if rows(conn, """
            MATCH (new:Revision)-[:SUPERSEDES*1..16]->(old:Revision)
            WHERE new.resolution_override=true AND
              ((new.id=$a AND old.id=$b) OR (new.id=$b AND old.id=$a))
            RETURN old.id AS id LIMIT 1
        """, a=a.id, b=b.id):
            continue
        left, right = comparison_fact(a), comparison_fact(b)
        if not left or not right or left.property != right.property:
            continue
        if left.window and right.window and not left.window.overlaps(right.window):
            continue
        if left.unit == right.unit and left.value == right.value:
            continue
        status = "unknown"
        if left.unit == right.unit and bool(left.window) == bool(right.window):
            aligned = bool(left.window and right.window) or a.effective_at == b.effective_at
            status = classified(True, aligned and reliable(a) and reliable(b))
        findings.append(result("CF-08", [entity], status,
                               "Independent current sources assert incompatible values for the same property.",
                               revisions=[a, b]))
    return findings, len(versions) > SCOPE_LIMIT


def preview(conn, actor, role, scope, action, readable=None, when=None):
    when = when or datetime.now(UTC)
    if action.operation not in get_args(Operation):
        return {"contract_version":3, "graph_revision":queries.graph_version(conn).graph_revision,
                "outcome":"unsupported_operation", "policy_decision":"unknown", "policies":[], "findings":[],
                "evaluation_completeness":"insufficient", "founder_review":True,
                "execution_authorized":False, "evaluated_at":when.isoformat()}
    root = queries.entity(conn, action.target)
    verdict, policies, bounded = policy_evaluation(conn, actor, role, scope, action, when, readable)
    findings = [result("CF-04", [action.target], {"deny": "confirmed", "allow": "clear",
                                                 "review": "clear", "unknown": "unknown"}[verdict],
                       "Evaluate effective founder rules and conditions.",
                       revisions=[row[1] for row in policies])]
    if action.operation in OPERATIONS:
        findings.append(reservation(conn, OPERATIONS[action.operation], action))
    if action.operation == "make_commitment":
        prerequisites, limited = graph_paths(conn, action.target, scope=readable)
        bounded |= limited
        findings.extend(evaluate_commitment(conn, action.target, None, action.target, root.current if root else None,
                                            [], proposed=True, due=action.due_at.isoformat() if action.due_at else None,
                                            timing=bool(root and root.kind=="Milestone"),
                                            capability=bool(root and root.kind=="Decision")))
        for identity, paths in prerequisites.items():
            prerequisite = queries.entity(conn, identity)
            if prerequisite.kind in {"Milestone", "Decision", "Task", "Goal"}:
                findings.extend(evaluate_commitment(conn, action.target, None, identity, prerequisite.current, paths,
                                                    proposed=True, due=action.due_at.isoformat() if action.due_at else None,
                                                    timing=prerequisite.kind=="Milestone",
                                                    capability=prerequisite.kind=="Decision"))
    if action.expected_revision and root:
        findings.append(stale(conn, action.target, action.expected_revision, action.target,
                              root.current, historical=action.historical_reference))
    if action.operation == "contact":
        if not action.purpose or not action.window:
            findings.append(result("CF-07", [action.target], "unknown",
                                   "Supply contact purpose and time window to check repeated work."))
        peers = work_rows(conn, action.target)
        bounded |= len(peers) > SCOPE_LIMIT
        for peer in peers[:SCOPE_LIMIT]:
            if readable is not None and peer["entity"] not in readable:
                bounded = True
                continue
            candidate = duplicate_work(action.target, peer, action.purpose, action.window, actor)
            if candidate:
                findings.append(candidate)
    statuses = {item["classification"] for item in findings}
    if verdict == "deny" or "confirmed" in statuses:
        outcome = "block"
    elif verdict == "review" or "potential" in statuses:
        outcome = "founder_review"
    elif bounded or root is None or verdict == "unknown" or "unknown" in statuses:
        outcome = "insufficient_information"
    else:
        outcome = "allow_within_policy"
    return {
        "contract_version": 3, "graph_revision": queries.graph_version(conn).graph_revision,
        "outcome": outcome, "policy_decision": verdict,
        "policies": [{"entity_id": identity, "revision_id": rev.id, "decision": decision}
                     for identity, rev, decision in policies],
        "findings": findings, "evaluation_completeness": "bounded" if bounded else
        ("insufficient" if "unknown" in statuses else "evaluated"),
        "founder_review": outcome != "allow_within_policy", "execution_authorized": False,
        "evaluated_at": when.isoformat(),
    }


def evaluate_entity(conn, identity, *, when=None, graph_limits=None):
    root = queries.entity(conn, identity)
    if not root:
        return [], False
    findings, bounded = contradictions(conn, identity, when)
    business = fields(root.current)
    active_commitment = root.kind == "Commitment" and not (
        reliable(root.current) and root.current.fields.get("status") in {"cancelled", "withdrawn"}
    )
    if active_commitment or business.relied_on_revision or root.kind == "Assumption":
        supports, limited = graph_paths(conn, identity, limits=graph_limits)
        bounded |= limited
        for subject, paths in supports.items():
            other = queries.entity(conn, subject)
            if active_commitment and other.kind in {"Milestone", "Decision", "Task", "Goal"}:
                findings.extend(evaluate_commitment(conn, identity, root.current, subject, other.current, paths,
                                                    timing=other.kind=="Milestone", capability=other.kind=="Decision"))
            if business.relied_on_revision or root.kind == "Assumption":
                if any(len(p["relationship_ids"]) == 1 for p in paths):
                    findings.append(stale(conn, identity, business.relied_on_revision, subject, other.current,
                                          historical=business.historical_reference, supporting=[root.current],
                                          paths=paths))
    peers = work_rows(conn, identity)
    bounded |= len(peers) > SCOPE_LIMIT
    for a, b in combinations(peers[:SCOPE_LIMIT], 2):
        left = queries._revision(a["revision"])
        if left.fields.get("status") in {"cancelled", "withdrawn"}:
            continue
        paths = [{"entity_ids": [row["entity"], identity], "relationship_ids": [row["relationship_id"]],
                  "evidence_ids": row["evidence_ids"],
                  "uncertain": row["verification"] not in queries.TRUSTED_FACTS or row["quality"] != "direct"}
                 for row in (a, b)]
        candidate = duplicate_work(identity, b, fields(left).purpose, fields(left).window,
                                   a["actor"], identity=a["entity"], work=left, paths=paths)
        if candidate:
            findings.append(candidate)
    # Recorded structured business actions are evaluated as observations, never executed.
    if business.action:
        origin = properties(conn, "Event", root.current.event_key)
        checked = preview(conn, origin["actor_id"], "agent" if origin.get("agent_id") else "observed",
                          origin["source_scope"], business.action, when=when)
        bounded |= checked["evaluation_completeness"] == "bounded"
        for item in checked["findings"]:
            if item["classification"] == "confirmed" and not reliable(root.current):
                item.update(classification="potential")
            item["id"] = digest([item["id"], identity])
            item["entity_ids"] = sorted(set(item["entity_ids"]) | {identity})
            item["evidence_ids"] = sorted(set(item["evidence_ids"]) | set(root.current.evidence_ids))
            item["fact_categories"] = sorted(set(item["fact_categories"]) | {root.current.verification})
            findings.append(item)
    return findings, bounded
