"""Replay the local synthetic corpus through the ordinary domain writer."""

from pathlib import Path
import json

from .models import Authority

CORPUS = Path(__file__).resolve().parents[1] / "fixtures/scenarios.json"


def load_corpus():
    return json.loads(CORPUS.read_text())


def bind(spec):
    return Authority(
        actor_id=spec["actor_id"], namespace=spec["namespace"], scope=spec["scope"],
        verification=spec["verification"], events=frozenset(spec["events"]),
        agent_id=spec.get("agent_id"), resource_ids=frozenset(spec.get("resource_ids", [])),
    )


def replay(service, selected=None):
    corpus = load_corpus()
    authorities = {key: bind(spec) for key, spec in corpus["callers"].items()}
    receipts = []
    for scenario in corpus["scenarios"]:
        if selected and scenario["id"] != selected:
            continue
        for step in scenario["events"]:
            receipt = service.ingest(step["event"], authorities[step["caller"]])
            actual = receipt.original_status if receipt.status == "duplicate" else receipt.status
            if actual != step["expected"]:
                raise RuntimeError(f"Synthetic event {step['event']['event_id']} produced {actual}")
            receipts.append(receipt)
    return receipts
