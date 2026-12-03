"""Provisioned single-workspace runtime capabilities."""

from datetime import UTC, datetime
import hashlib
import os
from pathlib import Path
import re
import secrets
import stat
from typing import Annotated, Literal

from pydantic import AwareDatetime, Field, ValidationError, model_validator

from watchforge.models import Authority, Contract, Digest, EventKind, Identifier


class Denied(Exception):
    pass


class Principal(Contract):
    id: Identifier
    runtime: Identifier
    session: Identifier
    agent_id: Identifier | None = None
    role: Literal["agent", "observer", "operator"]
    namespace: Identifier
    scope: Identifier
    event_kinds: frozenset[EventKind] = frozenset()
    readable: frozenset[Identifier] = frozenset()
    writable: frozenset[Identifier] = frozenset()
    resource_ids: frozenset[Identifier] = frozenset()
    interpretation_evidence: Annotated[frozenset[Digest], Field(max_length=40)] = frozenset()
    token_sha256: Digest
    expires_at: AwareDatetime
    revoked: bool = False

    @model_validator(mode="after")
    def safe_role(self):
        if not self.namespace.startswith("runtime-"):
            raise ValueError("Runtime principals require a runtime namespace")
        if self.role == "agent" and (not self.agent_id or not self.event_kinds <= {
            "activity.record", "entity.revise", "resource.reserve", "resource.release",
        }):
            raise ValueError("Agent scope is invalid")
        if self.role != "agent" and (self.event_kinds - {"activity.record"} or self.resource_ids
                                     or self.interpretation_evidence):
            raise ValueError("Observer/operator scope is invalid")
        return self

    def authority(self):
        return Authority(self.id, self.namespace, self.scope,
                         "agent_claim" if self.role == "agent" else "observed_fact",
                         self.event_kinds, self.agent_id, self.resource_ids, self.runtime, self.session)


class RegistryFile(Contract):
    principals: Annotated[list[Principal], Field(max_length=64)]

    @model_validator(mode="after")
    def unique_bindings(self):
        for field in ("id", "token_sha256"):
            if len({getattr(item, field) for item in self.principals}) != len(self.principals):
                raise ValueError("Duplicate principal or credential")
        # Two independently authenticated writers must not collide in a source stream.
        if len({(p.namespace, p.scope) for p in self.principals}) != len(self.principals):
            raise ValueError("Duplicate source binding")
        return self


def secret_hash(value: str) -> str:
    return hashlib.sha256(value.encode("ascii")).hexdigest()


class Registry:
    def __init__(self, config: Path):
        self.path = Path(config)
        self.principals()

    def principals(self):
        try:
            descriptor = os.open(self.path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | os.O_NONBLOCK)
            with os.fdopen(descriptor, "rb") as file:
                info = os.fstat(file.fileno())
                if not stat.S_ISREG(info.st_mode) or (os.name == "posix" and
                    (info.st_uid != os.getuid() or info.st_mode & 0o077)):
                    raise ValueError("Registry must be an owner-only regular file")
                raw = file.read(131073)
            if len(raw) > 131072:
                raise ValueError("Registry exceeds configured limit")
            return RegistryFile.model_validate_json(raw).principals
        except (OSError, ValidationError, ValueError):
            raise ValueError("Invalid local principal registry") from None

    def authenticate(self, header: str):
        prefix, _, token = header.partition(" ")
        if prefix.lower() != "bearer" or not re.fullmatch(r"[A-Za-z0-9._~-]{32,256}", token):
            raise Denied("unauthorized")
        hashed = secret_hash(token)
        try:
            found = next((p for p in self.principals() if secrets.compare_digest(p.token_sha256, hashed)), None)
        except ValueError:
            raise Denied("unauthorized") from None
        if found is None or found.revoked or found.expires_at <= datetime.now(UTC):
            raise Denied("unauthorized")
        return found
