"""Fixed provider dispatch contracts. Only typed, locally permitted operations can run."""

from datetime import datetime

from .integrations.business import Gmail, GitHub
from .integrations.identity import Denied
from .resolution_contracts import Draft, MilestoneTitle
from .security import digest, redact


def operation_key(operation):
    return digest(operation.model_dump(mode="json"))


class ProviderBindings:
    def __init__(self, sources=(), permits=()):
        self.permits = frozenset(permits)
        self.sources = {}
        for source in sources:
            if type(source) not in {Gmail, GitHub} or type(source) in self.sources:
                raise ValueError("Provide at most one configured adapter for each supported provider")
            self.sources[type(source)] = source

    def select(self, operation, *, write):
        if not isinstance(operation, (Draft, MilestoneTitle)):
            raise Denied("provider_operation_unsupported")
        source = self.sources.get(Gmail if isinstance(operation, Draft) else GitHub)
        if not source or (write and operation_key(operation) not in self.permits):
            raise Denied("external_write_authorization_required")
        if isinstance(operation, Draft):
            if source.config.mailbox != operation.mailbox or operation.recipient not in source.config.allowed_recipients:
                raise Denied("provider_configuration_mismatch")
        else:
            config = source.config
            if (f"{config.owner}/{config.repo}".lower() != operation.repository.lower()
                    or config.repo_id != operation.repository_id or operation.milestone not in config.test_milestones
                    or config.milestone_entities.get(operation.milestone) != operation.target):
                raise Denied("provider_configuration_mismatch")
        if not source.config.enabled or not source.token or (write and not source.config.writes_enabled):
            raise Denied("external_write_authorization_required")
        return source

    @staticmethod
    def evidence_mode(source):
        return "simulated_provider" if source.http.transport is not None else "actual_provider"

    def prepare(self, operation):
        source = self.select(operation, write=True)
        if isinstance(operation, Draft):
            return source.prepare_test_draft(operation.recipient, operation.subject, operation.body), {
                "mailbox": operation.mailbox}
        before = source.prepare_test_milestone(operation.milestone, operation.title)
        expected = operation.expected_updated_at
        observed = datetime.fromisoformat(before.get("updated_at") or "")
        if (observed.utcoffset() is None or observed != expected or before.get("id") != operation.provider_milestone_id
                or before.get("title") != operation.expected_title or operation.title == before.get("title")):
            raise Denied("provider_precondition_changed")
        return None, {"provider_milestone_id": before["id"], "number": before["number"],
                      "title_digest": digest(before["title"]), "updated_at": observed.isoformat(),
                      "unchanged_fields_digest": digest([before.get("state"), before.get("due_on"),
                                                         before.get("description")])}

    def dispatch(self, operation, prepared):
        source = self.select(operation, write=True)
        if isinstance(operation, Draft):
            provider_id = source.dispatch_test_draft(prepared)
            if redact(provider_id) != provider_id or source.token == provider_id:
                raise Denied("provider_identifier_rejected")
            return {"provider_id": provider_id, "provider_acknowledged": True}
        response = source.dispatch_test_milestone(operation.milestone, operation.title)
        return {"provider_acknowledged": True, "response_identity_matches": (
            response.get("id") == operation.provider_milestone_id and response.get("number") == operation.milestone)}

    def verify(self, operation, attempt, *, reopen=False):
        source = self.select(operation, write=False)
        if isinstance(operation, Draft):
            identity = attempt.get("response", {}).get("provider_id")
            if not identity:
                raise Denied("draft_identity_unavailable_manual_review")
            if reopen:
                source.verify()
            result = source.readback_test_draft(identity, operation.recipient, operation.subject, operation.body)
            return ({**result, "outcome": "verified_success", "delivery": "unsent", "customer_agreement": "unestablished",
                     "content_digest": digest([operation.recipient, operation.subject, operation.body])}, source, None)
        if reopen:
            source.verify()
        retrieved = source.read_test_milestone(operation.milestone)
        if (retrieved.get("title") != operation.title or retrieved.get("number") != operation.milestone
                or retrieved.get("id") != operation.provider_milestone_id):
            raise Denied("milestone_readback_mismatch")
        unchanged = digest([retrieved.get("state"), retrieved.get("due_on"), retrieved.get("description")])
        if unchanged != attempt["preflight"]["unchanged_fields_digest"]:
            raise Denied("milestone_other_fields_changed_manual_review")
        observed = datetime.fromisoformat(retrieved.get("updated_at") or "")
        if observed.utcoffset() is None or observed < operation.expected_updated_at:
            raise Denied("milestone_readback_version_invalid")
        attributable = attempt.get("response", {}).get("response_identity_matches")
        # A readback can establish current state after an interruption, without proving which writer changed it.
        return ({"provider_id": operation.provider_milestone_id, "number": operation.milestone,
                 "title_digest": digest(operation.title), "independent_readback": True,
                 "release_or_deploy": "unestablished", "observed_version": observed.isoformat(),
                 "outcome": "verified_success" if attributable else "observed_expected_state_attribution_unknown"},
                source, source._event("milestone", retrieved))

    @staticmethod
    def safe_error(error):
        # Never retain remote bodies or raw exception strings.
        error_code = str(error)
        if isinstance(error, Denied) and 0 < len(error_code) < 70 and error_code.replace("_", "").isalnum():
            return error_code
        return "provider_contract_failure"
