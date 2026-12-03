"""Scoped official API adapters for Gmail and GitHub."""

import base64
import binascii
from datetime import UTC, datetime, timedelta
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
import json
import re
from typing import Annotated, Literal

from pydantic import Field, StringConstraints

from watchforge.models import Authority, Contract, Identifier
from watchforge.security import digest, redact

from .events import MAX_CONTENT_BYTES, activity_events, envelope, item
from .identity import Denied
from .provider_http import ProviderError, ProviderHTTP

MAX_PAGES = 8
EMAIL = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9.-]{1,190}$")]
GH_NAME = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$")]
SAFE_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$")


class GmailConfig(Contract):
    mailbox: EMAIL
    scope_id: Identifier
    allowed_recipients: frozenset[EMAIL] = frozenset()
    enabled: bool = False
    writes_enabled: bool = False


class GitHubConfig(Contract):
    owner: GH_NAME
    repo: GH_NAME
    repo_id: Annotated[int, Field(gt=0, strict=True)]
    scope_id: Identifier
    milestone_entities: dict[int, Identifier] = Field(default_factory=dict)
    test_milestones: frozenset[int] = frozenset()
    api_version: Literal["2022-11-28"] = "2022-11-28"
    enabled: bool = False
    writes_enabled: bool = False


def _identifier(value):
    if not isinstance(value, str) or not SAFE_ID.fullmatch(value):
        raise ProviderError("provider_invalid_record")
    return value


def _object(value):
    if not isinstance(value, dict):
        raise ProviderError("provider_invalid_response")
    return value


def _list(value):
    if not isinstance(value, list):
        raise ProviderError("provider_invalid_response")
    return value


def _text(value, maximum=48000):
    if not isinstance(value, str) or len(value) > maximum:
        raise ProviderError("provider_invalid_record")
    return value


def _authorized(config, token, write=False):
    if not config.enabled or not token:
        raise Denied("provider_not_authorized")
    if write and not config.writes_enabled:
        raise Denied("provider_writes_disabled")


def _authority(provider, scope, kinds):
    return Authority(provider + "-adapter", provider, scope, "observed_fact", frozenset(kinds),
                     runtime_id=provider)


class Gmail:
    def __init__(self, config: GmailConfig, token=None, *, transport=None):
        self.config, self.token = config, token
        self.authority = _authority("gmail", config.scope_id, {"activity.record"})
        self.http = ProviderHTTP("https://gmail.googleapis.com", token, transport=transport)

    def verify(self, *, write=False):
        _authorized(self.config, self.token, write)
        profile, _ = self.http.request("GET", "/gmail/v1/users/me/profile")
        profile = _object(profile)
        address = profile.get("emailAddress")
        if not isinstance(address, str) or address.lower() != self.config.mailbox.lower():
            raise Denied("mailbox_mismatch")
        return _identifier(profile.get("historyId"))

    def _pages(self, path, params):
        token = None
        used = set()
        for _ in range(MAX_PAGES):
            query = {**params, **({"pageToken": token} if token else {})}
            response, _ = self.http.request("GET", path, params=query, missing=True)
            if response is None:
                if token is not None:
                    raise Denied("provider_incomplete_page")
                return
            response = _object(response)
            yield response
            token = response.get("nextPageToken")
            if token is None:
                return
            _text(token, 512)
            if token in used:
                raise Denied("pagination_cycle")
            used.add(token)
        raise Denied("pagination_limit")

    def fetch(self, cursor):
        profile = self.verify()
        gap = None
        ids = set()
        latest = profile
        if cursor is not None:
            pages = list(self._pages("/gmail/v1/users/me/history", {
                "startHistoryId": _identifier(cursor), "maxResults": 50,
            }))
            if pages:
                for page in pages:
                    latest = _identifier(page.get("historyId", latest))
                    for entry in _list(page.get("history", [])):
                        entry = _object(entry)
                        for change in ("messagesAdded", "labelsAdded", "labelsRemoved"):
                            for action in _list(entry.get(change, [])):
                                ids.add(_identifier(_object(_object(action).get("message")).get("id")))
                        if entry.get("messagesDeleted"):
                            gap = "source_snapshot_gap"
            else:
                cursor = None
                gap = "history_expired"
        if cursor is None:
            pages = list(self._pages("/gmail/v1/users/me/messages", {"maxResults": 50}))
            if not pages:
                raise Denied("mailbox_unavailable")
            for page in pages:
                for message in _list(page.get("messages", [])):
                    ids.add(_identifier(_object(message).get("id")))
        output = []
        for message_id in sorted(ids):
            message, _ = self.http.request("GET", f"/gmail/v1/users/me/messages/{message_id}",
                                           params={"format": "raw"}, missing=True)
            if message is None:
                gap = gap or "source_snapshot_gap"
                continue
            try:
                output.extend(self._message(message_id, _object(message)))
            except (ValueError, TypeError, OverflowError, OSError, KeyError, Denied):
                # The journal holds this position. The cursor cannot pass invalid input.
                output.append(None)
        return output, latest, gap

    def _message(self, identity, response):
        if response.get("id") != identity:
            raise Denied("message_mismatch")
        thread = _identifier(response.get("threadId"))
        stamp = datetime.fromtimestamp(int(response["internalDate"]) / 1000, tz=UTC).isoformat()
        encoded = _text(response.get("raw"), 1_000_000)
        raw = base64.b64decode(encoded + "=" * (-len(encoded) % 4), altchars=b"-_", validate=True)
        if len(raw) > MAX_CONTENT_BYTES:
            raise Denied("message_exceeds_bound")
        message = BytesParser(policy=policy.default).parsebytes(raw)
        if message.defects:
            raise Denied("invalid_message_encoding")
        parts = []
        attachments = 0
        for part in message.walk():
            if part.is_multipart():
                continue
            if part.get_content_disposition() == "attachment" or part.get_content_type() not in {"text/plain", "text/html"}:
                attachments += 1
                continue
            text = part.get_content(errors="strict")
            if not isinstance(text, str):
                raise Denied("invalid_message_encoding")
            parts.append(part.get_content_type() + "\n" + text)
        labels = sorted(_identifier(label) for label in _list(response.get("labelIds", [])))
        proof = json.dumps({"message_id": identity, "thread_id": thread, "labels": labels,
                            "from": str(message.get("From", "")), "subject": str(message.get("Subject", "")),
                            "auto_submitted": str(message.get("Auto-Submitted", "")),
                            "in_reply_to": str(message.get("In-Reply-To", "")),
                            "attachment_parts_omitted": attachments, "bodies": parts}, ensure_ascii=False)
        # Gmail message IDs are immutable. Labels can change and earn a separate observation.
        key = digest([identity, thread, labels])
        return activity_events(self.authority, key, "Observed Gmail message in a dedicated mailbox",
                               stamp, proof, "message")

    def prepare_test_draft(self, recipient, subject, text):
        self.verify(write=True)
        if recipient not in self.config.allowed_recipients:
            raise Denied("recipient_denied")
        if not 1 <= len(subject) <= 120 or "\r" in subject or "\n" in subject or len(text) > 4096:
            raise Denied("invalid_test_draft")
        message = EmailMessage()
        message["From"], message["To"], message["Subject"] = self.config.mailbox, recipient, subject
        message.set_content(text)
        payload = base64.urlsafe_b64encode(message.as_bytes()).decode("ascii")
        return {"message": {"raw": payload}}

    def dispatch_test_draft(self, payload):
        _authorized(self.config, self.token, True)
        drafted, _ = self.http.request("POST", "/gmail/v1/users/me/drafts", payload=payload)
        return _identifier(_object(drafted).get("id"))

    def readback_test_draft(self, identity, recipient, subject, text):
        identity = _identifier(identity)
        evidence, _ = self.http.request("GET", f"/gmail/v1/users/me/drafts/{identity}", params={"format": "raw"})
        evidence = _object(evidence)
        actual = _text(_object(evidence.get("message")).get("raw"), 20000)
        try:
            raw = base64.b64decode(actual + "=" * (-len(actual) % 4), altchars=b"-_", validate=True)
            readback = BytesParser(policy=policy.default).parsebytes(raw)
            # MIME adds a final newline when the content does not already have one.
            normalized = text.replace("\r\n", "\n").replace("\r", "\n")
            expected = normalized if normalized.endswith("\n") else normalized + "\n"
            verified = (evidence.get("id") == identity and not readback.defects and
                        readback.get_content_type() == "text/plain" and
                        len(readback.get_all("To", [])) == 1 and str(readback["To"]) == recipient and
                        len(readback.get_all("Subject", [])) == 1 and str(readback["Subject"]) == subject and
                        str(readback["From"]) == self.config.mailbox and
                        not readback.get_all("Cc") and not readback.get_all("Bcc") and
                        readback.get_content().replace("\r\n", "\n") == expected)
        except (binascii.Error, ValueError, TypeError):
            verified = False
        if not verified:
            raise Denied("draft_readback_mismatch")
        return {"operation": "create_test_draft", "provider_id": identity, "independent_readback": True}

    def create_test_draft(self, recipient, subject, text):
        payload = self.prepare_test_draft(recipient, subject, text)
        identity = self.dispatch_test_draft(payload)
        return self.readback_test_draft(identity, recipient, subject, text)


class GitHub:
    def __init__(self, config: GitHubConfig, token=None, *, transport=None):
        self.config, self.token = config, token
        self.authority = _authority("github", config.scope_id, {"activity.record", "entity.revise"})
        self.path = f"/repos/{config.owner}/{config.repo}"
        self.http = ProviderHTTP("https://api.github.com", token, transport=transport,
                                 accept="application/vnd.github+json",
                                 headers={"X-GitHub-Api-Version": config.api_version})

    def verify(self, *, write=False):
        _authorized(self.config, self.token, write)
        repo, _ = self.http.request("GET", self.path)
        repo = _object(repo)
        if (repo.get("id") != self.config.repo_id or
                str(repo.get("full_name", "")).lower() != f"{self.config.owner}/{self.config.repo}".lower()):
            raise Denied("repository_mismatch")

    def _pages(self, suffix, params):
        for page in range(1, MAX_PAGES + 1):
            found, headers = self.http.request("GET", self.path + suffix,
                                               params={**params, "per_page": 50, "page": page})
            yield from _list(found)
            if 'rel="next"' not in headers.get("link", ""):
                return
        raise Denied("pagination_limit")

    def fetch(self, cursor):
        self.verify()
        begin = datetime.now(UTC) - timedelta(seconds=30)
        try:
            since = (datetime.fromisoformat(cursor) - timedelta(minutes=5)).isoformat() if cursor else None
        except ValueError:
            raise Denied("invalid_provider_cursor") from None
        events = []
        gap = None
        for kind, path, params in [
            ("milestone", "/milestones", {"state": "all"}),
            ("issue", "/issues", {"state": "all", **({"since": since} if since else {})}),
            ("release", "/releases", {}),
        ]:
            for resource in self._pages(path, params):
                try:
                    resource = _object(resource)
                    if kind == "issue" and "pull_request" in resource:
                        number = self._positive(resource.get("number"))
                        pull, _ = self.http.request("GET", self.path + f"/pulls/{number}", missing=True)
                        if pull is None:
                            gap = "source_snapshot_gap"
                            continue
                        events.append(self._event("pull", _object(pull)))
                    else:
                        events.append(self._event(kind, resource))
                except ProviderError as error:
                    if error.retry_after or str(error) != "provider_invalid_record":
                        raise
                    events.append(None)
                except (ValueError, TypeError, OverflowError, KeyError):
                    events.append(None)
        return events, begin.isoformat(), gap

    @staticmethod
    def _positive(value):
        if type(value) is not int or not 0 < value < 2**63:
            raise ProviderError("provider_invalid_record")
        return value

    def _event(self, kind, resource):
        provider_id = self._positive(resource.get("id"))
        number = self._positive(resource.get("number")) if kind != "release" else None
        updated = resource.get("updated_at") or resource.get("published_at") or resource.get("created_at")
        observed = datetime.fromisoformat(_text(updated, 64)).astimezone(UTC)
        revision = int(observed.timestamp() * 1_000_000)
        title = _text(resource.get("title", resource.get("name")) or "Untitled provider record", 4000)
        state = _text(resource.get("state", "published" if resource.get("published_at") else "recorded"), 64)
        fields = {"repository_id": self.config.repo_id, "resource_kind": kind, "id": provider_id,
                  "number": number, "status": state, "title": title, "updated_at": observed.isoformat()}
        for key in ("description", "body", "due_on", "closed_at", "merged_at", "published_at", "tag_name"):
            if key in resource and resource[key] is not None:
                fields[key] = redact(_text(resource[key], 16000))
        content = json.dumps(fields, sort_keys=True, ensure_ascii=False)
        key = digest([self.config.repo_id, kind, provider_id, revision, redact(content)])
        record = f"github-{self.config.repo_id}-{kind}-{provider_id}"
        related = self.config.milestone_entities.get(number) if kind == "milestone" else None
        if kind == "milestone":
            payload = {"kind": "entity.revise", "entity_id": related or record, "entity_kind": "Milestone",
                       "title": title[:200], "status": state, "due_at": resource.get("due_on"),
                       "available_at": resource.get("due_on") if related else None}
        else:
            payload = {"kind": "activity.record", "summary": f"Observed GitHub {kind} state"}
        return envelope(self.authority, key, payload, observed.isoformat(), source_record_id=record,
                        source_revision=max(1, revision), evidence=[item(f"github:{record}", content)])

    def prepare_test_milestone(self, number, title):
        self.verify(write=True)
        number = self._positive(number)
        if number not in self.config.test_milestones or not re.fullmatch(r"WatchForge test [A-Za-z0-9 ._-]{1,70}", title):
            raise Denied("test_milestone_denied")
        before = self.read_test_milestone(number)
        if before.get("number") != number or not str(before.get("title", "")).startswith("WatchForge test "):
            raise Denied("test_milestone_denied")
        return before

    def dispatch_test_milestone(self, number, title):
        _authorized(self.config, self.token, True)
        if self._positive(number) not in self.config.test_milestones or not re.fullmatch(
                r"WatchForge test [A-Za-z0-9 ._-]{1,70}", title):
            raise Denied("test_milestone_denied")
        response, _ = self.http.request("PATCH", self.path + f"/milestones/{number}", payload={"title": title})
        return _object(response)

    def read_test_milestone(self, number):
        if self._positive(number) not in self.config.test_milestones:
            raise Denied("test_milestone_denied")
        current, _ = self.http.request("GET", self.path + f"/milestones/{number}")
        return _object(current)

    def update_test_milestone(self, number, title):
        before = self.prepare_test_milestone(number, title)
        self.dispatch_test_milestone(number, title)
        verified = self.read_test_milestone(number)
        if verified.get("title") != title or verified.get("number") != number or verified.get("id") != before.get("id"):
            raise Denied("milestone_readback_mismatch")
        return {"operation": "update_test_milestone", "provider_id": before["id"], "number": number,
                "independent_readback": True}


def load_sources(path):
    """Load owner configuration without credential discovery."""
    import os
    import stat

    try:
        descriptor = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | os.O_NONBLOCK)
        with os.fdopen(descriptor, "rb") as file:
            info = os.fstat(file.fileno())
            if not stat.S_ISREG(info.st_mode) or (os.name == "posix" and
                    (info.st_uid != os.getuid() or info.st_mode & 0o077)):
                raise ValueError
            raw = file.read(131073)
        if len(raw) > 131072:
            raise ValueError
        config = _object(json.loads(raw))
        if not set(config) <= {"gmail", "github"}:
            raise ValueError
        known = {"gmail": (Gmail, GmailConfig, "WF_TEST_GMAIL_TOKEN"),
                 "github": (GitHub, GitHubConfig, "WF_TEST_GITHUB_TOKEN")}
        adapters = []
        for name, values in config.items():
            adapter, model, env = known[name]
            rules = model.model_validate(values)
            token = os.environ.get(env)
            if rules.enabled:
                if not token:
                    raise ValueError
                adapters.append(adapter(rules, token))
        return tuple(adapters)
    except (ValueError, OSError, Denied):
        raise ValueError("Invalid or incomplete authorized provider configuration") from None
