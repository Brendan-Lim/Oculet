"""Bounded logical snapshots over the live writer's Relate transaction."""

from collections import defaultdict
from contextlib import contextmanager
from dataclasses import dataclass
import re

import relate

from . import consistency
from .repository import rows, workspace
from .schema import initialize
from .security import canonical, digest

NODE_LIMIT = 4096
LINK_LIMIT = 6144
BYTE_LIMIT = 4 * 1024 * 1024
LEDGER_LABELS = ["DecisionProposal", "DecisionSimulation", "DecisionApproval", "DecisionExecution", "DecisionAudit",
                 "DecisionProviderPermit"]
TOKEN = re.compile(r"[A-Za-z][A-Za-z0-9_]*")


class SnapshotLimit(ValueError):
    pass


@dataclass
class Snapshot:
    graph_revision: int
    fingerprint: str
    nodes: list
    links: list
    size: int


def _safe_fields(labels, attributes):
    if "Evidence" in labels:
        return {key: value for key, value in attributes.items() if key not in {"content", "source_ref"}}
    if "ConnectorState" in labels and (attributes.get("batch_json") or "").startswith("{"):
        # Rules only need the batch identity/incompleteness, not queued source content.
        attributes = {**attributes, "batch_json": digest(attributes["batch_json"])}
    return attributes


def capture(conn):
    selected = rows(conn, """
        MATCH (n)
        WHERE NONE (label IN labels(n) WHERE label IN $excluded)
        RETURN id(n) AS native_id, labels(n) AS labels
        ORDER BY native_id LIMIT $limit
    """, excluded=LEDGER_LABELS, limit=NODE_LIMIT + 1)
    if len(selected) > NODE_LIMIT:
        raise SnapshotLimit("snapshot_node_limit")
    node_data = []
    byte_count = 0
    for offset in range(0, len(selected), 24):
        selected_ids = [node["native_id"] for node in selected[offset:offset + 24]]
        for entry in rows(conn, """
            MATCH (n) WHERE id(n) IN $ids
            RETURN id(n) AS native_id, labels(n) AS labels, properties(n) AS attributes ORDER BY native_id
        """, ids=selected_ids):
            record = dict(entry)
            record["labels"] = sorted(record["labels"])
            record["attributes"] = _safe_fields(record["labels"], record["attributes"])
            byte_count += len(canonical(record).encode("utf-8"))
            if byte_count > BYTE_LIMIT:
                raise SnapshotLimit("snapshot_byte_limit")
            node_data.append(record)
    links = rows(conn, """
        MATCH (n)-[r]->(m)
        WHERE NONE (label IN labels(n) WHERE label IN $excluded)
          AND NONE (label IN labels(m) WHERE label IN $excluded)
        RETURN id(n) AS start, id(m) AS end, type(r) AS kind, properties(r) AS attributes
        ORDER BY start, end, kind, id(r) LIMIT $limit
    """, excluded=LEDGER_LABELS, limit=LINK_LIMIT + 1)
    links = [dict(item) for item in links]
    if len(links) > LINK_LIMIT:
        raise SnapshotLimit("snapshot_relationship_limit")
    byte_count += sum(len(canonical(row).encode("utf-8")) for row in links)
    if byte_count > BYTE_LIMIT:
        raise SnapshotLimit("snapshot_byte_limit")
    # Use a stable logical identity to avoid invalidations caused by internal storage IDs.
    identities = {node["native_id"]: (node["labels"], node["attributes"]["id"]) for node in node_data}
    nodes_for_hash = [(node["labels"], node["attributes"]) for node in node_data]
    links_for_hash = [(identities[row["start"]], identities[row["end"]], row["kind"], row["attributes"])
                      for row in links]
    fingerprint = digest([4, consistency.RULE_VERSION, sorted(nodes_for_hash, key=canonical),
                          sorted(links_for_hash, key=canonical)])
    return Snapshot(workspace(conn)["graph_revision"], fingerprint, node_data, links, byte_count)


@contextmanager
def branch(snapshot):
    conn = relate.connect(":memory:")
    try:
        # Preserve constraints and indexes in the counterfactual store. Initialize creates a
        # marker which is then replaced by the exact captured marker in the copy transaction.
        initialize(conn)
        conn.autocommit = False
        conn.execute("MATCH (w:Workspace) DELETE w")
        ids = {}
        groups = defaultdict(list)
        for record in snapshot.nodes:
            groups[tuple(record["labels"])].append(record)
        for labels, records in groups.items():
            if not labels or not all(TOKEN.fullmatch(label) for label in labels):
                raise SnapshotLimit("unsupported_snapshot_label")
            types = ":".join(labels)
            for item in rows(conn, f"""
                UNWIND $records AS entry CREATE (n:{types})
                SET n += entry.attributes RETURN entry.native_id AS original, id(n) AS copy
            """, records=records):
                ids[item["original"]] = item["copy"]
        connections = defaultdict(list)
        for record in snapshot.links:
            connections[record["kind"]].append({"start": ids[record["start"]], "end": ids[record["end"]],
                                                "attributes": record["attributes"]})
        for kind, records in connections.items():
            if not TOKEN.fullmatch(kind):
                raise SnapshotLimit("unsupported_snapshot_relationship")
            conn.execute(f"""
                UNWIND $records AS entry
                MATCH (a), (b) WHERE id(a)=entry.start AND id(b)=entry.end
                CREATE (a)-[r:{kind}]->(b) SET r += entry.attributes
            """, {"records": records})
        if len(ids) != len(snapshot.nodes) or capture(conn).fingerprint != snapshot.fingerprint:
            raise SnapshotLimit("snapshot_copy_mismatch")
        conn.commit()
        yield conn
    finally:
        conn.close()
