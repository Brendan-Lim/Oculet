"""Transport-neutral input, authority and read contracts for contract version 1."""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Annotated, Literal

from pydantic import AwareDatetime, Field, StringConstraints, field_validator, model_validator

from .contracts import Contract, Digest, Identifier, ID_PATTERN, MAX_REQUEST_BYTES, Quantity, Sequence, ShortText
from .business_contracts import BusinessFields, Window

Verification = Literal["observed_fact", "agent_claim", "ai_interpretation", "founder_confirmed"]
ResultStatus = Literal["accepted", "duplicate", "deferred", "rejected", "quarantined", "failed"]
StoredStatus = Literal["accepted", "deferred", "rejected"]
EntityKind = Literal[
    "Agent", "BusinessFunction", "Goal", "Task", "Decision", "Commitment",
    "Milestone", "Assumption", "Lead", "Customer", "Resource", "Policy",
    "Action", "Conflict", "Resolution",
]
RelationshipKind = Literal[
    "DEPENDS_ON", "RESPONSIBLE_FOR", "PERFORMS", "SUPPORTS", "CREATES",
    "REQUIRES", "CONSUMES", "RELIES_ON", "AFFECTS", "ADDRESSES", "APPROVED_BY",
]
EventKind = Literal[
    "entity.revise", "dependency.revise", "activity.record",
    "resource.define", "resource.resize", "resource.reserve", "resource.release",
]




def _explicit_time(value):
    if isinstance(value, str):
        value = datetime.fromisoformat(value)
    if value is not None and (not isinstance(value, datetime) or value.utcoffset() is None):
        raise ValueError("Expected ISO timestamp with offset")
    return value


class EvidenceInput(Contract):
    id: Identifier
    format: Literal["structured_record", "message", "tool_output"]
    source_ref: Annotated[str, StringConstraints(min_length=1, max_length=512)]
    content: Annotated[str, StringConstraints(max_length=48_000)]


class CheckpointInput(Contract):
    sequence: Sequence
    cursor: Identifier


class EntityPayload(Contract):
    kind: Literal["entity.revise"]
    entity_id: Identifier
    entity_kind: EntityKind
    title: ShortText
    status: Identifier | None = None
    details: Annotated[str, StringConstraints(max_length=4000)] | None = None
    due_at: AwareDatetime | None = None
    available_at: AwareDatetime | None = None
    business: BusinessFields | None = None

    @field_validator("due_at", "available_at", mode="before")
    @classmethod
    def timestamps_are_explicit(cls, value):
        return _explicit_time(value)


class DependencyPayload(Contract):
    kind: Literal["dependency.revise"]
    subject_id: Identifier
    object_id: Identifier
    relationship: RelationshipKind
    quality: Literal["direct", "inferred"]
    active: Annotated[bool, Field(strict=True)]


class ActivityPayload(Contract):
    kind: Literal["activity.record"]
    summary: ShortText
    related_entity_id: Identifier | None = None


class DefineResource(Contract):
    kind: Literal["resource.define"]
    resource_id: Identifier
    title: ShortText
    unit: Identifier
    capacity: Quantity


class ResizeResource(Contract):
    kind: Literal["resource.resize"]
    resource_id: Identifier
    capacity: Quantity


class ReserveResource(Contract):
    kind: Literal["resource.reserve"]
    resource_id: Identifier
    reservation_id: Identifier
    quantity: Quantity
    window: Window | None = None
    unit: Identifier | None = None


class ReleaseResource(Contract):
    kind: Literal["resource.release"]
    resource_id: Identifier
    reservation_id: Identifier


class EventEnvelope(Contract):
    schema_version: Literal[1]
    event_id: Identifier
    source_namespace: Identifier
    source_scope: Identifier
    source_record_id: Identifier
    source_revision: Sequence | None = None
    checkpoint: CheckpointInput | None = None
    actor_id: Identifier
    runtime_id: Identifier | None = None
    session_id: Identifier | None = None
    agent_id: Identifier | None = None
    occurred_at: AwareDatetime
    observed_at: AwareDatetime
    effective_at: AwareDatetime | None = None
    correlation_id: Identifier | None = None
    causation_id: Identifier | None = None
    verification: Verification
    payload: Annotated[
        EntityPayload | DependencyPayload | ActivityPayload | DefineResource | ResizeResource | ReserveResource | ReleaseResource,
        Field(discriminator="kind"),
    ]
    evidence: Annotated[tuple[EvidenceInput, ...], Field(min_length=1, max_length=12)]

    @field_validator("schema_version", mode="before")
    @classmethod
    def schema_is_integer(cls, value):
        if type(value) is not int:
            raise ValueError("Expected integer schema version")
        return value

    @field_validator("occurred_at", "observed_at", "effective_at", mode="before")
    @classmethod
    def timestamps_are_explicit(cls, value):
        return _explicit_time(value)

    @model_validator(mode="after")
    def evidence_is_consistent(self):
        if len({item.id for item in self.evidence}) != len(self.evidence):
            raise ValueError("Duplicate evidence reference")
        return self


@dataclass(frozen=True, slots=True)
class Authority:
    """Capability supplied by an authenticated adapter, never decoded from an event."""

    actor_id: str
    namespace: str
    scope: str
    verification: Verification
    events: frozenset[EventKind]
    agent_id: str | None = None
    resource_ids: frozenset[str] = frozenset()
    runtime_id: str | None = None
    session_id: str | None = None


class Receipt(Contract):
    event_key: str | None = None
    status: ResultStatus
    original_status: StoredStatus | None = None
    reason: str | None = None
    graph_revision: int | None = None
    payload_hash: Digest | None = None
    checkpoint_sequence: int | None = None
    checkpoint_cursor: str | None = None


class Revision(Contract):
    id: str
    event_key: str
    source_namespace: str
    source_scope: str
    source_record_id: str
    source_revision: int | None = None
    verification: Verification
    effective_at: str
    occurred_at: str
    observed_at: str
    ingested_at: str
    correlation_id: str | None = None
    causation_id: str | None = None
    evidence_ids: list[str]
    fields: dict[str, str | bool | int | dict | None]


class Entity(Contract):
    id: str
    kind: EntityKind
    state: Literal["current", "ambiguous", "candidate_only"]
    current: Revision | None = None
    candidates: list[str] = Field(default_factory=list)
    candidates_truncated: bool = False
    capacity: int | None = None
    available: int | None = None
    unit: str | None = None


class Relationship(Contract):
    id: str
    subject_id: str
    object_id: str
    kind: RelationshipKind
    quality: Literal["direct", "inferred"]
    revision_id: str
    verification: Verification
    evidence_ids: list[str]


class Evidence(Contract):
    id: str
    event_key: str
    source_ref: str
    format: Literal["structured_record", "message", "tool_output"]
    verification: Verification
    recorded_content_only: bool
    content: str
    content_sha256: Digest
    observed_at: str


class Activity(Contract):
    event_key: str
    event_id: str
    event_kind: EventKind
    actor_id: str
    agent_id: str | None
    runtime_id: str | None = None
    session_id: str | None = None
    status: StoredStatus
    summary: str | None = None
    verification: Verification
    occurred_at: str
    observed_at: str
    ingested_at: str
    evidence_ids: list[str]


class ImpactPath(Contract):
    entity_ids: list[str]
    relationship_ids: list[str]
    uncertain: bool
    evidence_ids: list[str]


class ImpactItem(Contract):
    entity: Entity
    paths: list[ImpactPath]
    timeline: Literal["conflict", "clear", "unknown", "not_applicable"]


class Impact(Contract):
    root: Entity
    graph_revision: int
    affected: list[ImpactItem]
    depth_limit: int
    result_limit: int
    fanout_limit: int
    path_limit: int
    completeness: Literal["complete", "bounded"]


class Context(Contract):
    graph_revision: int
    entity: Entity
    relationships: list[Relationship]
    truncated: bool


class Projection(Contract):
    graph_revision: int
    entities: list[Entity]
    relationships: list[Relationship]
    truncated: bool


class ResourceBalance(Contract):
    id: str
    available: int
    recorded_at: str
    graph_revision: int


class History(Contract):
    graph_revision: int
    revisions: list[Revision]
    balances: list[ResourceBalance]
    truncated: bool


class ActivityPage(Contract):
    graph_revision: int
    activity: list[Activity]
    truncated: bool


class GraphVersion(Contract):
    schema_version: int
    graph_revision: int


def utc_text(value: datetime) -> str:
    return value.astimezone(UTC).isoformat(timespec="microseconds")
