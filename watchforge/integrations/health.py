"""Safe status and coverage data with an explicit stateless transport lease."""

from datetime import UTC, datetime, timedelta
from threading import Lock

COVERAGE = {
    "claude-code": ["session.start", "session.stop", "tool.start", "tool.result", "tool.error", "message"],
    "codex": ["session.start", "session.stop", "tool.start", "tool.result", "tool.error", "message"],
    "generic-mcp": ["explicit-reporting"],
}


class Health:
    def __init__(self):
        self._lock = Lock()
        self._seen = {}
        self._last_event = {}

    def mark(self, principal, event_key=None):
        with self._lock:
            self._seen[principal.id] = datetime.now(UTC)
            if event_key:
                self._last_event[principal.id] = event_key

    def entry(self, principal):
        with self._lock:
            time = self._seen.get(principal.id)
            key = self._last_event.get(principal.id)
        now = datetime.now(UTC)
        if principal.revoked or principal.expires_at <= now:
            state = "disconnected"
        elif time is None:
            state = "configured_unverified"
        elif now - time > timedelta(minutes=5):
            state = "stale"
        else:
            state = "authenticated"
        return {"principal_id": principal.id, "runtime": principal.runtime, "session": principal.session,
                "agent_id": principal.agent_id, "state": state, "permission": principal.role,
                "last_authenticated_at": time.isoformat() if time else None, "last_event_key": key,
                "activity_coverage": COVERAGE.get(principal.runtime, ["explicit-reporting"])}
