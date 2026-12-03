"""Exact versioned inputs for resolution proposals and founder decisions."""

from datetime import UTC
from typing import Annotated, Literal

from pydantic import AwareDatetime, Field, StringConstraints, field_validator, model_validator

from .business_contracts import Window
from .contracts import Contract, Digest, Identifier, Quantity, ShortText
from .security import canonical, redact

VERSION = 4
PROPOSAL_READ_VERSION = 5
EmailAddress = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$", max_length=254)]
NonEmptyBody = Annotated[str, StringConstraints(min_length=1, max_length=4096)]


class Revise(Contract):
    kind: Literal["revise_milestone", "revise_commitment", "withdraw_commitment"]
    target: Identifier
    date: AwareDatetime | None = None

    @field_validator("date")
    @classmethod
    def normalize(cls, value):
        return value.astimezone(UTC) if value else None

    @model_validator(mode="after")
    def requires_matching_date(self):
        if (self.kind == "withdraw_commitment") != (self.date is None):
            raise ValueError("Supply a date for a date revision only")
        return self


class Reserve(Contract):
    kind: Literal["reserve_capacity"]
    target: Identifier
    quantity: Quantity
    unit: Identifier
    window: Window | None = None

    @field_validator("window")
    @classmethod
    def normalize_window(cls, window):
        return Window(start=window.start.astimezone(UTC), end=window.end.astimezone(UTC)) if window else None


class Release(Contract):
    kind: Literal["release_capacity"]
    target: Identifier
    reservation_id: Identifier


class Draft(Contract):
    kind: Literal["gmail_draft"]
    target: Identifier
    mailbox: EmailAddress
    recipient: EmailAddress
    subject: Annotated[str, StringConstraints(min_length=1, max_length=120, pattern=r"^[^\r\n]+$")]
    body: NonEmptyBody

    @field_validator("body")
    @classmethod
    def normalize(cls, value):
        if "\x00" in value:
            raise ValueError("Invalid draft content")
        return value.replace("\r\n", "\n").replace("\r", "\n")


class MilestoneTitle(Contract):
    kind: Literal["github_milestone_title"]
    target: Identifier
    repository: Annotated[str, StringConstraints(
        pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$")]
    repository_id: Annotated[int, Field(gt=0, strict=True)]
    milestone: Annotated[int, Field(gt=0, strict=True)]
    provider_milestone_id: Annotated[int, Field(gt=0, strict=True)]
    expected_title: Annotated[str, StringConstraints(pattern=r"^WatchForge test [A-Za-z0-9 ._-]{1,70}$")]
    expected_updated_at: AwareDatetime
    title: Annotated[str, StringConstraints(pattern=r"^WatchForge test [A-Za-z0-9 ._-]{1,70}$")]

    @field_validator("expected_updated_at")
    @classmethod
    def normalize(cls, value):
        return value.astimezone(UTC)


Operation = Revise | Reserve | Release | Draft | MilestoneTitle
EXTERNAL = (Draft, MilestoneTitle)


class ProposalInput(Contract):
    conflicts: Annotated[tuple[Digest, ...], Field(min_length=1, max_length=12)]
    title: ShortText
    expected_benefit: ShortText
    uncertainty: Annotated[tuple[ShortText, ...], Field(max_length=8)] = ()
    operations: Annotated[tuple[Operation, ...], Field(min_length=1, max_length=4)]
    expires_at: AwareDatetime

    @field_validator("expires_at")
    @classmethod
    def expiry_in_utc(cls, value):
        return value.astimezone(UTC)

    @model_validator(mode="after")
    def bounded_plan(self):
        if len(set(self.conflicts)) != len(self.conflicts):
            raise ValueError("Duplicate conflict")
        external = [item for item in self.operations if isinstance(item, EXTERNAL)]
        if external and (len(external) != 1 or external[0] != self.operations[-1]):
            raise ValueError("At most one provider operation may follow internal operations")
        if len(set((op.kind, op.target) for op in self.operations)) != len(self.operations):
            raise ValueError("Duplicate operation")
        raw = canonical(self.model_dump(mode="json"))
        if redact(raw) != raw:
            raise ValueError("Sensitive data is not allowed in a proposal")
        return self


class ProposalRef(Contract):
    id: Identifier
    version: Annotated[int, Field(gt=0, strict=True)]


class SimulationInput(Contract):
    proposals: Annotated[tuple[ProposalRef, ...], Field(min_length=1, max_length=3)]

    @model_validator(mode="after")
    def different_branches(self):
        if len(set((p.id, p.version) for p in self.proposals)) != len(self.proposals):
            raise ValueError("Simulation requires distinct proposal versions")
        return self


class Review(Contract):
    proposal: ProposalRef
    decision: Literal["approve", "reject", "defer", "revoke"]
    simulation_id: Digest | None = None
    branch_id: Digest | None = None
    operation_digest: Digest | None = None
    expires_at: AwareDatetime | None = None

    @field_validator("expires_at")
    @classmethod
    def expiry_in_utc(cls, value):
        return value.astimezone(UTC) if value else None

    @model_validator(mode="after")
    def exact_approval(self):
        approval_fields = (self.simulation_id, self.branch_id, self.operation_digest, self.expires_at)
        if self.decision == "approve" and any(value is None for value in approval_fields):
            raise ValueError("Approval requires the exact simulation branch, operation digest and expiration")
        if self.decision != "approve" and any(value is not None for value in approval_fields):
            raise ValueError("Review contains fields reserved for approval")
        return self


class ReviseProposal(Contract):
    proposal: ProposalRef
    replacement: ProposalInput


class AgentProposalInput(ProposalInput):
    operations: Annotated[tuple[Revise | Reserve | Release, ...], Field(min_length=1, max_length=4)]


class ProposalSummary(Contract):
    id: Identifier
    version: int
    state: Identifier
    title: ShortText
    conflicts: list[Digest]
    graph_revision: int
    updated_at: AwareDatetime
    expires_at: AwareDatetime


class ProposalPage(Contract):
    contract_version: Literal[5]
    proposals: list[ProposalSummary]
    next_cursor: Identifier | None
