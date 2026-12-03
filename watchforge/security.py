"""Normalize bounded events and redact sensitive data before graph writes."""

import hashlib
import json
import re

from pydantic import ValidationError

from .models import Authority, EventEnvelope, MAX_REQUEST_BYTES, utc_text

_SECRET = re.compile(
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----"
    r"|\b(?:(?:Bearer\s+)[\w.+/=-]{4,}|(?:sk-(?:proj-)?|gh[pousr]_|xox[baprs]-)[\w-]{8,})"
    r"|(?<![\w-])(?:ya29\.[\w.-]{8,}|1//[\w-]{12,}|eyJ[\w-]{8,}\.[\w-]{5,}\.[\w-]{8,})"
    r"|\b(?:password|secret|access[_ -]?token|api[_ -]?key|authorization)[\"']?\s*[:=]\s*"
    r"(?:\"[^\"]*\"|'[^']*'|[^\s,;]+)",
    re.IGNORECASE,
)


def redact(text: str) -> str:
    return _SECRET.sub("[REDACTED]", text)


def _unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON key")
        result[key] = value
    return result


def trusted_event(raw, authority: Authority | None) -> EventEnvelope:
    if not isinstance(authority, Authority):
        raise PermissionError("authority_required")
    try:
        if isinstance(raw, EventEnvelope):
            raw = raw.model_dump(mode="json")
        if isinstance(raw, bytes):
            if len(raw) > MAX_REQUEST_BYTES:
                raise ValueError
            raw = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_pairs)
        if len(canonical(raw).encode("utf-8")) > MAX_REQUEST_BYTES:
            raise ValueError
        event = EventEnvelope.model_validate(raw)
    except (ValidationError, ValueError, TypeError, OverflowError, RecursionError):
        raise ValueError("invalid_event") from None
    pairs = (
        (event.actor_id, authority.actor_id), (event.agent_id, authority.agent_id),
        (event.source_namespace, authority.namespace), (event.source_scope, authority.scope),
        (event.verification, authority.verification), (event.runtime_id, authority.runtime_id),
        (event.session_id, authority.session_id),
    )
    if any(actual != authorized for actual, authorized in pairs) or event.payload.kind not in authority.events:
        raise PermissionError("authority_scope_mismatch")
    payload = event.payload
    if payload.kind == "entity.revise" and payload.entity_kind in {"Agent", "Policy"}:
        if authority.verification != "founder_confirmed":
            raise PermissionError("founder_required")
        if payload.entity_kind == "Policy" and not (payload.business and payload.business.policy
                                                   and event.source_revision):
            raise ValueError("typed_policy_and_version_required")
    if payload.kind == "entity.revise" and payload.business and payload.business.policy:
        if payload.entity_kind != "Policy":
            raise ValueError("policy_entity_required")
    if payload.kind == "entity.revise" and payload.business and payload.business.action:
        if payload.entity_kind != "Action" or payload.entity_id == payload.business.action.target:
            raise ValueError("distinct_action_entity_required")
    if payload.kind in {"resource.define", "resource.resize"} and authority.verification != "founder_confirmed":
        raise PermissionError("founder_required")
    if payload.kind.startswith("resource.") and payload.resource_id not in authority.resource_ids:
        raise PermissionError("resource_scope_mismatch")
    if payload.kind.startswith("resource.") and authority.verification == "ai_interpretation":
        raise PermissionError("interpretation_cannot_reserve")
    if payload.kind != "activity.record" and event.verification in {"observed_fact", "founder_confirmed"}:
        if not any(item.format == "structured_record" for item in event.evidence):
            raise PermissionError("structured_evidence_required")

    clean = event.model_dump(mode="json")
    for key in ("occurred_at", "observed_at", "effective_at"):
        value = getattr(event, key)
        if value is not None:
            clean[key] = utc_text(value)
    for key in ("due_at", "available_at"):
        value = getattr(payload, key, None)
        if value is not None:
            clean["payload"][key] = utc_text(value)
    for key in ("title", "details", "summary"):
        if clean["payload"].get(key) is not None:
            clean["payload"][key] = redact(clean["payload"][key])
    for item in clean["evidence"]:
        for key in ("source_ref", "content"):
            item[key] = redact(item[key])
    # Token-shaped identifiers (including cursors) must not be stored as graph keys.
    identity_fields = {key: value for key, value in clean.items()
                       if key not in {"evidence", "payload"}}
    identity_fields["payload_ids"] = {
        key: value for key, value in clean["payload"].items()
        if key not in {"title", "details", "summary"}
    }
    identity_fields["evidence_ids"] = [item["id"] for item in clean["evidence"]]
    serialized = canonical(identity_fields)
    if redact(serialized) != serialized:
        raise ValueError("invalid_event")
    try:
        return EventEnvelope.model_validate(clean)
    except ValidationError:
        raise ValueError("invalid_event") from None


def canonical(value) -> str:
    return json.dumps(value, sort_keys=True, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def digest(value) -> str:
    return hashlib.sha256(canonical(value).encode("utf-8")).hexdigest()
