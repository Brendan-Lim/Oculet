"""Synthetic event builders for local samples and regressions."""

from watchforge.models import Authority

STAMP = "2026-11-05T09:20:00Z"
KINDS = frozenset({"entity.revise", "dependency.revise", "activity.record",
                   "resource.define", "resource.reserve", "resource.release"})


def caller(actor="writer-fixture", namespace="synthetic", scope="test",
           verification="observed_fact", resources=()):
    return Authority(actor, namespace, scope, verification, KINDS, resource_ids=frozenset(resources))


FOUNDER = caller(actor="owner-fixture", namespace="synthetic-founder", verification="founder_confirmed",
                 resources=("budget", "support"))
ENGINEERING = caller(namespace="synthetic-engineering")


def envelope(event_id, payload, authority=ENGINEERING, *, revision=1, record=None, sequence=None,
             content="Synthetic test record", format="structured_record"):
    return {
        "schema_version": 1, "event_id": event_id, "source_namespace": authority.namespace,
        "source_scope": authority.scope, "source_record_id": record or event_id,
        "source_revision": revision, "actor_id": authority.actor_id, "agent_id": authority.agent_id,
        "occurred_at": STAMP, "observed_at": STAMP, "verification": authority.verification,
        "payload": payload, "evidence": [{"id": "primary", "format": format,
                                         "source_ref": "fixture:unit", "content": content}],
        **({"checkpoint": {"sequence": sequence, "cursor": f"cursor-{sequence}"}} if sequence else {}),
    }


def entity(entity_id="launch", kind="Milestone", title="Launch", **fields):
    return {"kind": "entity.revise", "entity_id": entity_id, "entity_kind": kind, "title": title, **fields}


def relation(dependent, prerequisite, *, quality="direct", active=True, kind="DEPENDS_ON"):
    return {"kind": "dependency.revise", "subject_id": dependent, "object_id": prerequisite,
            "quality": quality, "active": active, "relationship": kind}


def capacity(resource_id="budget", quantity=100):
    return {"kind": "resource.define", "resource_id": resource_id, "title": resource_id,
            "unit": "test_credits", "capacity": quantity}


def reserve(identity, amount=60, resource="budget"):
    return {"kind": "resource.reserve", "reservation_id": identity, "quantity": amount,
            "resource_id": resource}


def release(identity, resource="budget"):
    return {"kind": "resource.release", "reservation_id": identity, "resource_id": resource}
