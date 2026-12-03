"""Versioned, typed business consistency inputs."""

from typing import Annotated, Literal

from pydantic import AwareDatetime, Field, field_validator, model_validator

from .contracts import Contract, Digest, Identifier, Quantity

Operation = Literal["reserve_budget", "reserve_resource", "make_commitment", "offer_discount",
                    "contact", "internal_update", "external_read", "external_write"]
Classification = Literal["confirmed", "potential", "unknown", "clear"]
Limit = Annotated[int, Field(strict=True, ge=0, le=10**15)]


class Window(Contract):
    start: AwareDatetime
    end: AwareDatetime

    @model_validator(mode="after")
    def validate_order(self):
        if self.start >= self.end:
            raise ValueError("window requires start before end")
        return self

    def overlaps(self, other):
        return self.start < other.end and other.start < self.end


class Fact(Contract):
    property: Literal["price", "availability", "requirement", "policy"]
    value: Limit | Identifier
    unit: Identifier
    window: Window | None = None


class PolicyRule(Contract):
    operation: Operation
    actors: Annotated[tuple[Identifier, ...], Field(max_length=64)] = ()
    roles: Annotated[tuple[Literal["agent", "operator"], ...], Field(max_length=2)] = ()
    targets: Annotated[tuple[Identifier, ...], Field(min_length=1, max_length=64)]
    effect: Literal["allow", "review", "deny"]
    scope: Identifier | None = None
    channel: Identifier | None = None
    max_quantity: Limit | None = None
    unit: Identifier | None = None
    window: Window | None = None

    @field_validator("actors", "roles", "targets")
    @classmethod
    def canonical_selectors(cls, items):
        if len(set(items)) != len(items):
            raise ValueError("duplicate policy selector")
        return tuple(sorted(items))

    @model_validator(mode="after")
    def validate_conditions(self):
        if not (self.actors or self.roles):
            raise ValueError("policy needs an actor or role")
        if (self.max_quantity is None) != (self.unit is None):
            raise ValueError("policy limit requires quantity and unit")
        return self


class ProposedAction(Contract):
    operation: Operation | Identifier
    target: Identifier
    quantity: Quantity | None = None
    unit: Identifier | None = None
    window: Window | None = None
    due_at: AwareDatetime | None = None
    expected_revision: Digest | None = None
    historical_reference: bool = False
    purpose: Identifier | None = None
    channel: Identifier | None = None


class BusinessFields(Contract):
    fact: Fact | None = None
    relied_on_revision: Digest | None = None
    historical_reference: bool = False
    purpose: Identifier | None = None
    window: Window | None = None
    exclusive_work: bool = False
    policy: PolicyRule | None = None
    action: ProposedAction | None = None
