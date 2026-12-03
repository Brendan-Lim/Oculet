"""Synthetic event writers and principal setup for the sample launcher."""

from datetime import UTC, datetime, timedelta
import json
import os
import secrets

from tests.support import FOUNDER, envelope
from watchforge.integrations.identity import Registry, secret_hash

TARGETS = ["release", "contract", "budget", "lead-1", "partner"]


def add(service, key, data, source=FOUNDER, revision=1, record=None, **patch):
    data = envelope(key, data, source, revision=revision,
                    record=record or data.get("entity_id", key))
    data.update(patch)
    return service.ingest(data, source)

def put(service, key, data, source=FOUNDER, **kwargs):
    receipt = add(service, key, data, source, **kwargs)
    assert receipt.status == "accepted", receipt
    return receipt


def exclusive(path, data):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as file:
        file.write(data)

def provision(directory):
    directory.mkdir(mode=0o700, parents=True, exist_ok=False)
    rows = []
    for name, runtime, role, read, write in [
        ("claude", "claude-code", "agent", ["release", "contract", "sales-review"], ["release"]),
        ("codex", "codex", "agent", ["release", "contract", "sales-review"], ["contract", "sales-review"]),
        ("claude-observer", "claude-code", "observer", [], []),
        ("codex-observer", "codex", "observer", [], []),
        ("operator", "local-cli", "operator", [], []),
    ]:
        token = secrets.token_urlsafe(36)
        exclusive(directory / f"{name}.token", token + "\n")
        rows.append({"id": name, "role": role, "runtime": runtime,
                     "session": "isolated-" + name, "agent_id": name if role != "operator" else None,
                     "namespace": "runtime-watchforge", "scope": name,
                     "event_kinds": ["entity.revise", "activity.record"] if role == "agent"
                     else (["activity.record"] if role == "observer" else []),
                     "readable": read, "writable": write, "token_sha256": secret_hash(token),
                     "expires_at": (datetime.now(UTC) + timedelta(hours=8)).isoformat()})
    exclusive(directory / "registry.json", json.dumps({"principals": rows}, indent=2) + "\n")
    exclusive(directory / "read.token", secrets.token_urlsafe(36) + "\n")


def reservation_agent(path, *, token, role, identity, **patch):
    who = {"id": identity, "runtime": "local-cli", "session": "fixture-session", "role": role,
           "namespace": "runtime-decision-fixture", "scope": "fixture-operator",
           "token_sha256": secret_hash(token), "expires_at": (datetime.now(UTC) + timedelta(days=365)).isoformat(),
           "writable": TARGETS, "readable": TARGETS, **patch}
    path.touch(mode=0o600)
    path.write_text(json.dumps({"principals": [who]}))
    return Registry(path)
