"""Reproduce the matched native database benchmark."""

import argparse
from collections import defaultdict
import hashlib
import json
import math
from pathlib import Path
import platform
import resource
import sqlite3
import statistics
import subprocess
import sys
import tempfile
from time import perf_counter_ns

import relate

KINDS = ("DEPENDS_ON", "REQUIRES", "RELIES_ON", "CONSUMES")
TIERS = (100, 500, 1000, 1350)
ROOT = "e0000"
SCOPE = Path(__file__).resolve().parents[1]
PROTOCOL = Path(__file__).with_name("README.md")
RELATE_QUERY = """MATCH p=(root:Record {id:$root})<-[:DEPENDS_ON|REQUIRES|RELIES_ON|CONSUMES*1..3]-(:Record)
WHERE all(n IN nodes(p) WHERE single(m IN nodes(p) WHERE m = n))
RETURN [n IN nodes(p) | n.id] AS ids, [e IN relationships(p) | e.id] AS edge_ids"""
SQLITE_QUERY = """WITH RECURSIVE walk(tail, ids, edge_ids, depth) AS (
  SELECT :root, :root, '', 0
  UNION ALL
  SELECT e.src, w.ids || ',' || e.src, ltrim(w.edge_ids || ',' || e.id, ','), w.depth + 1
  FROM walk w JOIN edges e ON e.dst = w.tail
  WHERE w.depth < 3 AND instr(',' || w.ids || ',', ',' || e.src || ',') = 0
)
SELECT ids, edge_ids FROM walk WHERE depth > 0"""


def encoded(value):
    return json.dumps(value, separators=(",", ":"), sort_keys=True).encode()


def sha(value):
    return hashlib.sha256(encoded(value)).hexdigest()


def fixture(size, density):
    ids = [f"e{i:04d}" for i in range(size)]
    edges = set()
    for i in range(1, size):
        edges.add((ids[i], ids[(i - 1) // 3], KINDS[i % 4]))
        if density == "dense":
            for offset in range(1, 5):
                edges.add((ids[i], ids[(i * (5 + offset) + offset) % size], KINDS[(i + offset) % 4]))
            if i <= min(22, size - 1):
                edges.add((ids[i], ROOT, KINDS[i % 4]))
    edges.add((ROOT, ids[5], "RELIES_ON"))
    edges.add((ids[1], ROOT, "CONSUMES"))
    return [(id, 20261128) for id in ids], [
        (a, b, kind, f"r{i:05d}") for i, (a, b, kind) in enumerate(sorted(edges))
    ]


def expected(links):
    incoming = defaultdict(list)
    for source, target, kind, id in links:
        incoming[target].append((source, id))
    found = []

    def visit(nodes, edges):
        if len(edges) == 3:
            return
        for source, id in incoming[nodes[-1]]:
            if source not in nodes:
                route = (*nodes, source), (*edges, id)
                found.append(route)
                visit(*route)

    visit((ROOT,), ())
    return sorted(found)


class Relate:
    query = RELATE_QUERY
    version = relate.__version__

    def __init__(self, path=None):
        self.conn = relate.connect(str(path) if path else ":memory:")
        self.conn.autocommit = False

    def load(self, nodes, edges):
        self.conn.execute("CREATE INDEX record_id IF NOT EXISTS FOR (n:Record) ON (n.id)")
        self.conn.execute("UNWIND $nodes AS row CREATE (:Record {id:row[0], date:row[1]})", {"nodes": nodes})
        for kind in KINDS:
            self.conn.execute(
                f"UNWIND $edges AS row MATCH (a:Record {{id:row[0]}}), (b:Record {{id:row[1]}}) "
                f"CREATE (a)-[:{kind} {{id:row[2]}}]->(b)",
                {"edges": [(a, b, id) for a, b, t, id in edges if t == kind]},
            )
        self.conn.commit()

    def paths(self):
        rows = self.conn.execute(self.query, {"root": ROOT}).fetchall()
        return sorted((tuple(r["ids"]), tuple(r["edge_ids"])) for r in rows)

    def commit(self, index, date):
        self.conn.rollback()
        self.conn.execute("MATCH (n:Record {id:$root}) SET n.date=$date "
                          "CREATE (:BenchEvent {id:$id})-[:RECORDED_FOR]->(n)",
                          {"root": ROOT, "date": date, "id": index})
        self.conn.commit()

    def state(self):
        return (self.conn.execute("MATCH (n:Record {id:$root}) RETURN n.date AS date", {"root": ROOT}).fetchone()["date"],
                self.conn.execute("MATCH (e:BenchEvent)-[:RECORDED_FOR]->(:Record {id:$root}) RETURN count(e) AS n",
                                  {"root": ROOT}).fetchone()["n"])

    def close(self):
        self.conn.close()


class SQLite:
    query = SQLITE_QUERY
    version = sqlite3.sqlite_version

    def __init__(self, path=None):
        self.conn = sqlite3.connect(str(path) if path else ":memory:")
        self.conn.execute("PRAGMA foreign_keys=ON")
        if path:
            assert self.conn.execute("PRAGMA journal_mode=WAL").fetchone()[0] == "wal"
            self.conn.execute("PRAGMA synchronous=FULL")

    def load(self, nodes, edges):
        self.conn.executescript("""
          CREATE TABLE records(id TEXT PRIMARY KEY NOT NULL, date INTEGER NOT NULL);
          CREATE TABLE edges(src TEXT NOT NULL REFERENCES records, dst TEXT NOT NULL REFERENCES records,
                             kind TEXT NOT NULL, id TEXT PRIMARY KEY NOT NULL);
          CREATE INDEX in_edges ON edges(dst, src, id);
          CREATE INDEX out_edges ON edges(src, dst, id);
          CREATE TABLE events(id INTEGER PRIMARY KEY, target TEXT NOT NULL REFERENCES records);
          CREATE INDEX event_target ON events(target);
        """)
        self.conn.executemany("INSERT INTO records VALUES(?, ?)", nodes)
        self.conn.executemany("INSERT INTO edges VALUES(?, ?, ?, ?)", edges)
        self.conn.commit()

    def paths(self):
        rows = self.conn.execute(self.query, {"root": ROOT}).fetchall()
        return sorted((tuple(a.split(",")), tuple(b.split(","))) for a, b in rows)

    def commit(self, index, date):
        with self.conn:
            self.conn.execute("UPDATE records SET date = ? WHERE id = ?", (date, ROOT))
            self.conn.execute("INSERT INTO events VALUES (?, ?)", (index, ROOT))

    def state(self):
        return self.conn.execute("""SELECT date, (SELECT count(*) FROM events WHERE target = :root)
                                    FROM records WHERE id = :root""", {"root": ROOT}).fetchone()

    def close(self):
        self.conn.close()


def timed(action):
    start = perf_counter_ns()
    value = action()
    return (perf_counter_ns() - start) / 1e6, value


def measure(engine, size, density):
    nodes, links = fixture(size, density)
    oracle = expected(links)
    metrics = defaultdict(list)

    def record(label, action):
        ms, result = timed(action)
        metrics[label].append(ms)
        return result

    with tempfile.TemporaryDirectory(prefix="oculet-matched-") as scratch:
        disk = Path(scratch) / "store"
        store = record("first_open_ms", lambda: engine(disk))
        try:
            record("seed_ms", lambda: store.load(nodes, links))
            for _ in range(2):
                assert store.paths() == oracle
            for _ in range(25):
                assert record("path_ms", store.paths) == oracle
            for trial in range(1, 16):
                record("durable_commit_ms", lambda: store.commit(trial, 20261200 + trial))
                assert record("after_commit_query_ms", store.paths) == oracle
                metrics["commit_and_query_ms"].append(metrics["durable_commit_ms"][-1] + metrics["after_commit_query_ms"][-1])

            def alternative(date):
                def load():
                    branch = engine()
                    branch.load(nodes, links)
                    return branch
                branch = record("branch_create_ms", load)
                try:
                    def evaluate():
                        branch.commit(1, date)
                        return branch.paths()
                    assert record("branch_update_query_ms", evaluate) == oracle
                    assert branch.state() == (date, 1)
                    return branch
                except BaseException:
                    branch.close()
                    raise

            for _ in range(7):
                wall = perf_counter_ns()
                one = alternative(20261221)
                try:
                    two = alternative(20261222)
                    try:
                        assert one.state() == (20261221, 1) and two.state() == (20261222, 1)
                        assert store.state() == (20261215, 15)
                    finally:
                        two.close()
                finally:
                    one.close()
                metrics["two_branches_total_ms"].append((perf_counter_ns() - wall) / 1e6)
        finally:
            store.close()
        size_bytes = sum(p.stat().st_size for p in Path(scratch).rglob("*") if p.is_file())
        for _ in range(5):
            reopened = record("reopen_ms", lambda: engine(disk))
            try:
                assert record("reopen_first_query_ms", reopened.paths) == oracle
                assert reopened.state() == (20261215, 15)
            finally:
                reopened.close()
    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    if sys.platform != "darwin":
        rss *= 1024
    return {"engine": engine.__name__, "version": engine.version, "business_entities": size, "nodes": len(nodes),
            "relationships": len(links), "final_nodes": len(nodes) + 15, "final_relationships": len(links) + 15,
            "density": density, "workload_sha256": sha((nodes, links)), "paths_sha256": sha(oracle),
            "exact_path_count": len(oracle), "expected_paths": oracle, "correct": True,
            "store_bytes_after_close": size_bytes, "process_peak_rss_bytes": rss,
            "raw_ms": dict(metrics), "summary": {label: {"n": len(samples), "median": statistics.median(samples),
            "p95": sorted(samples)[math.ceil(.95 * len(samples)) - 1]} for label, samples in metrics.items()}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--case", nargs=3, metavar=("ENGINE", "SIZE", "DENSITY"))
    args = parser.parse_args()
    engines = {"relate": Relate, "sqlite": SQLite}
    if args.case:
        engine, size, density = args.case
        print(json.dumps(measure(engines[engine], int(size), density)))
        return
    if not args.output or args.output.exists():
        parser.error("Supply a new --output path")
    results = {"protocol_sha256": hashlib.sha256(PROTOCOL.read_bytes()).hexdigest(), "machine": platform.platform(),
               "cpu": platform.processor(), "python": platform.python_version(), "versions": {"relate": Relate.version, "sqlite": SQLite.version},
               "operations": {"relate_paths": RELATE_QUERY, "sqlite_paths": SQLITE_QUERY},
               "cases": [], "failures": []}
    for index, size in enumerate(TIERS):
        for density in ("sparse", "dense"):
            for engine in (tuple(engines) if index % 2 == 0 else tuple(reversed(engines))):
                case = [engine, str(size), density]
                print("Running", *case, flush=True)
                child = subprocess.run([sys.executable, str(Path(__file__).resolve()), "--case", *case],
                                       text=True, capture_output=True)
                if child.returncode:
                    results["failures"].append({"case": case, "returncode": child.returncode,
                                                "stderr": child.stderr.replace(str(SCOPE) + "/", "")})
                else:
                    results["cases"].append(json.loads(child.stdout))
                args.output.write_text(json.dumps(results, indent=2) + "\n")


if __name__ == "__main__":
    main()
