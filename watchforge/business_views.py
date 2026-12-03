"""Read-only connected context and metrics over a consistent graph revision."""

from datetime import UTC, datetime
import json

from . import conflicts, queries
from .consistency import fields
from .repository import rows, workspace

ENTITY_LIMIT = 100
METRIC_KINDS = {"Agent", "Lead", "Commitment", "Milestone", "Resource"}


def relevant_context(conn, request, principal):
    scope = principal.readable
    permitted = list(scope)
    seeds = [queries.entity(conn, ident) for ident in request.ids if ident in scope]
    truncated = False
    if request.keyword:
        hits = rows(conn, """
            MATCH (e:Entity)-[:CURRENT]->(r:Revision)
            WHERE e.entity_id IN $scope AND toLower(r.fields_json) CONTAINS $keyword
            RETURN e.entity_id AS entity ORDER BY entity LIMIT $limit
        """, scope=permitted, keyword=request.keyword.lower(), limit=request.limit + 1)
        truncated = len(hits) > request.limit
        seeds.extend(queries.entity(conn, row["entity"]) for row in hits[:request.limit])
    selected = {e.id: e for e in seeds if e is not None}
    edges = {}
    if request.expand:
        for seed in list(selected):
            context = queries.context(conn, seed, limit=queries.MAX_PAGE)
            truncated |= context.truncated
            for link in context.relationships:
                if {link.subject_id, link.object_id} <= scope:
                    edges[link.id] = link
                    for ident in (link.subject_id, link.object_id):
                        if ident not in selected:
                            entity = queries.entity(conn, ident)
                            if entity:
                                selected[ident] = entity
    included = list(selected.values())[:request.limit]
    included_ids = {entity.id for entity in included}
    active_policies = rows(conn, """
        MATCH (p:Policy)-[:CURRENT]->(r:Revision) WHERE p.entity_id IN $scope
        RETURN p.entity_id AS policy, properties(r) AS revision ORDER BY policy LIMIT $limit
    """, scope=permitted, limit=request.limit + 1)
    policies = []
    for row in active_policies[:request.limit]:
        revision = queries._revision(row["revision"])
        policy = fields(revision).policy
        if policy and set(policy.targets) & included_ids:
            now = datetime.now(UTC)
            if not policy.window or policy.window.start <= now < policy.window.end:
                policies.append({"entity_id": row["policy"], "revision_id": revision.id,
                                 "operation": policy.operation, "effect": policy.effect,
                                 "targets": sorted(set(policy.targets) & included_ids), "evidence_ids": revision.evidence_ids})
    matching = conflicts.list_findings(conn, scope, limit=request.limit, anchors=included_ids)
    return {"contract_version": 3, "graph_revision": workspace(conn)["graph_revision"],
            "entities": included, "relationships": [link.model_dump(mode="json") for link in edges.values()
                                if {link.subject_id, link.object_id} <= included_ids][:request.limit],
            "policies": policies, "findings": matching["findings"],
            "completeness": "bounded" if (truncated or len(selected) > request.limit or
                                         len(active_policies) > request.limit or len(edges) > request.limit
                                         or matching["completeness"] == "bounded") else "scoped",
            "semantic": "unconfigured"}


def metrics(conn, registry_entries=(), simulation_ids=()):
    timestamp = datetime.now(UTC)
    revision = workspace(conn)["graph_revision"]
    entity_rows = rows(conn, """
        MATCH (e:Entity) WHERE e.kind IN $kinds
        RETURN e.entity_id AS id ORDER BY id LIMIT $limit
    """, kinds=sorted(METRIC_KINDS), limit=ENTITY_LIMIT + 1)
    entities = [queries.entity(conn, row["id"]) for row in entity_rows[:ENTITY_LIMIT]]
    entity_quality = "bounded" if len(entity_rows) > ENTITY_LIMIT else "recorded_scope"
    def metric(name, entries, definition, completeness="recorded_scope", value=None):
        return {"name": name, "value": len(entries) if value is None and completeness != "unavailable" else value,
                "definition": definition, "source_records": entries, "graph_revision": revision,
                "computed_at": timestamp.isoformat(), "completeness": completeness}

    def ids(kind, predicate=lambda _: True, *, trusted=True):
        return [e.id for e in entities if e.kind == kind and e.current and
                (not trusted or e.current.verification in queries.TRUSTED_FACTS) and predicate(e.current.fields)]

    def due(fields, upcoming):
        at = fields.get("due_at")
        return at and fields.get("status") not in {"completed", "closed", "cancelled"} and (
            (datetime.fromisoformat(at) >= timestamp) == upcoming)

    observed = rows(conn, """
        MATCH (e:Event {status:'accepted'})
        WHERE e.agent_id IS NOT NULL RETURN DISTINCT e.agent_id AS id ORDER BY id LIMIT $limit
    """, limit=ENTITY_LIMIT+1)
    found = conflicts.list_findings(conn, limit=ENTITY_LIMIT)
    q = "bounded" if found["completeness"] == "bounded" else "recorded_scope"
    open_rows = [f for f in found["findings"] if f["state"] in {"requires_evidence", "requires_founder_review"}]
    providers = rows(conn, """
        MATCH (c:ConnectorState) RETURN c.provider AS provider, c.id AS source,
              c.completeness AS completeness,c.last_sync AS last_sync ORDER BY provider LIMIT $limit
    """, limit=ENTITY_LIMIT+1)
    entries = [
        metric("connected_agents", [p["principal_id"] for p in registry_entries if p.get("state") == "authenticated"
                                    and p.get("permission") == "agent"],
               "Agents with recent authenticated runtime activity",
               "process_local" if registry_entries else "unavailable"),
        metric("observed_agents", [r["id"] for r in observed[:ENTITY_LIMIT]], "Distinct accepted event agent identities",
               "bounded" if len(observed)>ENTITY_LIMIT else "recorded_scope"),
        metric("potential_leads", ids("Lead", lambda x: x["status"] == "potential", trusted=False),
               "Current recorded potential leads, including agent claims", entity_quality),
        metric("qualified_leads", ids("Lead", lambda x: x["status"] == "qualified"),
               "Current verified qualified leads", entity_quality),
        metric("customer_commitments", ids("Commitment"), "Current verified commitments", entity_quality),
        metric("upcoming_milestones", ids("Milestone", lambda x: due(x, True)),
               "Current verified open milestones due at or after query time", entity_quality),
        metric("overdue_milestones", ids("Milestone", lambda x: due(x, False)),
               "Current verified open milestones due before query time", entity_quality),
        metric("open_conflicts", [f["id"] for f in open_rows if f["classification"] in {"confirmed","potential"}],
               "Current confirmed or potential findings awaiting review", q),
        metric("potential_conflicts", [f["id"] for f in open_rows if f["classification"] == "potential"],
               "Current open concerns without sufficient verified facts", q),
        metric("founder_attention", [f["id"] for f in open_rows if f["founder_review"]],
               "Current findings requiring a founder decision or more evidence", q),
    ]
    decision_data = {}
    for label in ("DecisionProposal", "DecisionExecution"):
        records = rows(conn, f"MATCH (n:{label}) RETURN n.data_json AS record ORDER BY n.id LIMIT $limit",
                       limit=ENTITY_LIMIT + 1)
        decision_data[label] = ([json.loads(item["record"]) for item in records[:ENTITY_LIMIT]],
                                "bounded" if len(records) > ENTITY_LIMIT else "recorded_scope")

    proposals, proposal_quality = decision_data["DecisionProposal"]
    executions, execution_quality = decision_data["DecisionExecution"]
    for name, selected, quality, states, definition in (
        ("resolutions_awaiting_review", proposals, proposal_quality, {"awaiting_review", "deferred"},
         "Current proposal versions awaiting a founder decision"),
        ("resolutions_approved", proposals, proposal_quality, {"approved", "prepared", "dispatching"},
         "Current approved proposals pending dispatch or operation confirmation"),
        ("stale_approvals", proposals, proposal_quality, {"stale"}, "Current proposals invalidated by revalidation"),
        ("rejected_resolutions", proposals, proposal_quality, {"rejected"}, "Current founder rejected or revoked proposals"),
        ("partial_resolution_outcomes", executions, execution_quality, {"partially_completed"},
         "Executions with a verified local operation and an unresolved or interrupted provider step"),
        ("unknown_execution_outcomes", executions, execution_quality, {"unknown"},
         "Executions whose external outcome or attribution remains uncertain without a verified internal step"),
        ("resolution_reconciliation_backlog", executions, execution_quality,
         {"prepared", "dispatching", "awaiting_reconciliation", "partially_completed", "unknown"},
         "Executions eligible for inspection or recovery"),
    ):
        entries.append(metric(name, [x["id"] for x in selected if x["state"] in states], definition, quality))
    entries.append(metric("simulation_runs", list(simulation_ids),
                          "Retained comparisons from one isolated Relate snapshot each", "bounded_retention"))
    for mode, name in (("actual_provider", "verified_provider_operations"),
                       ("simulated_provider", "verified_simulated_provider_operations")):
        ids = [x["id"] for x in executions if x.get("verification", {}).get("outcome") == "verified_success"
               and x.get("attempts") and x["attempts"][0]["provider_evidence"] == mode]
        entries.append(metric(name, ids, "Operations with matching independent provider readback and attribution",
                              execution_quality))
    internal = [event["event_key"] for run in executions for event in run["internal_receipts"]]
    entries.append(metric("verified_internal_resolution_operations", internal,
                          "Internal operations committed by the guarded writer", execution_quality))
    def closed_by(run, evidence):
        return {f["id"] for f in run.get("final_conflicts", [])
                if f["state"] in {"resolved_by_state", "no_longer_applicable"} and f["trigger_event_key"] in evidence}

    internal_resolved, provider_resolved, simulated_resolved = set(), set(), set()
    for run in executions:
        internal_resolved.update(closed_by(run, {r["event_key"] for r in run["internal_receipts"]}))
        if run.get("reconciliation_receipt") and run.get("verification", {}).get("outcome") == "verified_success":
            closed = closed_by(run, {run["reconciliation_receipt"]["event_key"]})
            selected = provider_resolved if run["attempts"][0]["provider_evidence"] == "actual_provider" else simulated_resolved
            selected.update(closed)
    entries.append(metric("conflicts_resolved_by_verified_resolution", sorted(internal_resolved | provider_resolved),
                          "Distinct findings closed by durable internal or actual provider evidence", execution_quality))
    entries.append(metric("conflicts_resolved_by_simulated_provider", sorted(simulated_resolved),
                          "Distinct findings closed by synthetic provider fixture evidence", execution_quality))
    capacities = [{"entity_id": e.id, "unit": e.unit, "available": e.available,
                   "peak_reserved": e.capacity - e.available, "source_revision": e.current.id}
                  for e in entities if e.kind == "Resource" and e.current
                  and e.current.verification in queries.TRUSTED_FACTS]
    return {"contract_version": 3, "graph_revision": revision, "computed_at": timestamp.isoformat(),
            "metrics": entries, "resources": capacities, "resource_completeness": entity_quality,
            "integrations": providers[:ENTITY_LIMIT], "integration_completeness": (
                "unavailable" if not providers else ("bounded" if len(providers)>ENTITY_LIMIT else "recorded_scope"))}


def blast_radius(conn, identity, scope=None, limit=40):
    from .consistency import graph_paths

    root = queries.entity(conn, identity)
    if root is None or (scope is not None and identity not in scope):
        return None
    targets, bounded = graph_paths(conn, identity, "in", scope)
    affected = []
    related_context = {}
    side_links = {"RESPONSIBLE_FOR", "PERFORMS", "SUPPORTS", "CREATES", "AFFECTS", "APPROVED_BY"}
    keys = [identity, *targets]
    for key in keys[:limit + 1]:
        selected = queries.context(conn, key, limit=queries.MAX_PAGE)
        bounded |= selected.truncated
        if key != identity:
            affected.append({"entity": selected.entity, "paths": targets[key]})
        for relation in selected.relationships:
            ids = {relation.subject_id, relation.object_id}
            if relation.kind not in side_links or (scope is not None and not ids <= scope):
                continue
            other = next(iter(ids - {key}), None)
            if other and other not in keys:
                related_context[relation.id] = {"business_entity": queries.entity(conn, other),
                                               "relationship": relation.model_dump(mode="json")}
    return {"contract_version":3,"graph_revision":workspace(conn)["graph_revision"],"root":root,
            "affected":affected,"business_context":list(related_context.values())[:limit],
            "completeness":"bounded" if bounded or len(keys)>limit+1 or len(related_context)>limit
            else ("scoped" if scope is not None else "evaluated")}
