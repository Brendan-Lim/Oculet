"""Verify the published aggregate contract using the public evidence alone."""
import json
from collections import defaultdict
from pathlib import Path

root = Path(__file__).resolve().parent
claims = json.loads((root / "claims.v1.json").read_text())
assert claims["schema_version"] == 1
cases = defaultdict(dict)
for row in claims["matched_database_comparison"]["cases"]:
    assert row["verified_paths"] is True
    cases[(row["records_seeded"], row["density"])][row["engine"].lower()] = row
assert len(cases) == 8
for entries in cases.values():
    rows = list(entries.values())
    assert len(rows) == 3
    assert len({(r["nodes_final"], r["relationships_final"]) for r in rows}) == 1
    assert entries["relate"]["closed_bytes"] == min(r["closed_bytes"] for r in rows)
largest = cases[(1350, "dense")]
relate = largest["relate"]["closed_bytes"]
assert relate == 156748
for name, expected in (("sqlite", 81.0), ("ladybug", 94.3)):
    assert round(100 * (1 - relate / largest[name]["closed_bytes"]), 1) == expected
assert all(row["status"] == "PASS" and row["variants"] == 11 for row in claims["frozen_parity"])
print("Checked 24 matched database cases, footprint arithmetic and 3 recorded parity summaries")
