"""Durable proposals, exact founder approval and one controlled dispatch path."""

from datetime import datetime, timedelta
import json
from threading import BoundedSemaphore, RLock
from time import perf_counter
from uuid import uuid4

from . import conflicts, queries
from .decision_snapshot import BYTE_LIMIT, SnapshotLimit, capture
from .integrations import reconcile
from .integrations.identity import Denied
from .models import utc_text
from .repository import DomainOutcome, create_node, properties, rows, update_node
from .resolution_contracts import EXTERNAL, MilestoneTitle, ProposalInput, PROPOSAL_READ_VERSION, VERSION
from .resolution_providers import ProviderBindings, operation_key
from .resolution_rules import (
    ACTIVE, apply_internal, assessment, compare_findings, operation_guard, reconcile_neighborhood, resolution_templates,
)
from .resolution_worker import run_worker
from .security import canonical, digest

MAX_PROPOSAL_LIFE = timedelta(days=7)
MAX_APPROVAL_LIFE = timedelta(hours=1)
EDITABLE = {"proposed", "awaiting_review", "deferred"}
DONE = {"completed", "partially_completed", "failed", "unknown"}
EXECUTABLE = {"approved", "prepared", "dispatching", "awaiting_reconciliation"}


def _record(conn, label, identity):
    value = properties(conn, label, identity)
    return json.loads(value["data_json"]) if value else None


def _save(conn, label, record, *, create=False):
    data = {"data_json": canonical(record), "state": record.get("state")}
    if label == "DecisionAudit" and "sequence" in record:
        data["sequence"] = record["sequence"]
    if create:
        create_node(conn, label, {"id": record["id"], **data})
    else:
        update_node(conn, label, record["id"], data)


def _event(conn, record, state, actor, when, **changes):
    record.update(state=state, updated_at=utc_text(when), **changes)
    _audit(conn, record, state, actor, when)
    _save(conn, "DecisionProposal", record)
    return record


def _audit(conn, proposal, state, actor, when):
    proposal["audit_seq"] = proposal.get("audit_seq", 0) + 1
    proposal_id = proposal["id"]
    row = {"id": uuid4().hex, "proposal_id": proposal_id, "version": proposal["version"],
           "sequence": proposal["audit_seq"], "state": state, "actor": actor, "at": utc_text(when)}
    _save(conn, "DecisionAudit", row, create=True)
    conn.execute("MATCH (a:DecisionAudit {id:$audit}), (p:DecisionProposal {id:$id}) "
                 "CREATE (p)-[:HAS_DECISION_AUDIT]->(a)", {"audit": row["id"], "id": proposal_id})


def _proposal(conn, reference):
    item = _record(conn, "DecisionProposal", reference.id)
    if not item or item["version"] != reference.version:
        raise Denied("proposal_version_unavailable")
    return item


def _input(record):
    return {**record, "input": ProposalInput.model_validate(record["input"])}


def _review_state(state, expires_at, when):
    return "expired" if state in EDITABLE and when >= expires_at else state


def _require_awaiting_review(state, expires_at, when):
    state = _review_state(state, expires_at, when)
    if state not in EDITABLE:
        raise Denied("proposal_expired" if state == "expired" else "proposal_already_decided")


def _binding(principal):
    return digest([principal.id, principal.role, principal.scope, principal.namespace, principal.runtime,
                   principal.session, principal.token_sha256, utc_text(principal.expires_at),
                   sorted(principal.writable), sorted(principal.readable), sorted(principal.resource_ids),
                   sorted(principal.event_kinds)])


def _policy_key(outcome):
    return {key: outcome[key] for key in ("decision", "policies", "bounded")}


def _graph_binding(snapshot, principal, origin):
    return digest([VERSION, snapshot.fingerprint, _binding(principal), _binding(origin)])


def _phase_health(conn, source, when, synthetic):
    if synthetic:
        return {"complete": True, "basis": "synthetic_provider_fixture"}
    status = reconcile.state(conn, source.authority)
    complete = (status["completeness"] == "snapshot_and_replay" and not status["last_error"]
                and not status["batch"] and status["last_sync"] and
                timedelta() <= when - datetime.fromisoformat(status["last_sync"]) <= timedelta(minutes=15))
    return {"complete": bool(complete), "basis": status["completeness"], "last_sync": status["last_sync"]}


class Resolutions:
    def __init__(self, service, founder_registry, *, agent_registry=None, providers=None):
        self.service = service
        self.founders = founder_registry
        self.agents = agent_registry
        self.providers = providers or ProviderBindings()
        self._simulations = BoundedSemaphore(2)
        self._dispatch = RLock()

    @property
    def clock(self):
        return self.service._clock

    def _read(self, job, *args):
        return self.service._store.read(job, *args)

    def _write(self, job, failure=None):
        return self.service._store.write(job, failure)

    def _authenticate(self, header):
        if not self.founders:
            raise Denied("founder_mutations_disabled")
        principal = self.founders.authenticate(header)
        if principal.role != "operator" or not principal.writable:
            raise Denied("founder_permission_required")
        if self.agents:
            try:
                overlap = any(p.token_sha256 == principal.token_sha256 or p.id == principal.id
                              for p in self.agents.principals())
            except ValueError:
                raise Denied("agent_registry_unavailable") from None
            if overlap:
                raise Denied("founder_credential_must_be_separate")
        return principal

    def _current(self, principal_id, expected, registry, when):
        try:
            candidate = next((p for p in registry.principals() if p.id == principal_id), None) if registry else None
        except ValueError:
            raise Denied("authority_unavailable") from None
        if not candidate or candidate.revoked or candidate.expires_at <= when or _binding(candidate) != expected:
            raise Denied("authority_changed")
        return candidate

    def _origin(self, proposal, founder, when):
        if proposal["proposer_role"] == "operator":
            return self._current(proposal["proposer"], proposal["proposer_binding"], self.founders, when)
        return self._current(proposal["proposer"], proposal["proposer_binding"], self.agents, when)

    def _founder_scope(self, principal, proposal):
        actions = proposal["input"].operations
        if any(op.target not in principal.writable for op in actions):
            raise Denied("founder_target_permission_required")

    def _create(self, conn, principal, request, when, identity, version, audit_sequence=0):
        if not when < request.expires_at <= when + MAX_PROPOSAL_LIFE:
            raise Denied("invalid_proposal_expiration")
        visible = None if principal.role == "operator" else principal.readable | principal.resource_ids
        if any(op.target not in principal.writable | principal.resource_ids for op in request.operations):
            raise Denied("proposal_target_permission_required")
        subjects, evidence = set(), set()
        for identity_key in request.conflicts:
            result = conflicts.list_findings(conn, visible, identity=identity_key)["findings"]
            if len(result) != 1 or result[0]["state"] not in ACTIVE:
                raise Denied("active_conflict_required")
            subjects.update(result[0]["entity_ids"])
            evidence.update(result[0]["evidence_ids"])
        relevant = assessment(conn, subjects, when)
        if any(op.target not in relevant["entities"] for op in request.operations):
            raise Denied("operation_target_not_in_conflict_neighborhood")
        revisions = {}
        for subject in subjects | {op.target for op in request.operations}:
            target = queries.entity(conn, subject)
            revisions[subject] = target.current.id if target and target.current else None
        record = {"id": identity, "version": version, "state": "proposed",
                  "proposer": principal.id, "proposer_role": principal.role, "proposer_binding": _binding(principal),
                  "input": request.model_dump(mode="json"), "operation_digest": digest([
                      operation_key(op) for op in request.operations]),
                  "subjects": sorted(subjects), "evidence_ids": sorted(evidence), "target_revisions": revisions,
                  "required_authority": sorted({op.kind for op in request.operations}),
                  "integrations": sorted({op.kind.split("_", 1)[0] for op in request.operations if isinstance(op, EXTERNAL)}),
                  "created_at": utc_text(when), "graph_revision": queries.graph_version(conn).graph_revision}
        record["audit_seq"] = audit_sequence
        _save(conn, "DecisionProposal", record, create=version == 1)
        conn.execute("""
            MATCH (p:DecisionProposal {id:$id}), (f:ConsistencyFinding)
            WHERE f.id IN $findings MERGE (p)-[:ADDRESSES]->(f)
        """, {"id": identity, "findings": list(request.conflicts)})
        conn.execute("""
            MATCH (p:DecisionProposal {id:$id}), (e:Entity)
            WHERE e.entity_id IN $targets MERGE (p)-[:HAS_OPERATION_TARGET]->(e)
        """, {"id": identity, "targets": sorted({op.target for op in request.operations})})
        _audit(conn, record, "proposed", principal.id, when)
        return _event(conn, record, "awaiting_review", principal.id, when)

    def propose(self, header, request):
        principal = self._authenticate(header)
        return self._propose(principal, request, self.founders)

    def agent_propose(self, principal, request):
        if principal.role != "agent":
            raise Denied("permission_denied")
        # An agent may suggest documents or provider writes, but restricted recipient and content
        # fields must stay on the founder review interface.
        if any(isinstance(op, EXTERNAL) for op in request.operations):
            raise Denied("external_payload_requires_founder")
        return self._propose(principal, request, self.agents)

    def _propose(self, principal, request, registry):
        identity = uuid4().hex

        def persist(conn):
            when = self.clock()
            self._current(principal.id, _binding(principal), registry, when)
            return self._create(conn, principal, request, when, identity, 1)

        return self._public(self._write(persist))

    def revise(self, header, request):
        founder = self._authenticate(header)

        def persist(conn):
            prior = _proposal(conn, request.proposal)
            when = self.clock()
            self._current(founder.id, _binding(founder), self.founders, when)
            self._founder_scope(founder, _input(prior))
            if prior["state"] not in EDITABLE | {"stale", "expired", "rejected", "blocked"}:
                raise Denied("proposal_not_editable")
            # Keep the exact superseded input as its own history record.
            _save(conn, "DecisionAudit", {**prior, "id": digest(["superseded", prior["id"], prior["version"]]),
                  "proposal_id": prior["id"], "state": "superseded"}, create=True)
            _audit(conn, prior, "superseded", founder.id, when)
            return self._create(conn, founder, request.replacement, when, prior["id"], prior["version"] + 1,
                                prior["audit_seq"])

        return self._public(self._write(persist))

    @staticmethod
    def _public(record):
        return {k: v for k, v in record.items() if k not in {"proposer_binding", "founder_binding", "actor_binding"}}

    def templates(self, header, identity):
        founder = self._authenticate(header)

        def read(conn):
            result = conflicts.list_findings(conn, founder.readable | founder.writable, identity=identity)["findings"]
            if len(result) != 1 or result[0]["state"] not in ACTIVE:
                raise Denied("active_conflict_required")
            return resolution_templates(conn, result[0], founder.writable)

        return self._read(read)

    def agent_status(self, principal, reference):
        self._current(principal.id, _binding(principal), self.agents, self.clock())
        record = self._read(_proposal, reference)
        if principal.role != "agent" or record["proposer"] != principal.id or not set(record["subjects"]) <= (
                principal.readable | principal.resource_ids):
            raise Denied("permission_denied")
        return {key: record.get(key) for key in ("id", "version", "state", "graph_revision", "operation_digest")}

    def proposals(self, header, limit, after=None, state=None):
        founder = self._authenticate(header)
        queries._limit(limit, queries.MAX_PAGE)

        def read(conn):
            when = self.clock()
            entries = rows(conn, """
                MATCH (p:DecisionProposal)
                WHERE p.id > $after AND ($all_states OR p.state=$state OR
                    ($include_expired_candidates AND p.state IN $editable))
                RETURN p.id AS id, p.data_json AS record ORDER BY p.id LIMIT $limit
            """, after=after or "", all_states=state is None, state=state or "", limit=limit+1,
                           include_expired_candidates=state == "expired", editable=sorted(EDITABLE))
            page = []
            for entry in entries[:limit]:
                record = json.loads(entry["record"])
                if any(op["target"] not in founder.writable for op in record["input"]["operations"]):
                    continue
                expires_at = record["input"]["expires_at"]
                effective = _review_state(record["state"], datetime.fromisoformat(expires_at), when)
                if state is not None and effective != state:
                    continue
                page.append({"id":record["id"],"version":record["version"],"state":effective,
                             "title":record["input"]["title"],"conflicts":record["input"]["conflicts"],
                             "graph_revision":record["graph_revision"],"updated_at":record["updated_at"],
                             "expires_at":expires_at})
            return {"contract_version": PROPOSAL_READ_VERSION, "proposals":page,
                    "next_cursor":entries[limit-1]["id"] if len(entries)>limit else None}

        return self._read(read)

    def inspect(self, header, identity):
        founder = self._authenticate(header)

        def read(conn):
            item = _record(conn, "DecisionProposal", identity)
            if not item:
                raise Denied("proposal_version_unavailable")
            parsed = _input(item)
            self._founder_scope(founder, parsed)
            item["state"] = _review_state(item["state"], parsed["input"].expires_at, self.clock())
            history = rows(conn, """
                MATCH (:DecisionProposal {id:$id})-[:HAS_DECISION_AUDIT]->(h:DecisionAudit)
                RETURN h.data_json AS record ORDER BY h.sequence DESC LIMIT 100
            """, id=identity)
            return {"contract_version": PROPOSAL_READ_VERSION, "proposal": self._public(item),
                    "approval": self._public(_record(conn, "DecisionApproval", item["approval_id"]))
                    if item.get("approval_id") else None,
                    "execution": _record(conn, "DecisionExecution", item["execution_id"]) if item.get("execution_id") else None,
                    "history": sorted((json.loads(row["record"]) for row in history),
                                      key=lambda row: row["sequence"])}

        return self._read(read)

    def simulate(self, header, request):
        founder = self._authenticate(header)
        if not self._simulations.acquire(blocking=False):
            raise Denied("simulation_queue_full")
        started = perf_counter()
        try:
            def load(conn):
                when = self.clock()
                proposals = [_input(_proposal(conn, reference)) for reference in request.proposals]
                for proposal in proposals:
                    self._founder_scope(founder, proposal)
                    _require_awaiting_review(proposal["state"], proposal["input"].expires_at, when)
                return capture(conn), proposals, when

            snapshot, proposals, when = self._read(load)
            prepared_ms = (perf_counter() - started) * 1000
            ident = digest(["simulation", uuid4().hex])
            origins = [self._origin(proposal, founder, when) for proposal in proposals]
            computed = run_worker(snapshot, founder, zip(proposals, origins), when, 15 - (perf_counter() - started))
            alternatives = computed["branches"]
            for proposal, origin, result in zip(proposals, origins, alternatives, strict=True):
                result["id"] = digest([ident, proposal["id"], proposal["version"]])
                result["approval_state_fingerprint"] = _graph_binding(snapshot, founder, origin)
            record = {"id": ident, "contract_version": VERSION, "founder": founder.id, "state": "evaluated",
                      "source_graph_revision": snapshot.graph_revision, "source_state_fingerprint": snapshot.fingerprint,
                      "evaluated_at": utc_text(when), "branches": alternatives,
                      "measurements": {"snapshot_ms": round(prepared_ms, 3), "snapshot_bytes": snapshot.size,
                                       "snapshot_nodes": len(snapshot.nodes), "snapshot_relationships": len(snapshot.links),
                                       "branch_disk_bytes": 0, "worker_peak_rss_bytes": computed["worker_peak_rss_bytes"],
                                       "memory_limit_mode": computed["memory_limit_mode"], "total_ms": round((perf_counter() - started) * 1000, 3)}}
            if perf_counter() - started > 15:
                raise Denied("simulation_time_limit")
            if len(canonical(record).encode()) > BYTE_LIMIT:
                raise Denied("simulation_result_limit")
            self.service._simulations.put({**record, "_founder_binding": _binding(founder)})
            return record
        except SnapshotLimit as error:
            raise Denied(str(error)) from None
        finally:
            self._simulations.release()

    def simulation(self, header, identity):
        founder = self._authenticate(header)
        record = self.service._simulations.get(identity, founder_binding=_binding(founder))
        if not record or record["founder"] != founder.id:
            raise Denied("simulation_unavailable")
        if any(op["target"] not in founder.writable for item in record["branches"] for op in item["operations"]):
            raise Denied("founder_target_permission_required")
        return {key: value for key, value in record.items() if key != "_founder_binding"}

    def review(self, header, request):
        founder = self._authenticate(header)
        approved = self._write(lambda conn: self._review(conn, founder, request, self.clock()))
        if approved["state"] == "expired":
            raise Denied("proposal_expired")
        if request.decision == "approve" and approved["state"] == "approved":
            self._execute(founder, approved["id"], approved["version"])
        return self.inspect(header, approved["id"])

    def _review(self, conn, founder, request, when):
        self._current(founder.id, _binding(founder), self.founders, when)
        proposal = _input(_proposal(conn, request.proposal))
        self._founder_scope(founder, proposal)
        record = _proposal(conn, request.proposal)
        if request.decision == "revoke":
            if record["state"] not in {"approved", "blocked"} or not record.get("approval_id"):
                raise Denied("approval_cannot_be_revoked")
            approval = _record(conn, "DecisionApproval", record["approval_id"])
            approval["state"] = "revoked"
            _save(conn, "DecisionApproval", approval)
            return _event(conn, record, "rejected", founder.id, when, reason="approval_revoked")
        if record["state"] not in EDITABLE:
            # The exact same authenticated approval submission retrieves the existing execution.
            existing = _record(conn, "DecisionApproval", record.get("approval_id", ""))
            if (request.decision == "approve" and existing and existing["founder"] == founder.id
                    and existing["request_digest"] == digest(request.model_dump(mode="json"))
                    and existing["state"] not in {"expired", "stale", "revoked"}):
                return record
            _require_awaiting_review(record["state"], proposal["input"].expires_at, when)
        if when >= proposal["input"].expires_at:
            return _event(conn, record, "expired", founder.id, when, reason="proposal_expired")
        if request.decision != "approve":
            state = {"reject": "rejected", "defer": "deferred"}[request.decision]
            return _event(conn, record, state, founder.id, when)
        if not when < request.expires_at <= min(when + MAX_APPROVAL_LIFE, proposal["input"].expires_at, founder.expires_at):
            raise Denied("invalid_approval_expiration")
        simulation = self.service._simulations.get(request.simulation_id)
        if simulation and simulation.get("_founder_binding") not in (None, _binding(founder)):
            simulation = None
        selected = next((b for b in simulation["branches"] if b["id"] == request.branch_id), None) if (
            simulation and simulation["founder"] == founder.id) else None
        if (not selected or selected["proposal_id"] != record["id"] or selected["proposal_version"] != record["version"]
                or record["operation_digest"] != request.operation_digest
                or selected["operation_digest"] != request.operation_digest or not selected["eligible_for_approval"]):
            raise Denied("exact_eligible_simulation_required")
        origin = self._origin(proposal, founder, when)
        try:
            snapshot = capture(conn)
        except SnapshotLimit:
            return _event(conn, record, "stale", founder.id, when, reason="snapshot_bound_exceeded")
        if _graph_binding(snapshot, founder, origin) != selected["approval_state_fingerprint"]:
            return _event(conn, record, "stale", founder.id, when, reason="review_source_changed")
        if not assessment(conn, {op.target for op in proposal["input"].operations} | set(record["subjects"]), when)["complete"]:
            raise Denied("approval_coverage_incomplete")
        ident = digest(["approval", record["id"], record["version"], request.operation_digest])
        approval = {"id": ident, "state": "approved", "founder": founder.id, "founder_binding": _binding(founder),
                    "proposal_id": record["id"], "proposal_version": record["version"],
                    "request_digest": digest(request.model_dump(mode="json")), "simulation_id": request.simulation_id,
                    "branch_id": request.branch_id, "approved_at": utc_text(when), "expires_at": utc_text(request.expires_at),
                    "operation_digest": request.operation_digest, "operations": record["input"]["operations"],
                    "graph_revision": snapshot.graph_revision, "graph_fingerprint": snapshot.fingerprint,
                    "approval_state_fingerprint": selected["approval_state_fingerprint"],
                    "policy_outcomes": selected["policy_outcomes"], "evidence_ids": record["evidence_ids"],
                    "required_authority": record["required_authority"], "idempotency_identity": digest(["execution", ident])}
        _save(conn, "DecisionApproval", approval, create=True)
        conn.execute("MATCH (a:DecisionApproval {id:$approval}), (p:DecisionProposal {id:$id}) "
                     "CREATE (a)-[:AUTHORIZES_PROPOSAL]->(p)", {"approval": ident, "id": record["id"]})
        return _event(conn, record, "approved", founder.id, when, approval_id=ident,
                      execution_id=approval["idempotency_identity"])

    def _transition(self, conn, record, approval, execution, state, when, **detail):
        execution.update(state=state, updated_at=utc_text(when), **detail)
        new = not properties(conn, "DecisionExecution", execution["id"])
        _save(conn, "DecisionExecution", execution, create=new)
        if new:
            conn.execute("MATCH (a:DecisionApproval {id:$approval}), (e:DecisionExecution {id:$execution}) "
                         "CREATE (e)-[:EXECUTES_APPROVAL]->(a)", {"approval": approval["id"], "execution": execution["id"]})
        approval["state"] = state
        _save(conn, "DecisionApproval", approval)
        _event(conn, record, state, approval["founder"], when, reason=execution.get("reason"))
        return execution

    def _start_records(self, conn, identity, version):
        record = _record(conn, "DecisionProposal", identity)
        if not record or record["version"] != version or not record.get("approval_id"):
            raise Denied("approval_unavailable")
        approval = _record(conn, "DecisionApproval", record["approval_id"])
        execution = _record(conn, "DecisionExecution", record["execution_id"]) or {
            "id": record["execution_id"], "approval_id": approval["id"], "proposal_id": identity,
            "internal_receipts": [], "attempts": [], "state": "approved"}
        return record, approval, execution

    def _check(self, conn, record, approval, when, expected, *, check_coverage=True):
        if when >= datetime.fromisoformat(approval["expires_at"]):
            raise Denied("approval_expired")
        founder = self._current(approval["founder"], approval["founder_binding"], self.founders, when)
        proposal = _input(record)
        self._founder_scope(founder, proposal)
        origin = self._origin(proposal, founder, when)
        if (record["version"] != approval["proposal_version"] or record["operation_digest"] != approval["operation_digest"]
                or record["operation_digest"] != digest([operation_key(op) for op in proposal["input"].operations])
                or approval["operations"] != record["input"]["operations"]):
            raise Denied("approval_operation_changed")
        if capture(conn).fingerprint != expected:
            raise Denied("approval_state_changed")
        if check_coverage:
            relevant = assessment(conn, {o.target for o in proposal["input"].operations} | set(record["subjects"]), when)
            if not relevant["complete"]:
                raise Denied("approval_coverage_incomplete")
        return founder, origin, proposal

    @staticmethod
    def _check_policy(conn, founder, origin, operation, when, outcome):
        current = operation_guard(conn, founder, operation, when)
        if current.get("reason") or _policy_key(current) != _policy_key(outcome):
            raise Denied("current_policy_or_constraint_changed")
        if origin.id != founder.id:
            current = operation_guard(conn, origin, operation, when)
            if current.get("reason") or _policy_key(current) != _policy_key(outcome.get("origin_authority", current)):
                raise Denied("origin_policy_or_constraint_changed")
        return current

    def _begin(self, conn, identity, version, when, prepared):
        record, approval, execution = self._start_records(conn, identity, version)
        if record["state"] != "approved":
            return execution
        try:
            founder, origin, proposal = self._check(conn, record, approval, when, approval["graph_fingerprint"])
        except (Denied, SnapshotLimit) as error:
            return self._transition(conn, record, approval, execution,
                                    "expired" if str(error) == "approval_expired" else "stale", when, reason=str(error))
        roots = {op.target for op in proposal["input"].operations} | set(record["subjects"])
        before = assessment(conn, roots, when)
        if prepared:
            operation = proposal["input"].operations[-1]
            source = self.providers.select(operation, write=True)
            if properties(conn, "DecisionProviderPermit", operation_key(operation)):
                return self._transition(conn, record, approval, execution, "blocked", when,
                                        reason="exact_provider_permit_already_consumed")
            if not _phase_health(conn, source, when, self.providers.evidence_mode(source) == "simulated_provider")["complete"]:
                return self._transition(conn, record, approval, execution, "blocked", when,
                                        reason="provider_source_completeness_required")
        verified = []
        for index, operation in enumerate(proposal["input"].operations):
            self._check_policy(conn, founder, origin, operation, when, approval["policy_outcomes"][index])
            if isinstance(operation, EXTERNAL):
                if not prepared:
                    raise Denied("provider_preflight_required")
                break
            verified.append(apply_internal(conn, founder, operation, digest([execution["id"], index]), when,
                                           proposal["input"].conflicts))
        if verified:
            result = reconcile_neighborhood(conn, roots, verified[-1]["event_key"], when)
            differences = compare_findings(before, result)
            if not differences["complete"] or differences["regressions"]:
                raise Denied("post_execution_constraints_changed")
        execution["internal_receipts"] = verified
        execution["revalidation"] = {"at": utc_text(when), "result": "passed",
                                      "source_fingerprint": approval["graph_fingerprint"]}
        if not prepared:
            execution["outcome"] = "verified_success"
            execution["verification_basis"] = "durable_local_transaction"
            execution["final_conflicts"] = self._final_conflicts(conn, proposal)
            return self._transition(conn, record, approval, execution, "completed", when)
        execution["prepared_fingerprint"] = capture(conn).fingerprint
        return self._transition(conn, record, approval, execution, "prepared", when)

    @staticmethod
    def _final_conflicts(conn, proposal):
        return [finding for key in proposal["input"].conflicts
                for finding in conflicts.list_findings(conn, identity=key)["findings"]]

    def _claim(self, conn, identity, version, operation, preflight, when):
        record, approval, execution = self._start_records(conn, identity, version)
        if record["state"] != "prepared":
            return None
        try:
            founder, origin, _ = self._check(conn, record, approval, when, execution["prepared_fingerprint"])
            source = self.providers.select(operation, write=True)
            mode = self.providers.evidence_mode(source)
            completeness = _phase_health(conn, source, when, mode == "simulated_provider")
            if not completeness["complete"]:
                raise Denied("provider_source_completeness_required")
            self._check_policy(conn, founder, origin, operation, when, approval["policy_outcomes"][-1])
            if properties(conn, "DecisionProviderPermit", operation_key(operation)):
                raise Denied("exact_provider_permit_already_consumed")
        except (Denied, SnapshotLimit) as error:
            self._transition(conn, record, approval, execution,
                             "partially_completed" if execution["internal_receipts"] else "stale", when, reason=str(error))
            return None
        attempt = {"id": digest(["provider-attempt", execution["id"]]), "started_at": utc_text(when),
                   "provider_evidence": mode, "provider_request": {"kind": operation.kind,
                   "operation_digest": operation_key(operation)}, "preflight": preflight, "source_coverage": completeness}
        create_node(conn, "DecisionProviderPermit", {"id": operation_key(operation), "attempt": attempt["id"]})
        self._transition(conn, record, approval, execution, "dispatching", when, attempts=[attempt])
        return attempt

    def _blocked(self, conn, identity, version, state, reason, when):
        record, approval, execution = self._start_records(conn, identity, version)
        if record["state"] == "approved":
            return self._transition(conn, record, approval, execution, state, when, reason=reason,
                                    outcome="confirmed_failure" if state == "failed" else state)
        return execution

    def _execute(self, requested_by, identity, version):
        # The lock covers provider IO and recovery. Only the persisted attempt claim grants dispatch.
        with self._dispatch:
            record, approval, _ = self._read(self._start_records, identity, version)
            if record["state"] != "approved" or approval["founder"] != requested_by.id:
                return
            proposal = _input(record)
            operations = proposal["input"].operations
            external = operations[-1] if isinstance(operations[-1], EXTERNAL) else None
            prepared = None
            if external:
                try:
                    prepared = self.providers.prepare(external)
                except (Denied, ValueError, TypeError) as error:
                    reason = self.providers.safe_error(error)
                    self._write(lambda conn: self._blocked(conn, identity, version,
                        "blocked" if reason == "external_write_authorization_required" else "failed",
                        reason, self.clock()))
                    return
            try:
                outcome = self._write(lambda conn: self._begin(conn, identity, version, self.clock(), prepared))
            except (Denied, DomainOutcome, SnapshotLimit) as error:
                self._write(lambda conn: self._blocked(conn, identity, version, "stale", str(error), self.clock()))
                return
            if outcome["state"] != "prepared":
                return
            payload, preflight = prepared
            if isinstance(external, MilestoneTitle):
                # Recheck provider state after local preparation. Only the final GET-to-PATCH gap remains.
                try:
                    _, refreshed = self.providers.prepare(external)
                    if refreshed != preflight:
                        raise Denied("provider_precondition_changed")
                except (Denied, ValueError, TypeError) as error:
                    reason = self.providers.safe_error(error)
                    self._write(lambda conn: self._abort_prepared(conn, identity, version, reason))
                    return
            attempt = self._write(lambda conn: self._claim(conn, identity, version, external, preflight, self.clock()))
            if not attempt:
                return
            try:
                attempt["response"] = self.providers.dispatch(external, payload)
            except (Denied, ValueError, TypeError) as error:
                attempt["dispatch_error"] = self.providers.safe_error(error)
            self._write(lambda conn: self._record_attempt(conn, identity, version, attempt))
            self._verify(identity, version, external)

    def _record_attempt(self, conn, identity, version, attempt):
        record, approval, execution = self._start_records(conn, identity, version)
        if record["state"] != "dispatching" or execution["attempts"][0]["id"] != attempt["id"]:
            raise Denied("attempt_state_changed")
        return self._transition(conn, record, approval, execution, "awaiting_reconciliation", self.clock(),
                                attempts=[attempt])

    def _verify(self, identity, version, operation, *, reopen=False):
        record, approval, execution = self._read(self._start_records, identity, version)
        if not execution["attempts"] or record["state"] not in {
                "dispatching", "awaiting_reconciliation", "unknown", "partially_completed"}:
            return
        attempt = execution["attempts"][0]
        started = perf_counter()
        reconciliation_receipt = None
        try:
            verification, source, raw = self.providers.verify(operation, attempt, reopen=reopen)
            if raw:
                receipt = self.service.ingest(raw, source.authority)
                reconciliation_receipt = receipt.model_dump(mode="json")
                if receipt.status != "accepted" and receipt.original_status != "accepted":
                    raise Denied("provider_graph_reconciliation_pending")
        except (Denied, ValueError, TypeError) as error:
            verification = {"outcome": "unknown", "reason": self.providers.safe_error(error),
                            "independent_readback": False}
        # The provider receipt and graph projection can be recovered by repeating GET/ingest. No write retry.
        verification["latency_ms"] = round((perf_counter() - started) * 1000, 3)

        def commit(conn):
            current, approved, stored = self._start_records(conn, identity, version)
            if reconciliation_receipt and reconciliation_receipt["event_key"] and (
                    reconciliation_receipt["status"] == "accepted" or
                    reconciliation_receipt["original_status"] == "accepted"):
                result = reconcile_neighborhood(conn, set(current["subjects"]) | {operation.target},
                                                reconciliation_receipt["event_key"], self.clock())
                verification["graph_evaluation_complete"] = result["complete"]
            verified = verification["outcome"] == "verified_success"
            state = "completed" if verified else ("partially_completed" if stored["internal_receipts"] else "unknown")
            outcome = "verified_success" if verified else (
                "partially_verified_success" if stored["internal_receipts"] else "unknown")
            return self._transition(conn, current, approved, stored, state, self.clock(), verification=verification,
                                    outcome=outcome, reconciliation_receipt=reconciliation_receipt,
                                    final_conflicts=self._final_conflicts(conn, _input(current)))

        self._write(commit)

    def reconcile_execution(self, header, reference):
        founder = self._authenticate(header)
        with self._dispatch:
            record, approval, execution = self._read(self._start_records, reference.id, reference.version)
            proposal = _input(record)
            self._founder_scope(founder, proposal)
            if record["state"] == "prepared" and not execution["attempts"]:
                self._write(lambda conn: self._interrupt_prepared(conn, reference, founder))
            elif execution["attempts"]:
                self._verify(reference.id, reference.version, proposal["input"].operations[-1], reopen=True)
            elif record["state"] == "approved":
                self._execute(founder, reference.id, reference.version)
        return self.inspect(header, reference.id)

    def _abort_prepared(self, conn, identity, version, reason):
        record, approval, execution = self._start_records(conn, identity, version)
        if record["state"] == "prepared" and not execution["attempts"]:
            state = "partially_completed" if execution["internal_receipts"] else "stale"
            return self._transition(conn, record, approval, execution, state, self.clock(), reason=reason)
        return execution

    def _interrupt_prepared(self, conn, reference, founder):
        record, approval, execution = self._start_records(conn, reference.id, reference.version)
        if record["state"] == "prepared":
            self._transition(conn, record, approval, execution,
                             "partially_completed" if execution["internal_receipts"] else "failed",
                             self.clock(), reason="interrupted_before_dispatch_requires_new_approval")
