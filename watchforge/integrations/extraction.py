"""Review state and attribution for interpretations of retained message evidence."""

from typing import Literal

from watchforge.models import Authority, Contract, Digest
from watchforge.security import canonical

from .events import envelope, item
from .identity import Denied
from .models import Extraction, validate_grounding

SUMMARY = "Message extraction recorded for review"
LOCAL_AUTHORITY = Authority("ollama-adapter", "ollama", "local-extraction", "ai_interpretation",
                            frozenset({"activity.record"}), runtime_id="ollama")


class InterpretationReceipt(Contract):
    event_key: Digest
    evidence_id: Digest
    actor_id: str
    runtime_id: str | None
    session_id: str | None
    verification: Literal["agent_claim", "ai_interpretation"]
    uncertain: bool


class ExtractionStatus(Contract):
    evidence_id: Digest
    state: Literal["awaiting_extraction", "agent_interpretation_available",
                   "local_interpretation_available", "human_review_required"]
    reason: str | None
    local: Literal["local_inference_unavailable", "local_interpretation_available"]
    hosted: Literal["hosted_inference_not_configured"]
    interpretations: list[InterpretationReceipt]


def message(service, evidence_id):
    evidence = service.evidence(evidence_id)
    if evidence is None or evidence.format != "message":
        raise Denied("not_found")
    if review_reason(evidence):
        raise Denied("message_requires_human_review")
    return evidence


def review_reason(evidence):
    if evidence.source_ref.startswith("chunk:"):
        return "message_requires_reassembly"
    if not evidence.content.strip() or len(evidence.content) > 12000:
        return "message_outside_extraction_bounds"
    return None


def record(service, authority, evidence_id, event_id, occurred_at, extraction: Extraction, *, model=None):
    source = message(service, evidence_id)
    validate_grounding(extraction, source.content)
    content = {"extraction": extraction.model_dump(mode="json")}
    if model is not None:
        content["model"] = model
    raw = envelope(authority, event_id, {"kind": "activity.record", "summary": SUMMARY}, occurred_at,
                   evidence=[item("extraction:" + evidence_id, canonical(content), "tool_output")])
    raw["causation_id"] = evidence_id
    return service.ingest(raw, authority)
