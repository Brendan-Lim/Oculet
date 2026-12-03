from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
import subprocess
import sys

import pytest

from watchforge.service import WatchForge
from watchforge.store import StoreUnavailable

from .support import FOUNDER, caller, capacity, entity, envelope, release, reserve

pytestmark = pytest.mark.integration


@pytest.mark.parametrize("submitted,quantity,expected", [(2, 60, 1), (10, 13, 7), (50, 3, 33)])
def test_concurrent_reservations_preserve_capacity(service, data, submitted, quantity, expected):
    assert service.ingest(envelope("define", capacity(), FOUNDER), FOUNDER).status == "accepted"
    barrier = Barrier(submitted)

    def submit(index):
        authority = caller(actor=f"requester-{index}", scope=f"agent-{index}", verification="agent_claim",
                           resources=("budget",))
        raw = envelope(f"reserve-{index}", reserve(f"r-{index}", quantity), authority)
        barrier.wait(timeout=10)
        return service.ingest(raw, authority)

    with ThreadPoolExecutor(max_workers=submitted) as pool:
        receipts = list(pool.map(submit, range(submitted)))
    assert sum(receipt.status == "accepted" for receipt in receipts) == expected
    assert sum(receipt.reason == "insufficient_capacity" for receipt in receipts) == submitted - expected
    remaining = 100 - expected * quantity
    assert service.entity("budget").available == remaining
    balances = service.history("budget", limit=100).balances
    assert len(balances) == expected + 1 and balances[0].available == remaining
    service.close()
    with WatchForge(data) as reopened:
        assert reopened.entity("budget").available == remaining
        assert reopened.history("budget", limit=100).balances == balances


@pytest.mark.parametrize("first_delivery", ["once", "retry-id", None], ids=["original-first", "retry-first", "concurrent"])
def test_repeated_requests_release_and_separate_resources(service, first_delivery):
    actor = caller(actor="marketing", verification="agent_claim", resources=("budget", "support"))
    outsiders = caller(actor="other", scope="sales", verification="agent_claim", resources=("budget",))
    for resource, size in [("budget", 100), ("support", 12)]:
        assert service.ingest(envelope(f"def-{resource}", capacity(resource, size), FOUNDER), FOUNDER).status == "accepted"
    once = envelope("once", reserve("original"), actor)
    retry_id = envelope("retry-id", reserve("original"), actor)
    other_resource = envelope("support", reserve("support", 10, "support"), actor)
    deliveries = [once, once, retry_id, other_resource]
    if first_delivery is None:
        barrier = Barrier(4)

        def submit(raw):
            barrier.wait(timeout=10)
            return service.ingest(raw, actor)

        with ThreadPoolExecutor(max_workers=4) as pool:
            statuses = list(pool.map(submit, deliveries))
    else:
        if first_delivery == "retry-id":
            deliveries = [retry_id, once, once, other_resource]
        statuses = [service.ingest(raw, actor) for raw in deliveries]
    originals = [receipt for receipt in statuses if receipt.status == "accepted"]
    assert len(originals) == len({receipt.event_key for receipt in originals}) == 3
    assert [receipt.reason for receipt in originals].count("reservation_already_recorded") == 1
    replay, = [receipt for receipt in statuses if receipt.status == "duplicate"]
    replayed, = [receipt for receipt in originals if receipt.event_key == replay.event_key]
    assert replay == replayed.model_copy(update={"status": "duplicate", "original_status": "accepted"})
    assert [b.available for b in service.history("budget").balances] == [40, 100]
    assert [b.available for b in service.history("support").balances] == [2, 12]
    assert (service.entity("budget").available, service.entity("support").available) == (40, 2)
    conflicting = envelope("different-amount", reserve("original", 61), actor)
    assert service.ingest(conflicting, actor).reason == "reservation_identity_conflict"
    assert service.ingest(envelope("wrong-release", release("original"), outsiders),
                          outsiders).reason == "reservation_scope_mismatch"
    for identity, reason in [("release", None), ("repeat-release", "reservation_already_released")]:
        receipt = service.ingest(envelope(identity, release("original"), actor), actor)
        assert (receipt.status, receipt.reason) == ("accepted", reason)
    assert service.entity("budget").available == 100
    assert [b.available for b in service.history("budget").balances] == [100, 40, 100]
    completed = service.ingest(envelope("replay-released-request", reserve("original"), actor), actor)
    assert completed.reason == "reservation_already_recorded"
    assert service.entity("budget").available == 100
    fresh = service.ingest(envelope("new-request", reserve("new"), actor), actor)
    assert (fresh.status, fresh.reason) == ("accepted", None)
    assert [b.available for b in service.history("budget").balances] == [40, 100, 40, 100]
    assert service.entity("support").available == 2


def test_supported_paths_cannot_define_or_revise_resources_without_authority(service):
    attacker = caller(verification="agent_claim", resources=("budget",))
    assert service.ingest(envelope("define", capacity(), attacker), attacker).reason == "founder_required"
    assert service.ingest(envelope("bypass", entity("budget", "Resource"), FOUNDER),
                          FOUNDER).reason == "resource_requires_controlled_operation"
    assert service.ingest(envelope("define", capacity(), FOUNDER), FOUNDER).status == "accepted"
    assert service.ingest(envelope("redefine", capacity(quantity=999), FOUNDER), FOUNDER).reason == "resource_already_defined"
    unrelated = caller(scope="elsewhere", resources=("support",))
    assert service.ingest(envelope("forged-reserve", reserve("r"), unrelated),
                          unrelated).reason == "resource_scope_mismatch"
    assert service.entity("budget").capacity == service.entity("budget").available == 100


def test_competing_writer_refused_in_independent_process(service, data):
    with pytest.raises(StoreUnavailable, match="writer lease"):
        WatchForge(data)
    proc = subprocess.run([sys.executable, "-m", "watchforge", "init", "--data-dir", str(data)],
                          capture_output=True, text=True, timeout=15)
    assert proc.returncode == 1 and "StoreUnavailable" in proc.stderr
    assert service.graph_version().schema_version == 1
