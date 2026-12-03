"""Run one credential-free simulation in a time-bounded child process."""

from dataclasses import asdict
from datetime import datetime
import json
from pathlib import Path
import subprocess
import sys

from .decision_snapshot import BYTE_LIMIT, Snapshot, SnapshotLimit, branch
from .resolution_contracts import ProposalInput
from .resolution_rules import compare_branch
from .security import canonical

MEMORY_LIMIT = 640 * 1024 * 1024
INPUT_LIMIT = BYTE_LIMIT + 128 * 1024


def _actor(principal):
    return {key: getattr(principal, key) for key in ("id", "role", "scope")}


def run_worker(snapshot, founder, candidates, when, timeout):
    work = {"snapshot": asdict(snapshot), "founder": _actor(founder), "when": when.isoformat(),
            "candidates": [{"proposal": {key: proposal[key] for key in (
                                "id", "version", "subjects", "operation_digest")} |
                            {"input": proposal["input"].model_dump(mode="json")}, "origin": _actor(origin)}
                           for proposal, origin in candidates]}
    encoded = canonical(work).encode("utf-8")
    if len(encoded) > INPUT_LIMIT:
        raise SnapshotLimit("simulation_input_limit")
    if timeout <= 0:
        raise SnapshotLimit("simulation_time_limit")
    try:
        result = subprocess.run([sys.executable, "-B", "-m", __name__],
                                input=encoded, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                cwd=Path(__file__).resolve().parents[1], env={"PYTHONNOUSERSITE": "1"},
                                timeout=timeout, check=False)
    except subprocess.TimeoutExpired:
        raise SnapshotLimit("simulation_time_limit") from None
    except OSError:
        raise SnapshotLimit("simulation_worker_unavailable") from None
    if result.returncode or len(result.stdout) > BYTE_LIMIT:
        raise SnapshotLimit("simulation_worker_failed")
    try:
        return json.loads(result.stdout)
    except ValueError:
        raise SnapshotLimit("simulation_worker_invalid_result") from None


def _configure_memory():
    try:
        import resource
    except ImportError:
        return "bounded_input"
    try:
        resource.setrlimit(resource.RLIMIT_AS, (MEMORY_LIMIT, MEMORY_LIMIT))
        return "address_space"
    except (ValueError, OSError):
        # Darwin may refuse RLIMIT_AS. Input, output, branch and query bounds still apply.
        return "bounded_input"


def _rss():
    try:
        import resource
        value = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        return value if sys.platform == "darwin" else value * 1024
    except ImportError:
        return None


def main():
    from types import SimpleNamespace

    bound = _configure_memory()
    raw = sys.stdin.buffer.read(INPUT_LIMIT + 1)
    if len(raw) > INPUT_LIMIT:
        raise SnapshotLimit("simulation_input_limit")
    data = json.loads(raw)
    if not 1 <= len(data["candidates"]) <= 3:
        raise SnapshotLimit("simulation_branch_limit")
    snapshot = Snapshot(**data["snapshot"])
    founder = SimpleNamespace(**data["founder"])
    when = datetime.fromisoformat(data["when"])
    results = []
    for item in data["candidates"]:
        proposal = item["proposal"]
        proposal["input"] = ProposalInput.model_validate(proposal["input"])
        with branch(snapshot) as database:
            results.append(compare_branch(database, proposal, founder, SimpleNamespace(**item["origin"]), snapshot, when))
    encoded = canonical({"branches": results, "worker_peak_rss_bytes": _rss(), "memory_limit_mode": bound}).encode()
    if len(encoded) > BYTE_LIMIT:
        raise SnapshotLimit("simulation_result_limit")
    sys.stdout.buffer.write(encoded)


if __name__ == "__main__":
    main()
