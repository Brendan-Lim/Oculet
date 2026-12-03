import json
import os
import subprocess
import sys

from fastapi.testclient import TestClient
import pytest
import relate

from watchforge.api import create_app
from watchforge.fixtures import bind, load_corpus, replay
from watchforge.queries import FANOUT
from watchforge.service import WatchForge

from .support import ENGINEERING, FOUNDER, entity, envelope, relation

pytestmark = pytest.mark.integration

TOKEN = "isolated-fixture-read-" + "a" * 20


def test_launch_fixture_grouped_paths_current_edges_and_revisions(service):
    scenario = load_corpus()["scenarios"][0]["expected"]
    replay(service, "A")
    blast = service.impact(scenario["root"])
    affected = {item.entity.id: item for item in blast.affected}
    assert sorted(affected) == scenario["affected"]
    assert blast.root.current.source_revision == scenario["revision"]
    assert sorted(row.source_revision for row in service.history(scenario["root"]).revisions) == scenario["history_revisions"]
    for target, expected in scenario["timeline"].items():
        assert affected[target].timeline == expected
    paths = affected["training"].paths
    assert {tuple(item.entity_ids) for item in paths} == {tuple(item) for item in scenario["training_paths"]}
    for path in paths:
        assert len(set(path.entity_ids)) == len(path.entity_ids)
        assert len(path.relationship_ids) == len(path.entity_ids) - 1
        assert blast.root.current.evidence_ids[0] in path.evidence_ids
        assert all(service.evidence(evidence_id) for evidence_id in path.evidence_ids)
    one_hop = service.impact(scenario["root"], depth=1)
    assert one_hop.completeness == "bounded"
    assert {a.entity.id for a in one_hop.affected} == {"announce", "launch-plan"}
    small = service.impact(scenario["root"], limit=1)
    assert small.completeness == "bounded" and len(small.affected) == 1


def test_impact_enforces_fanout_and_excludes_cycle(service):
    service.ingest(envelope("root", entity()), ENGINEERING)
    for index in range(FANOUT + 3):
        dependent = f"branch-{index:02}"
        assert service.ingest(envelope(dependent, entity(dependent, "Task")), ENGINEERING).status == "accepted"
        edge = relation(dependent, "launch")
        assert service.ingest(envelope(f"edge-{dependent}", edge), ENGINEERING).status == "accepted"
    assert service.ingest(envelope("cycle", relation("launch", "branch-00")), ENGINEERING).status == "accepted"
    blast = service.impact("launch")
    assert blast.completeness == "bounded" and len(blast.affected) == FANOUT
    assert all(item.entity.id != "launch" for item in blast.affected)


def test_integrated_independent_ingestion_and_read_contract_survives_restart(data):
    corpus = load_corpus()
    launch = corpus["scenarios"][0]
    replay_steps = [step for step in launch["events"] if step["event"]["event_id"] != "export-release-delay"]
    # Caller A is a synthetic trusted adapter. Caller B has only a local read token.
    authority = {name: bind(spec) for name, spec in corpus["callers"].items()}
    headers = {"Authorization": "Bearer " + TOKEN}
    root = "/v1/entities/export-release"
    context = "/v1/context/export-release"
    app = create_app(data, TOKEN)
    with TestClient(app, base_url="http://localhost", headers=headers) as reader:
        service = app.state.service
        for step in replay_steps:
            assert service.ingest(step["event"], authority[step["caller"]]).status == "accepted"
        before = reader.get(context)
        assert before.json()["entity"]["current"]["source_revision"] == 2
        change = next(step for step in launch["events"] if step["event"]["event_id"] == "export-release-delay")
        accepted = service.ingest(change["event"], authority["engineering"])
        assert accepted.status == "accepted"
        result = reader.get(context)
        assert result.status_code == 200
        saved = result.json()
        assert saved["entity"]["current"]["source_revision"] == 3
        assert reader.get(f"/v1/receipts/{accepted.event_key}").json() == accepted.model_dump()
        transitions = {item["entity"]["id"]: item["timeline"] for item in reader.get(root + "/impact").json()["affected"]}
        assert transitions["training"] == "conflict"
    with TestClient(create_app(data, TOKEN), base_url="http://localhost", headers=headers) as reader:
        assert reader.get(context).json() == saved
        assert reader.get(root + "/history").status_code == 200
        assert reader.get("/v1/graph", params={"limit": 2}).json()["truncated"]
        assert reader.get("/v1/activity", params={"limit": 1}).json()["truncated"]
        ref = saved["entity"]["current"]["evidence_ids"][0]
        assert reader.get(f"/v1/evidence/{ref}").json()["verification"] == "observed_fact"


def test_api_is_read_only_bounded_and_has_safe_errors(data):
    with pytest.raises(ValueError, match="local read token"):
        create_app(data, "short")
    with TestClient(create_app(data, TOKEN), base_url="http://localhost") as client:
        assert client.get("/v1/health").json() == {"status": "ready"}
        assert client.get("/v1/revision").status_code == 401
        assert client.get("/v1/health", headers={"Host": "untrusted.invalid"}).status_code == 400
        headers = {"Authorization": "Bearer " + TOKEN}
        assert client.post("/v1/graph", headers=headers, json={"query": "CREATE (:Unexpected)"}).status_code == 405
        assert client.get("/v1/cypher", headers=headers).status_code == 404
        assert client.get("/v1/entities/missing", headers=headers).status_code == 404
        invalid = client.get("/v1/graph", params={"limit": "sensitive-value"}, headers=headers)
        assert invalid.status_code == 422 and invalid.json() == {"detail": "invalid_request"}
        assert client.get("/v1/entities/missing/impact?depth=5", headers=headers).status_code == 422
        paths = client.get("/openapi.json").json()["paths"]
        assert all(set(operations) == {"get"} for operations in paths.values())
        assert paths["/v1/graph"]["get"]["security"] == [{"HTTPBearer": []}]


def test_path_restrictions_and_permissions(tmp_path):
    root = tmp_path / "data"
    with WatchForge(root):
        if os.name == "posix":
            assert not root.stat().st_mode & 0o077
            assert not (root / "graph").stat().st_mode & 0o077
    symlink = tmp_path / "redirect"
    symlink.symlink_to(root)
    with pytest.raises(ValueError, match="Symlinks"):
        WatchForge(symlink)
    with pytest.raises(ValueError, match="parent traversal"):
        WatchForge(root / ".." / "other")
    with pytest.raises(ValueError, match="directories only"):
        item = tmp_path / "file"
        item.write_text("existing")
        WatchForge(item)


def test_portable_synthetic_graph_reopens_in_new_process(tmp_path):
    cli = os.environ.get("WF_RELATE_CLI")
    if not cli:
        pytest.skip("Set WF_RELATE_CLI to test judge-inspectable export")
    artefact = tmp_path / "proof.rl"
    proc = subprocess.run([sys.executable, "-m", "watchforge", "export-synthetic", "--output", str(artefact)],
                          capture_output=True, text=True, timeout=30)
    assert proc.returncode == 0, proc.stderr
    run = subprocess.run([cli, "--database", str(artefact), "--read-only", "--mode", "envelope",
                          "MATCH (:Entity {id:'entity:export-release'})<-[:DEPENDS_ON]-(n:Entity) RETURN n.entity_id AS id ORDER BY id"],
                         capture_output=True, text=True, timeout=15)
    assert run.returncode == 0, run.stderr
    # The low-level query sees inferred inputs. The service's direct-relation contract excludes them.
    assert json.loads(run.stdout)["rows"] == [{"id": item} for item in ["announce", "inferred-training", "launch-plan"]]
    with relate.connect(str(artefact), read_only=True) as connection:
        assert connection.execute("MATCH (e:Event) RETURN count(e) AS n").single()["n"] == 44


def test_ambiguous_prospect_and_budget_synthetic_corpus(service):
    corpus = load_corpus()
    replay(service)
    budget, prospect = [item["expected"] for item in corpus["scenarios"][1:]]
    resource = service.entity(budget["resource"])
    assert (resource.capacity, resource.available, resource.unit) == (budget["capacity"], budget["available"], budget["unit"])
    lead = service.entity(prospect["lead"])
    assert lead.current.fields["status"] == prospect["status"]
    assert len(service.history(lead.id).revisions) == prospect["claim_history"]
    impact = service.impact(prospect["root"])
    assert {item.entity.id: item.timeline for item in impact.affected} == prospect["timeline"]
    assert service.reconciliation(bind(corpus["callers"]["inbox"]))["cursor"] == prospect["inbox_cursor"]
