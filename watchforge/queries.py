"""Bounded, parameterized read projections over actual Relate state."""

from collections import deque
from datetime import datetime
import json

from .integrations.extraction import SUMMARY, review_reason
from .models import (
    Activity, ActivityPage, Context, Entity, Evidence, GraphVersion, History, Impact,
    ImpactItem, ImpactPath, Projection, Relationship, ResourceBalance, Revision,
)
from .repository import one, properties, rows, workspace
from .security import digest

MAX_DEPTH = 4
MAX_PAGE = 100
FANOUT = 16
PATH_LIMIT = 128
CANDIDATE_LIMIT = 24
TRUSTED_FACTS = {"observed_fact", "founder_confirmed"}

# Consumed by the native writer service and fixture WASM parity harness.
INCOMING_DEPENDENCIES = """
MATCH (root:Entity {id:$anchor})<-[rel:DEPENDS_ON]-(dependent:Entity)
WHERE rel.quality = 'direct'
RETURN dependent.entity_id AS dependent_id, rel.id AS relationship_id,
       rel.evidence_ids AS evidence_ids, rel.verification AS verification
ORDER BY dependent_id, relationship_id LIMIT $limit
"""

_ENTITY_FIELDS = """
RETURN properties(e) AS entity, properties(r) AS revision
ORDER BY e.entity_id LIMIT $limit
"""
_REL_FIELDS = """
RETURN rel.id AS id, startNode(rel).entity_id AS subject_id, endNode(rel).entity_id AS object_id,
       type(rel) AS kind, rel.quality AS quality, rel.revision_id AS revision_id,
       rel.verification AS verification, rel.evidence_ids AS evidence_ids
ORDER BY id LIMIT $limit
"""


def _limit(value, cap):
    if type(value) is not int or not 1 <= value <= cap:
        raise ValueError(f"Use a limit from 1 through {cap}")
    return value


def graph_version(conn):
    current = workspace(conn)
    return GraphVersion(schema_version=current["schema_version"], graph_revision=current["graph_revision"])


def _revision(props):
    if not props:
        return None
    return Revision.model_validate({
        **{key: value for key, value in props.items() if key in Revision.model_fields},
        "fields": json.loads(props["fields_json"]),
    })


def _entity(row):
    props = row["entity"]
    candidates = props.get("candidates", [])
    return Entity(
        id=props["entity_id"], kind=props["kind"], state=props["state"], current=_revision(row["revision"]),
        candidates=candidates[:CANDIDATE_LIMIT], candidates_truncated=len(candidates) > CANDIDATE_LIMIT,
        capacity=props.get("capacity"), available=props.get("available"), unit=props.get("unit"),
    )


def entity(conn, entity_id):
    result = one(conn, """
        MATCH (e:Entity {id:$id}) OPTIONAL MATCH (e)-[:CURRENT]->(r:Revision)
        RETURN properties(e) AS entity, properties(r) AS revision
    """, id=f"entity:{entity_id}")
    return _entity(result) if result else None


def context(conn, entity_id, limit):
    _limit(limit, MAX_PAGE)
    record = entity(conn, entity_id)
    if record is None:
        return None
    linked = rows(conn, """
        MATCH (e:Entity {id:$id})-[rel]-(other:Entity) WHERE rel.revision_id IS NOT NULL
    """ + _REL_FIELDS, id=f"entity:{entity_id}", limit=limit + 1)
    return Context(graph_revision=graph_version(conn).graph_revision, entity=record,
                   relationships=[Relationship.model_validate(item) for item in linked[:limit]],
                   truncated=len(linked) > limit)


def history(conn, entity_id, limit):
    _limit(limit, MAX_PAGE)
    if properties(conn, "Entity", f"entity:{entity_id}") is None:
        return None
    revisions = rows(conn, """
        MATCH (:Entity {id:$id})-[:HAS_REVISION]->(r:Revision)
        RETURN properties(r) AS revision
        ORDER BY r.effective_at DESC, r.source_revision DESC, r.id LIMIT $limit
    """, id=f"entity:{entity_id}", limit=limit + 1)
    balances = rows(conn, """
        MATCH (:Entity {id:$id})-[:HAS_BALANCE]->(b:ResourceBalance)
        RETURN properties(b) AS balance ORDER BY b.graph_revision DESC LIMIT $limit
    """, id=f"entity:{entity_id}", limit=limit + 1)
    return History(graph_revision=graph_version(conn).graph_revision,
                   revisions=[_revision(row["revision"]) for row in revisions[:limit]],
                   balances=[ResourceBalance.model_validate(row["balance"]) for row in balances[:limit]],
                   truncated=len(revisions) > limit or len(balances) > limit)


def projection(conn, limit):
    _limit(limit, MAX_PAGE)
    found = rows(conn, "MATCH (e:Entity) OPTIONAL MATCH (e)-[:CURRENT]->(r:Revision) " + _ENTITY_FIELDS,
                 limit=limit + 1)
    selected = [_entity(row) for row in found[:limit]]
    links = rows(conn, """
        MATCH (a:Entity)-[rel]->(b:Entity)
        WHERE a.id IN $ids AND b.id IN $ids AND rel.revision_id IS NOT NULL
    """ + _REL_FIELDS, ids=[f"entity:{item.id}" for item in selected], limit=limit + 1)
    return Projection(graph_revision=graph_version(conn).graph_revision, entities=selected,
                      relationships=[Relationship.model_validate(row) for row in links[:limit]],
                      truncated=len(found) > limit or len(links) > limit)


def _evidence_of(record):
    return record.current.evidence_ids if record.current else []


def _reliable(record):
    return record.current is not None and record.current.verification in TRUSTED_FACTS


def _timeline(root, affected, paths):
    if affected.kind != "Commitment":
        return "not_applicable"
    if not (_reliable(root) and _reliable(affected) and any(not path.uncertain for path in paths)):
        return "unknown"
    release = root.current.fields.get("available_at")
    due = affected.current.fields.get("due_at")
    if release is None or due is None:
        return "unknown"
    return "conflict" if datetime.fromisoformat(due) < datetime.fromisoformat(release) else "clear"


def impact(conn, entity_id, depth, limit):
    _limit(depth, MAX_DEPTH)
    _limit(limit, MAX_PAGE)
    root = entity(conn, entity_id)
    if root is None:
        return None
    graph_revision = graph_version(conn).graph_revision
    entities = {root.id: root}
    paths = {}
    edge_rows = {}
    frontier = deque([ImpactPath(entity_ids=[root.id], relationship_ids=[], evidence_ids=_evidence_of(root),
                                 uncertain=not _reliable(root))])
    bounded = False
    path_count = 0
    while frontier and path_count < PATH_LIMIT:
        path = frontier.popleft()
        anchor = path.entity_ids[-1]
        if anchor not in edge_rows:
            edge_rows[anchor] = rows(conn, INCOMING_DEPENDENCIES, anchor=f"entity:{anchor}", limit=FANOUT + 1)
        edges = edge_rows[anchor]
        if not edges:
            continue
        if len(path.relationship_ids) >= depth:
            bounded |= any(edge["dependent_id"] not in path.entity_ids for edge in edges)
            continue
        bounded |= len(edges) > FANOUT
        for edge in edges[:FANOUT]:
            target = edge["dependent_id"]
            if target in path.entity_ids:
                continue
            if (target not in paths and len(paths) >= limit) or path_count >= PATH_LIMIT:
                bounded = True
                continue
            if target not in entities:
                entities[target] = entity(conn, target)
            dependent = entities[target]
            if dependent is None:
                continue
            next_path = ImpactPath(
                entity_ids=[*path.entity_ids, target],
                relationship_ids=[*path.relationship_ids, edge["relationship_id"]],
                evidence_ids=list(dict.fromkeys(path.evidence_ids + edge["evidence_ids"] + _evidence_of(dependent))),
                uncertain=path.uncertain or edge["verification"] not in TRUSTED_FACTS or not _reliable(dependent),
            )
            paths.setdefault(target, []).append(next_path)
            frontier.append(next_path)
            path_count += 1
    return Impact(
        root=root, graph_revision=graph_revision, depth_limit=depth, result_limit=limit, fanout_limit=FANOUT,
        path_limit=PATH_LIMIT, completeness="bounded" if bounded or frontier else "complete",
        affected=[ImpactItem(entity=entities[key], paths=found, timeline=_timeline(root, entities[key], found))
                  for key, found in paths.items()],
    )


def evidence(conn, evidence_id):
    result = properties(conn, "Evidence", evidence_id)
    return Evidence.model_validate(result) if result else None


def extraction_status(conn, evidence_id):
    source = evidence(conn, evidence_id)
    if source is None or source.format != "message":
        return None
    interpretations = rows(conn, """
        MATCH (e:Event {causation_id:$evidence_id})-[:HAS_EVIDENCE]->(v:Evidence)
        WHERE e.status='accepted' AND e.activity_summary=$summary AND v.source_ref=$ref
          AND e.verification IN ['agent_claim', 'ai_interpretation']
        RETURN e.id AS event_key, e.actor_id AS actor_id, e.runtime_id AS runtime_id,
               e.session_id AS session_id, e.verification AS verification,
               v.id AS evidence_id, v.content AS content
        ORDER BY e.ingested_at DESC, e.id LIMIT 20
    """, evidence_id=evidence_id, summary=SUMMARY, ref="extraction:" + evidence_id)
    for record in interpretations:
        result = json.loads(record.pop("content"))
        record["uncertain"] = result["extraction"]["uncertain"]
    reason = review_reason(source)
    state = "awaiting_extraction"
    if reason:
        state = "human_review_required"
    elif interpretations:
        latest = interpretations[0]
        if latest["uncertain"]:
            state, reason = "human_review_required", "uncertain_interpretation"
        else:
            state = ("agent_interpretation_available" if latest["verification"] == "agent_claim"
                     else "local_interpretation_available")
    locality = ("local_interpretation_available" if any(
        record["verification"] == "ai_interpretation" for record in interpretations) else "local_inference_unavailable")
    return {"evidence_id": evidence_id, "state": state, "reason": reason, "local": locality,
            "hosted": "hosted_inference_not_configured", "interpretations": interpretations}


def activity(conn, limit, status):
    _limit(limit, MAX_PAGE)
    matches = rows(conn, """
        MATCH (e:Event) WHERE $status IS NULL OR e.status=$status
        WITH e ORDER BY e.ingested_at DESC, e.id LIMIT $limit
        OPTIONAL MATCH (e)-[:HAS_EVIDENCE]->(v:Evidence)
        RETURN e.id AS event_key, e.event_id AS event_id, e.event_kind AS event_kind, e.actor_id AS actor_id,
               e.agent_id AS agent_id, e.runtime_id AS runtime_id, e.session_id AS session_id, e.status AS status, e.verification AS verification, e.occurred_at AS occurred_at,
               e.observed_at AS observed_at, e.ingested_at AS ingested_at, e.activity_summary AS summary,
               collect(v.id) AS evidence_ids
        ORDER BY ingested_at DESC, event_key
    """, limit=limit + 1, status=status)
    return ActivityPage(graph_revision=graph_version(conn).graph_revision,
                        activity=[Activity.model_validate(item) for item in matches[:limit]],
                        truncated=len(matches) > limit)


def reconciliation(conn, authority, limit):
    _limit(limit, MAX_PAGE)
    if authority is None:
        raise PermissionError("authority_required")
    stream = properties(conn, "SourceStream", digest([authority.namespace, authority.scope]))
    outstanding = rows(conn, """
        MATCH (e:Event {status:'deferred'})
        WHERE e.source_namespace=$namespace AND e.source_scope=$scope AND e.actor_id=$actor
        RETURN e.id AS event_key, e.event_id AS event_id, e.reason AS reason, e.slot_sequence AS sequence
        ORDER BY sequence, event_key LIMIT $limit
    """, namespace=authority.namespace, scope=authority.scope, actor=authority.actor_id, limit=limit + 1)
    return {"sequence": stream["sequence"] if stream else 0, "cursor": stream.get("cursor") if stream else None,
            "pending": outstanding[:limit], "truncated": len(outstanding) > limit}
