"""Prepare a disposable synthetic workspace with the local API.

The sample stops before the founder decision. It uses fictional data and
in-process provider transports. The running sample has no external connectors.
Credentials are generated locally in owner-readable files for the loopback API.
"""

import argparse
from datetime import UTC, datetime, timedelta
import json
import os
from pathlib import Path
import secrets
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

import httpx2  # noqa: E402

from sample_support import provision, put, reservation_agent  # noqa: E402

from tests.support import caller, capacity, entity, relation, reserve  # noqa: E402
from watchforge.integrations.business import Gmail, GmailConfig, GitHub, GitHubConfig  # noqa: E402
from watchforge.integrations.identity import Registry, secret_hash  # noqa: E402
from watchforge.resolution_contracts import ProposalInput, ProposalRef, SimulationInput  # noqa: E402
from watchforge.resolution_providers import ProviderBindings, operation_key  # noqa: E402
from watchforge.resolutions import Resolutions  # noqa: E402
from watchforge.service import WatchForge  # noqa: E402

BEFORE = "2026-12-09T09:00:00Z"
DUE = "2026-12-11T09:00:00Z"
AFTER = "2026-12-14T09:00:00Z"

OWNER, REPO_NAME = "oculet-fixture", "sample-workspace"
FULL_REPO = f"{OWNER}/{REPO_NAME}"
REPO_ID = 4000
REPO = f"/repos/{FULL_REPO}"
MAILBOX = "sample@example.invalid"
TARGETS = ["release", "contract", "budget", "lead-1", "partner"]


def write_secret(path, value):
    path.touch(mode=0o600)
    path.write_text(value + "\n")


def founder_registry(path, token, **patch):
    who = {"id": "decision-founder", "runtime": "local-cli", "session": "synthetic-session", "role": "operator",
           "namespace": "runtime-decision-synthetic", "scope": "synthetic-operator",
           "token_sha256": secret_hash(token), "expires_at": (datetime.now(UTC) + timedelta(days=2)).isoformat(),
           "writable": TARGETS, "readable": TARGETS, **patch}
    path.touch(mode=0o600)
    path.write_text(json.dumps({"principals": [who]}))
    return Registry(path)


POLICY_TITLES = {"internal_update": "Internal updates", "external_write": "External test-account writes",
                 "reserve_budget": "Budget reservations"}


def policy(service, target, operation="internal_update", *, roles=None):
    name = f"policy:{operation}:{target}"
    rule = {"roles": roles or ["operator"], "targets": [target], "operation": operation, "effect": "allow"}
    title = f"{POLICY_TITLES.get(operation, operation)} · {target}"
    put(service, f"{name}:1", entity(name, "Policy", title, business={"policy": rule}), revision=1)


def finding(service, detector):
    return next(f["id"] for f in service.conflicts(limit=100)["findings"] if f["detector"] == detector)


def github(flags):
    def handler(request):
        if request.url.path == REPO:
            return httpx2.Response(200, json={"id": REPO_ID, "full_name": FULL_REPO})
        if request.method == "PATCH":
            flags["state"].update(json.loads(request.content), updated_at="2026-11-05T09:20:10Z")
        return httpx2.Response(200, json=flags["state"])
    cfg = GitHubConfig(owner=OWNER, repo=REPO_NAME, repo_id=REPO_ID, scope_id="synthetic-repo", enabled=True,
                       writes_enabled=True, test_milestones={1}, milestone_entities={1: "release"})
    return GitHub(cfg, "synthetic-not-a-token", transport=httpx2.MockTransport(handler))


def gmail():
    def handler(request):
        if request.url.path.endswith("/profile"):
            return httpx2.Response(200, json={"emailAddress": MAILBOX, "historyId": "20"})
        return httpx2.Response(200, json={"id": "synthetic-draft"})
    cfg = GmailConfig(mailbox=MAILBOX, scope_id="synthetic-mail", enabled=True, writes_enabled=True,
                      allowed_recipients={MAILBOX})
    return Gmail(cfg, "synthetic-not-a-token", transport=httpx2.MockTransport(handler))


class Founder:
    def __init__(self, engine, token):
        self.engine, self.header = engine, "Bearer " + token

    def bind(self, provider, operations):
        plan = ProposalInput(conflicts=["c" * 64], title="bind", expected_benefit="bind", operations=operations,
                             expires_at=self.engine.clock() + timedelta(hours=1))
        self.engine.providers = ProviderBindings([provider], [operation_key(op) for op in plan.operations])

    def propose(self, conflict, *operations, title):
        return self.engine.propose(self.header, ProposalInput(
            conflicts=[conflict], title=title, expected_benefit="Keep the recorded business plan consistent",
            operations=operations, expires_at=self.engine.clock() + timedelta(hours=8)))

    def simulate(self, *proposals):
        return self.engine.simulate(self.header, SimulationInput(
            proposals=[ProposalRef(id=p["id"], version=p["version"]) for p in proposals]))


def scenario_a(service, founder):
    flags = {"state": {"title": "WatchForge test before", "id": 70, "number": 1, "state": "open",
                       "updated_at": "2026-11-05T09:19:00Z", "due_on": BEFORE}}
    provider = github(flags)
    service.ingest(provider._event("milestone", flags["state"]), provider.authority)
    put(service, "training", entity("contract", "Commitment", "Account enablement", due_at=DUE))
    put(service, "campaign", entity("campaign", "Task", "Launch campaign readiness"))
    put(service, "marketing", entity("marketing", "BusinessFunction", "Marketing"))
    put(service, "training-release", relation("contract", "release", kind="REQUIRES"))
    put(service, "campaign-release", relation("campaign", "release", kind="REQUIRES"))
    put(service, "department-campaign", relation("marketing", "campaign", kind="RESPONSIBLE_FOR"))
    flags["state"].update(updated_at="2026-11-05T09:20:00Z", due_on=AFTER)
    service.ingest(provider._event("milestone", flags["state"]), provider.authority)
    for target in ("release", "contract"):
        policy(service, target)
    policy(service, "release", "external_write")
    external = {"kind": "github_milestone_title", "target": "release", "repository": FULL_REPO,
                "repository_id": REPO_ID, "milestone": 1, "provider_milestone_id": 70,
                "expected_title": "WatchForge test before", "expected_updated_at": "2026-11-05T09:20:00Z",
                "title": "WatchForge test after"}
    founder.bind(provider, [external])
    conflict = finding(service, "CF-01")
    founder.propose(conflict, {"kind": "revise_milestone", "target": "release", "date": BEFORE},
                    title="Move the internal release earlier")
    founder.propose(conflict, {"kind": "revise_commitment", "target": "contract", "date": AFTER}, external,
                    title="Move enablement and retitle the synthetic milestone")
    founder.propose(conflict, {"kind": "withdraw_commitment", "target": "contract"},
                    title="Withdraw the internal enablement commitment")


def scenario_b(service, founder):
    put(service, "budget-limit", capacity())
    policy(service, "budget", "reserve_budget", roles=["agent", "operator"])
    actors = [caller(f"budget-agent-{n}", f"runtime-budget-{n}", verification="agent_claim", resources=("budget",))
              for n in (1, 2)]
    principals = [reservation_agent(founder.engine.founders.path.parent / f"budget-{i}.json", identity=a.actor_id,
                                 token="synthetic-agent-" + secrets.token_hex(16), role="agent", agent_id=a.actor_id,
                                 resource_ids=["budget"], event_kinds=["resource.reserve"], namespace=a.namespace,
                                 scope=a.scope).principals()[0] for i, a in enumerate(actors)]
    from watchforge.integrations.events import envelope, item
    for i, p in enumerate(principals):
        raw = envelope(p.authority(), f"budget-proposal-{i}", reserve(f"hold-{i}", 60), "2026-11-05T09:20:00Z",
                       evidence=[item("allocation-fixture", "Synthetic allocation proposal")])
        service.ingest(raw, p.authority(), reservation_principal=p)
    conflict = finding(service, "CF-02")
    for n in (40, 25, 10):
        founder.propose(conflict, {"kind": "reserve_capacity", "target": "budget", "quantity": n,
                                   "unit": "test_credits"}, title=f"Reserve {n} synthetic units")


def scenario_c(service, founder):
    observed = put(service, "synthetic-inbox-reply", {"kind": "activity.record",
                   "summary": "Synthetic prospect expressed interest in export training."})
    put(service, "lead", entity("lead-1", "Lead", "Synthetic prospect", status="potential"),
        causation_id=observed.event_key)
    put(service, "capability", entity("release", "Decision", "Export support", status="withdrawn"))
    put(service, "commitment", entity("contract", "Commitment", "Proposed export promise", status="proposed"))
    put(service, "feature-edge", relation("contract", "release", kind="REQUIRES"))
    put(service, "lead-edge", relation("contract", "lead-1", kind="AFFECTS"))
    policy(service, "lead-1", "external_write")
    policy(service, "contract")
    op = {"kind": "gmail_draft", "target": "lead-1", "mailbox": MAILBOX, "recipient": MAILBOX,
          "subject": "Synthetic draft review", "body": "This is an unsent synthetic test."}
    founder.bind(gmail(), [op])
    conflict = finding(service, "CF-05")
    founder.propose(conflict, {"kind": "withdraw_commitment", "target": "contract"}, op,
                    title="Withdraw proposed promise and prepare an unsent reply")
    founder.propose(conflict, op, title="Draft a clarification and leave the proposal under review")
    founder.propose(conflict, {"kind": "withdraw_commitment", "target": "contract"},
                    title="Withdraw the proposed promise and take a separate communication decision")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--scenario", choices="ABC", default="A")
    parser.add_argument("--dir", type=Path, required=True)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--prepare-only", action="store_true")
    args = parser.parse_args()
    root = args.dir
    if root.exists():
        raise SystemExit(f"refusing to reuse an existing directory: {root.name}")
    root.mkdir(mode=0o700, parents=True)
    founder_token, read_token = secrets.token_urlsafe(36), secrets.token_urlsafe(36)
    write_secret(root / "founder.token", founder_token)
    write_secret(root / "read.token", read_token)
    config = founder_registry(root / "founder.json", founder_token)
    provision(root / "runtime")
    with WatchForge(root / "store") as service:
        founder = Founder(Resolutions(service, config), founder_token)
        {"A": scenario_a, "B": scenario_b, "C": scenario_c}[args.scenario](service, founder)
    print(f"prepared synthetic scenario {args.scenario}", flush=True)
    if args.prepare_only:
        return
    os.environ["WATCHFORGE_READ_TOKEN"] = read_token
    sys.argv = ["watchforge", "serve", "--data-dir", str(root / "store"), "--port", str(args.port),
                "--registry", str(root / "runtime" / "registry.json"), "--founder-registry", str(root / "founder.json")]
    from watchforge.__main__ import main as serve
    serve()


if __name__ == "__main__":
    main()
