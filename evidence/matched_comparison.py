"""Run the matched three-engine database comparison."""

import argparse
import hashlib
from importlib.metadata import version
import json
from pathlib import Path
import platform
import subprocess
import sys

import matched_database as v1


POLICY = v1.PROTOCOL
BASELINE = POLICY.with_name("claims.v1.json")
PIN = "0.23.0"
DENSITIES = ("sparse", "dense")
ENGINES = ("relate", "sqlite", "ladybug")
TYPES = "|".join(v1.KINDS)
PATH_QUERY = f"""MATCH (root:Record {{id:$root}})<-[a:{TYPES}]-(one:Record)
WHERE one.id <> root.id
RETURN [root.id, one.id] AS ids, [a.id] AS edge_ids
UNION ALL
MATCH (root:Record {{id:$root}})<-[a:{TYPES}]-(one:Record)<-[b:{TYPES}]-(two:Record)
WHERE one.id <> root.id AND two.id <> root.id AND two.id <> one.id
RETURN [root.id, one.id, two.id] AS ids, [a.id, b.id] AS edge_ids
UNION ALL
MATCH (root:Record {{id:$root}})<-[a:{TYPES}]-(one:Record)<-[b:{TYPES}]-(two:Record)<-[c:{TYPES}]-(three:Record)
WHERE one.id <> root.id AND two.id <> root.id AND two.id <> one.id
  AND three.id <> root.id AND three.id <> one.id AND three.id <> two.id
RETURN [root.id, one.id, two.id, three.id] AS ids, [a.id, b.id, c.id] AS edge_ids"""


class Ladybug:
    version = PIN

    def __init__(self, path=None):
        import ladybug

        if version("ladybug") != self.version:
            raise RuntimeError("Ladybug version does not match the frozen protocol")
        self.db = ladybug.Database(str(path) if path else None, max_num_threads=1)
        try:
            self.conn = ladybug.Connection(self.db, num_threads=1)
        except BaseException:
            self.db.close()
            raise

    def rows(self, statement, parameters=None):
        result = self.conn.execute(statement, parameters or {})
        try:
            return list(result)
        finally:
            result.close()

    def load(self, nodes, edges):
        self.rows("CREATE NODE TABLE Record(id STRING, date INT64, PRIMARY KEY(id))")
        self.rows("CREATE NODE TABLE BenchEvent(id INT64, PRIMARY KEY(id))")
        for kind in v1.KINDS:
            self.rows(f"CREATE REL TABLE {kind}(FROM Record TO Record, id STRING)")
        self.rows("CREATE REL TABLE RECORDED_FOR(FROM BenchEvent TO Record)")
        self.rows("BEGIN TRANSACTION")
        self.rows("UNWIND $nodes AS row CREATE (:Record {id:row.id, date:row.date})",
                  {"nodes": [{"id": record, "date": date} for record, date in nodes]})
        for kind in v1.KINDS:
            params = {"edges": [{"src": a, "dst": b, "id": edge_id}
                                for a, b, relation, edge_id in edges if relation == kind]}
            self.rows(
                f"UNWIND $edges AS row MATCH (a:Record {{id:row.src}}), (b:Record {{id:row.dst}}) "
                f"CREATE (a)-[:{kind} {{id:row.id}}]->(b)",
                params,
            )
        self.rows("COMMIT")

    def paths(self):
        return sorted((tuple(ids), tuple(edges)) for ids, edges in self.rows(PATH_QUERY, {"root": v1.ROOT}))

    def commit(self, index, date):
        self.rows("BEGIN TRANSACTION")
        self.rows("MATCH (n:Record {id:$root}) SET n.date=$date "
                  "CREATE (:BenchEvent {id:$id})-[:RECORDED_FOR]->(n)",
                  {"root": v1.ROOT, "date": date, "id": index})
        self.rows("COMMIT")

    def state(self):
        date = self.rows("MATCH (n:Record {id:$root}) RETURN n.date", {"root": v1.ROOT})[0][0]
        count = self.rows("MATCH (e:BenchEvent)-[:RECORDED_FOR]->(:Record {id:$root}) RETURN count(e)",
                          {"root": v1.ROOT})[0][0]
        return date, count

    def close(self):
        try:
            self.conn.close()
        finally:
            self.db.close()


ENGINE_TYPES = {"relate": v1.Relate, "sqlite": v1.SQLite, "ladybug": Ladybug}


def sha_file(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def verify_frozen_fixtures():
    fixtures = json.loads(BASELINE.read_text())["matched_database_comparison"]["fixtures"]
    actual = []
    for size in v1.TIERS:
        for density in DENSITIES:
            nodes, links = v1.fixture(size, density)
            paths = v1.expected(links)
            actual.append({"business_entities": size, "density": density,
                           "workload_sha256": v1.sha((nodes, links)),
                           "paths_sha256": v1.sha(paths), "exact_path_count": len(paths)})
    if actual != fixtures:
        raise RuntimeError("Frozen synthetic fixture or oracle mismatch")
    return actual


def run_all(output, fixtures):
    if version("ladybug") != PIN:
        raise RuntimeError("Ladybug version does not match the frozen protocol")
    result = {"status": "in_progress", "protocol_sha256": sha_file(POLICY),
              "public_measurements_sha256": sha_file(BASELINE), "machine": platform.platform(),
              "cpu": platform.processor(), "python": platform.python_version(), "fixtures": fixtures,
              "versions": {name: engine.version for name, engine in ENGINE_TYPES.items()},
              "path_queries": dict(zip(ENGINES, (v1.RELATE_QUERY, v1.SQLITE_QUERY, PATH_QUERY), strict=True)),
              "cases": [], "failures": []}
    with output.open("x") as stream:
        for index, fixture in enumerate(fixtures):
            offset = index % len(ENGINES)
            for engine in (*ENGINES[offset:], *ENGINES[:offset]):
                case = [engine, str(fixture["business_entities"]), fixture["density"]]
                print("Running", *case, flush=True)
                child = subprocess.run([sys.executable, str(Path(__file__).resolve()), "--case", *case],
                                       capture_output=True, text=True, cwd=v1.SCOPE)
                if child.returncode:
                    result["failures"].append({"case": case, "returncode": child.returncode,
                                              "stderr": child.stderr.replace(str(v1.SCOPE) + "/", "")})
                else:
                    result["cases"].append(json.loads(child.stdout))
                stream.seek(0)
                stream.write(json.dumps(result, indent=2) + "\n")
                stream.truncate()
                stream.flush()
        result["status"] = "completed_with_failures" if result["failures"] else "completed"
        stream.seek(0)
        stream.write(json.dumps(result, indent=2) + "\n")
        stream.truncate()
    return bool(result["failures"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--verify-fixtures", action="store_true")
    mode.add_argument("--output", type=Path)
    mode.add_argument("--case", nargs=3, metavar=("ENGINE", "SIZE", "DENSITY"))
    args = parser.parse_args()
    if not __debug__:
        parser.error("Benchmark correctness requires Python assertions to be enabled")
    if args.case:
        engine, size, density = args.case
        if engine not in ENGINE_TYPES or not size.isdigit() or int(size) not in v1.TIERS or density not in DENSITIES:
            parser.error("Supply a frozen engine, tier and density")
        print(json.dumps(v1.measure(ENGINE_TYPES[engine], int(size), density)))
        return 0
    fixtures = verify_frozen_fixtures()
    if args.verify_fixtures:
        print(json.dumps(fixtures, indent=2))
        return 0
    return run_all(args.output, fixtures)


if __name__ == "__main__":
    sys.exit(main())
