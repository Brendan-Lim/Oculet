"""Run all store operations on one bounded thread-owned Relate connection."""

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
import os
from pathlib import Path
from threading import BoundedSemaphore, Lock

import relate

from .conflicts import seed_existing
from .models import utc_text
from .repository import DomainOutcome
from .schema import initialize


class StoreUnavailable(RuntimeError):
    """A safe infrastructure error for application callers."""


def prepare_directory(data_dir: Path) -> Path:
    if ".." in data_dir.parts:
        raise ValueError("The data directory cannot contain parent traversal")
    data_dir = data_dir.absolute()
    # macOS presents its standard temporary directories through system aliases.
    for alias in (Path("/tmp"), Path("/var")):
        if data_dir.is_relative_to(alias):
            data_dir = alias.resolve() / data_dir.relative_to(alias)
            break
    for component in (*reversed(data_dir.parents), data_dir, data_dir / "graph"):
        if component.is_symlink():
            raise ValueError("Symlinks are not allowed in the database path")
        if component.exists() and not component.is_dir():
            raise ValueError("The database path must contain directories only")
    data_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    def verify_permissions(directory):
        if os.name == "posix":
            info = directory.stat()
            if info.st_uid != os.getuid() or info.st_mode & 0o077:
                raise ValueError("WatchForge data directories must be owner-only")

    verify_permissions(data_dir)
    graph_dir = data_dir / "graph"
    graph_dir.mkdir(mode=0o700, exist_ok=True)
    verify_permissions(graph_dir)
    if any(item.is_symlink() for item in graph_dir.rglob("*")):
        raise ValueError("Symlinks are not allowed inside the database")
    return graph_dir


class GraphStore:
    def __init__(self, data_dir: Path):
        self._path = prepare_directory(data_dir)
        self._lock = Lock()
        self._slots = BoundedSemaphore(128)
        self._closed = False
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="watchforge-relate")
        try:
            self._executor.submit(self._open).result()
        except BaseException:
            self._executor.shutdown()
            raise

    def _open(self):
        if relate.__version__ != "1.2.0":
            raise StoreUnavailable("Unsupported Relate release")
        try:
            self._conn = relate.connect(str(self._path))
        except relate.Error:
            raise StoreUnavailable("Cannot open the graph. Check store ownership or writer lease.") from None
        try:
            initialize(self._conn)
            self._conn.autocommit = False
            self._transact(lambda conn: seed_existing(conn, utc_text(datetime.now(UTC))))
        except BaseException:
            self._conn.close()
            raise

    def _submit(self, operation, *args):
        if not self._slots.acquire(blocking=False):
            raise StoreUnavailable("The local graph queue is full")
        try:
            with self._lock:
                if self._closed:
                    raise StoreUnavailable("The graph service is closed")
                future = self._executor.submit(operation, *args)
            return future.result()
        finally:
            self._slots.release()

    def _transact(self, job):
        for attempt in range(3):
            try:
                result = job(self._conn)
                self._conn.commit()
                return result
            except BaseException as error:
                self._rollback()
                if not (isinstance(error, relate.OperationalError) and
                        getattr(error, "retryable", False) and attempt < 2):
                    raise
        raise AssertionError("Transaction retry exhausted without an outcome")

    def _rollback(self):
        try:
            self._conn.rollback()
        except relate.Error:
            self._conn.close()
            raise StoreUnavailable("Transaction cleanup failed. Reopen the local graph.") from None

    def _write(self, job, record_unapplied):
        try:
            return self._transact(job)
        except DomainOutcome as outcome:
            # Roll back every staged change before recording a non-applied result.
            # Both transactions share this queue slot, with no intervening writer.
            return self._transact(lambda conn: record_unapplied(conn, outcome))

    def write(self, job, record_unapplied):
        return self._submit(self._write, job, record_unapplied)

    def _read(self, job, args):
        try:
            return job(self._conn, *args)
        finally:
            self._rollback()

    def read(self, job, *args):
        return self._submit(self._read, job, args)

    def close(self):
        with self._lock:
            if self._closed:
                return
            self._closed = True
            final = self._executor.submit(self._conn.close)
        try:
            final.result()
        finally:
            self._executor.shutdown()
