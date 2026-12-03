"""Private bounded simulation results, independent of any live Relate write."""

import json
import os
from pathlib import Path
import re
import stat
from threading import Lock
from time import time_ns
from uuid import uuid4

from .decision_snapshot import BYTE_LIMIT
from .integrations.identity import Denied
from .security import canonical, digest

MAX_RESULTS = 16
MAX_EVICTIONS = 32
EVICTION_RETENTION_NS = 3_600_000_000_000
IDENTITY = re.compile("[a-f0-9]{64}")


class SimulationRecords:
    def __init__(self, root: Path):
        self.root = root / "simulation-results"
        self._lock = Lock()

    def _directory(self):
        try:
            self.root.mkdir(mode=0o700, exist_ok=True)
            record = self.root.lstat()
        except OSError:
            raise Denied("simulation_results_unavailable") from None
        if not stat.S_ISDIR(record.st_mode) or (os.name == "posix" and (
                record.st_uid != os.getuid() or record.st_mode & 0o077)):
            raise Denied("simulation_results_unavailable")

    def _paths(self, suffix=".json"):
        return sorted((item for item in self.root.iterdir() if item.suffix == suffix
                       and IDENTITY.fullmatch(item.stem)), key=lambda item: (item.lstat().st_mtime_ns, item.name))

    def _write(self, path, encoded):
        pending = self.root / (".pending-" + uuid4().hex)
        try:
            descriptor = os.open(pending, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(descriptor, "wb") as file:
                file.write(encoded)
                file.flush()
                os.fsync(file.fileno())
            pending.replace(path)
        finally:
            pending.unlink(missing_ok=True)

    def _read(self, path, limit):
        descriptor = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | os.O_NONBLOCK)
        with os.fdopen(descriptor, "rb") as file:
            info = os.fstat(file.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077 or (
                    os.name == "posix" and info.st_uid != os.getuid()):
                raise Denied("simulation_results_unavailable")
            data = file.read(limit + 1)
        if len(data) > limit:
            raise ValueError
        return data, info.st_mtime_ns

    def _record(self, path):
        raw, _ = self._read(path, BYTE_LIMIT)
        bundle = json.loads(raw)
        result = bundle["record"]
        if result["id"] != path.stem or digest(result) != bundle["sha256"]:
            raise ValueError
        return result

    def put(self, record):
        encoded = canonical({"record": record, "sha256": digest(record)}).encode("utf-8")
        if len(encoded) > BYTE_LIMIT:
            raise Denied("simulation_result_limit")
        if not IDENTITY.fullmatch(record["id"]):
            raise Denied("invalid_simulation_identity")
        with self._lock:
            self._directory()
            try:
                for entry in self.root.glob(".pending-*"):
                    if re.fullmatch(r"\.pending-[a-f0-9]{32}", entry.name):
                        entry.unlink()
                path = self.root / (record["id"] + ".json")
                files = [item for item in self._paths() if item != path]
                victims = [(prior, self._record(prior).get("_founder_binding"))
                           for prior in files[:max(0, len(files) + 1 - MAX_RESULTS)]]
                self._write(path, encoded)
                path.with_suffix(".evicted").unlink(missing_ok=True)
                for prior, binding in victims:
                    if binding and IDENTITY.fullmatch(binding):
                        self._write(prior.with_suffix(".evicted"), binding.encode("ascii"))
                    prior.unlink()
                marks = self._paths(".evicted")
                for index, mark in enumerate(marks):
                    if index < len(marks) - MAX_EVICTIONS or time_ns() - mark.lstat().st_mtime_ns >= EVICTION_RETENTION_NS:
                        mark.unlink()
            except (OSError, ValueError, KeyError, TypeError):
                raise Denied("simulation_results_unavailable") from None

    def get(self, identity, *, founder_binding=None):
        if not identity or not IDENTITY.fullmatch(identity):
            return None
        with self._lock:
            if not self.root.exists():
                return None
            self._directory()
            path = self.root / (identity + ".json")
            try:
                result = self._record(path)
            except FileNotFoundError:
                if founder_binding:
                    try:
                        marker, written = self._read(path.with_suffix(".evicted"), 64)
                    except (OSError, ValueError, Denied):
                        return None
                    if marker == founder_binding.encode("ascii") and 0 <= time_ns() - written < EVICTION_RETENTION_NS:
                        raise Denied("simulation_evicted")
                return None
            except (OSError, ValueError, KeyError, TypeError):
                raise Denied("simulation_results_unavailable") from None
            if founder_binding and result.get("_founder_binding") != founder_binding:
                return None
            return result

    def ids(self):
        with self._lock:
            if not self.root.exists():
                return []
            self._directory()
            return [path.stem for path in self._paths() if not path.is_symlink() and path.is_file()]
