"""Independent OAuth for the reviewed Wispr resource and issuer."""

from contextlib import asynccontextmanager, contextmanager
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
import secrets
import stat
from threading import Event, Lock, Thread
from time import time
from urllib.parse import parse_qs, urlencode, urlsplit
import webbrowser

import anyio
import httpx
from mcp.client.auth.oauth2 import PKCEParameters
from mcp.client.auth.utils import extract_resource_metadata_from_www_auth
from mcp.shared.auth import OAuthClientInformationFull, OAuthClientMetadata, OAuthMetadata, OAuthToken, ProtectedResourceMetadata
from pydantic import ValidationError

from .identity import Denied
from .mcp_client import DestinationTransport, PinnedTLSTransport, public_address

RESOURCE = "https://api.wisprflow.ai/connect/mcp"
ISSUER = "https://mcp-auth.wisprflow.com"
RESOURCE_METADATA = (
    "https://api.wisprflow.ai/.well-known/oauth-protected-resource",
    "https://api.wisprflow.ai/.well-known/oauth-protected-resource/connect/mcp",
)
METADATA = ISSUER + "/.well-known/oauth-authorization-server"
AUTHORIZE = ISSUER + "/oauth2/authorize"
REGISTER = ISSUER + "/oauth2/register"
TOKEN = ISSUER + "/oauth2/token"
REVOKE = ISSUER + "/oauth2/revoke"
CALLBACK_PORT = 8766
CALLBACK_PATH = "/oauth/wispr/callback"
CALLBACK = f"http://127.0.0.1:{CALLBACK_PORT}{CALLBACK_PATH}"
LOGIN_ROUTES = frozenset({("POST", RESOURCE), ("GET", METADATA), ("POST", REGISTER), ("POST", TOKEN),
                          *(("GET", url) for url in RESOURCE_METADATA)})
SESSION_ROUTES = frozenset((method, RESOURCE) for method in ("POST", "GET", "DELETE"))
TOKEN_CHARS = re.compile(r"[A-Za-z0-9._~+/=-]{1,8192}")
SAFE_ERROR = frozenset({"access_denied", "invalid_request", "invalid_client", "invalid_client_metadata",
                        "invalid_redirect_uri", "invalid_grant", "invalid_scope", "unauthorized_client",
                        "unsupported_grant_type", "server_error", "temporarily_unavailable"})
STATE_FILE = "wispr-oauth.json"
MAX_STATE = 32768


def _private(fd, kind):
    info = os.fstat(fd)
    if not kind(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        os.close(fd)
        raise Denied("wispr_credential_permissions")
    return fd


@dataclass(frozen=True)
class Grant:
    account: str
    client_id: str = field(repr=False)
    scopes: tuple[str, ...]
    token: OAuthToken | None = field(default=None, repr=False)
    expires_at: float | None = None

    def health(self):
        if self.token is None:
            state = "registered"
        elif self.expires_at <= time() + 30:
            state = "expired"
        else:
            state = "grant_present"
        return {"state": state, "expires_at": datetime.fromtimestamp(self.expires_at, UTC).isoformat()
                if self.expires_at else None}


def _valid_token(token, scopes):
    if (not TOKEN_CHARS.fullmatch(token.access_token)
            or token.refresh_token is not None and not TOKEN_CHARS.fullmatch(token.refresh_token)
            or token.scope is not None and not set(token.scope.split()).issubset(scopes)
            or "offline_access" not in scopes and token.refresh_token is not None):
        raise Denied("wispr_token_binding_refused")
    return token


@contextmanager
def credential_store(directory):
    import fcntl

    try:
        flags = os.O_NOFOLLOW | os.O_NONBLOCK
        fd = _private(os.open(directory, os.O_RDONLY | os.O_DIRECTORY | flags), stat.S_ISDIR)
    except OSError:
        raise Denied("wispr_private_directory_required") from None
    try:
        lock = _private(os.open("wispr.lock", os.O_RDWR | os.O_CREAT | flags, 0o600, dir_fd=fd), stat.S_ISREG)
        with os.fdopen(lock, "rb") as handle:
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise Denied("wispr_credentials_in_use") from None
            yield CredentialStore(fd, flags)
    except OSError:
        raise Denied("wispr_credential_io_failed") from None
    finally:
        os.close(fd)


class CredentialStore:
    def __init__(self, directory, flags):
        self.directory = directory
        self.flags = flags

    def read(self, name):
        try:
            fd = os.open(name, os.O_RDONLY | self.flags, dir_fd=self.directory)
        except FileNotFoundError:
            return None
        with os.fdopen(_private(fd, stat.S_ISREG), "rb") as handle:
            raw = handle.read(MAX_STATE + 1)
        if len(raw) > MAX_STATE:
            raise Denied("wispr_private_file_too_large")
        return raw

    def load(self, account):
        raw = self.read(STATE_FILE)
        if raw is None:
            return None
        try:
            data = json.loads(raw)
            if (data["binding"] != [ISSUER, RESOURCE, CALLBACK, account]
                    or not TOKEN_CHARS.fullmatch(data["client_id"])
                    or data["scopes"] not in (["openid"], ["openid", "offline_access"])):
                raise ValueError
            token = OAuthToken.model_validate(data["token"]) if data["token"] else None
            expiry = data["expires_at"]
            if (token is None and expiry is not None or token is not None
                    and (type(expiry) not in (float, int) or not 0 < expiry < 253402300799)):
                raise ValueError
            return Grant(account, data["client_id"], tuple(data["scopes"]),
                         _valid_token(token, data["scopes"]) if token else None, expiry)
        except (ValueError, KeyError, TypeError, RecursionError):
            raise Denied("wispr_credential_binding_invalid") from None

    def save(self, grant):
        raw = json.dumps({"binding": [ISSUER, RESOURCE, CALLBACK, grant.account], "client_id": grant.client_id,
                          "scopes": grant.scopes, "token": grant.token.model_dump() if grant.token else None,
                          "expires_at": grant.expires_at}).encode()
        if len(raw) > MAX_STATE:
            raise Denied("wispr_credential_too_large")
        name = ".wispr-" + secrets.token_hex(16)
        fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | self.flags, 0o600, dir_fd=self.directory)
        try:
            with os.fdopen(fd, "wb") as handle:
                handle.write(raw)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(name, STATE_FILE, src_dir_fd=self.directory, dst_dir_fd=self.directory)
        finally:
            self.remove(name)

    def remove(self, name=STATE_FILE):
        try:
            os.unlink(name, dir_fd=self.directory)
        except FileNotFoundError:
            pass


class WisprTransport(httpx.AsyncBaseTransport):
    """The SDK and OAuth requests can reach only the exact routes for this operation."""

    def __init__(self, routes, test_transport=None):
        self.routes = routes
        self.test_transport = test_transport
        self.transports = {}
        self.lock = anyio.Lock()

    async def handle_async_request(self, request):
        route = (request.method, str(request.url))
        if route not in self.routes or ("authorization" in request.headers and route[1] != RESOURCE):
            raise Denied("wispr_destination_denied")
        downstream = self.test_transport
        if downstream is None:
            async with self.lock:
                host = request.url.host
                if host not in self.transports:
                    self.transports[host] = PinnedTLSTransport(request.url, await public_address(host))
                downstream = self.transports[host]
        response = await DestinationTransport(request.url, downstream).handle_async_request(request)
        if 300 <= response.status_code < 400:
            await response.aclose()
            raise Denied("wispr_redirect_denied")
        return response

    async def aclose(self):
        for transport in self.transports.values():
            await transport.aclose()


@asynccontextmanager
async def wispr_http(routes, test_transport=None, **headers):
    async with httpx.AsyncClient(transport=WisprTransport(routes, test_transport), timeout=5,
                                 follow_redirects=False, trust_env=False,
                                 headers={"Accept-Encoding": "identity", **headers}) as client:
        yield client


def _result(response, operation, statuses=(200,)):
    try:
        data = response.json()
    except (ValueError, RecursionError):
        data = None
    if response.status_code not in statuses:
        error = data.get("error") if isinstance(data, dict) else None
        detail = error if isinstance(error, str) and error in SAFE_ERROR else "unclassified"
        raise Denied(f"wispr_{operation}_http_{response.status_code}_{detail}")
    if not isinstance(data, dict):
        raise Denied(f"wispr_{operation}_invalid_response")
    return data


def _parse(model, data, code):
    try:
        return model.model_validate(data)
    except ValidationError:
        raise Denied(code) from None


async def _discover(http, scopes):
    challenge = await http.post(RESOURCE, headers={"Accept": "application/json, text/event-stream"}, json={
        "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": {"protocolVersion": "2025-11-25", "capabilities": {},
                   "clientInfo": {"name": "Oculet", "version": "0.1.0"}},
    })
    advertised = extract_resource_metadata_from_www_auth(challenge)
    if challenge.status_code != 401 or advertised not in RESOURCE_METADATA:
        raise Denied("wispr_unexpected_oauth_challenge")
    resource = _parse(ProtectedResourceMetadata, _result(await http.get(advertised), "resource_metadata"),
                      "wispr_invalid_resource_metadata")
    if (str(resource.resource) != RESOURCE
            or [str(url).rstrip("/") for url in resource.authorization_servers] != [ISSUER]
            or not set(scopes).issubset(resource.scopes_supported or [])):
        raise Denied("wispr_resource_binding_changed")
    metadata = _parse(OAuthMetadata, _result(await http.get(METADATA), "issuer_metadata"),
                      "wispr_invalid_issuer_metadata")
    if (str(metadata.issuer).rstrip("/") != ISSUER or str(metadata.authorization_endpoint) != AUTHORIZE
            or str(metadata.registration_endpoint) != REGISTER or str(metadata.token_endpoint) != TOKEN
            or "S256" not in (metadata.code_challenge_methods_supported or [])
            or "none" not in (metadata.token_endpoint_auth_methods_supported or [])
            or "code" not in metadata.response_types_supported
            or "authorization_code" not in (metadata.grant_types_supported or [])
            or "offline_access" in scopes and "refresh_token" not in (metadata.grant_types_supported or [])):
        raise Denied("wispr_issuer_binding_changed")


class Callback:
    def __init__(self, state, port=CALLBACK_PORT):
        self.state = state
        self.port = port
        self.ready = Event()
        self.lock = Lock()
        self.code = None

    def receive(self, host, path):
        if host != f"127.0.0.1:{self.port}" or len(path) > 8192:
            return 400
        parsed = urlsplit(path)
        if parsed.scheme or parsed.netloc or parsed.fragment or parsed.path != CALLBACK_PATH:
            return 404
        fields = parse_qs(parsed.query, keep_blank_values=True, max_num_fields=12)
        states = fields.get("state", [])
        if len(states) != 1 or not states[0].isascii() or not secrets.compare_digest(states[0], self.state):
            return 400
        if "iss" in fields and fields["iss"] != [ISSUER]:
            return 400
        codes, errors = fields.get("code", []), fields.get("error", [])
        if len(codes) == 1 and not errors and TOKEN_CHARS.fullmatch(codes[0]):
            code = codes[0]
        elif len(errors) == 1 and not codes:
            code = None
        else:
            return 400
        with self.lock:
            if self.ready.is_set():
                return 409
            self.code = code
            self.ready.set()
        return 200


async def browser_code(url, state):
    callback = Callback(state)

    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            self.request.settimeout(5)
            super().setup()

        def log_message(self, *_):
            return

        def do_GET(self):
            hosts = self.headers.get_all("Host", [])
            try:
                result = callback.receive(hosts[0] if len(hosts) == 1 else "", self.path)
            except ValueError:
                result = 400
            content = b"Return to Oculet to see the result." if result == 200 else b"Invalid callback."
            self.send_response(result)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.end_headers()
            self.wfile.write(content)

    try:
        server = ThreadingHTTPServer(("127.0.0.1", CALLBACK_PORT), Handler)
    except OSError:
        raise Denied("wispr_callback_port_unavailable") from None
    # Suppress socket exception output as well as request logging.
    server.handle_error = lambda *_: None
    loop = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True)
    loop.start()
    try:
        try:
            opened = await anyio.to_thread.run_sync(webbrowser.open, url)
        except webbrowser.Error:
            opened = False
        if not opened:
            raise Denied("wispr_browser_unavailable")
        if not await anyio.to_thread.run_sync(callback.ready.wait, 300):
            raise Denied("wispr_callback_timeout")
        if callback.code is None:
            raise Denied("wispr_consent_declined")
        return callback.code
    finally:
        server.shutdown()
        server.server_close()
        loop.join()


async def _exchange(http, grant, parameters, operation):
    raw = _result(await http.post(TOKEN, data={**parameters, "client_id": grant.client_id,
                                               "resource": RESOURCE}), operation)
    token = _parse(OAuthToken, raw, "wispr_invalid_token_response")
    if not token.expires_in or not 0 < token.expires_in < 253402300799 - time():
        raise Denied("wispr_token_expiry_missing")
    _valid_token(token, grant.scopes)
    if operation == "refresh" and token.refresh_token is None:
        token = token.model_copy(update={"refresh_token": grant.token.refresh_token})
    return Grant(grant.account, grant.client_id, grant.scopes, token, time() + token.expires_in)


async def login(store, account, *, offline=False, browser=browser_code, transport=None):
    scopes = ("openid", "offline_access") if offline else ("openid",)
    grant = store.load(account)
    if grant and grant.scopes != scopes:
        raise Denied("wispr_registered_scope_differs")
    with anyio.fail_after(330):
        async with wispr_http(LOGIN_ROUTES, transport) as http:
            await _discover(http, scopes)
            if grant is None:
                client = OAuthClientMetadata(redirect_uris=[CALLBACK], client_name="Oculet",
                                             token_endpoint_auth_method="none", scope=" ".join(scopes),
                                             grant_types=["authorization_code", "refresh_token"] if offline
                                             else ["authorization_code"])
                raw = _result(await http.post(REGISTER, json={
                    **client.model_dump(mode="json", exclude_none=True), "application_type": "native",
                }), "registration", (200, 201))
                info = _parse(OAuthClientInformationFull, raw, "wispr_invalid_registration")
                if (not info.client_id or not TOKEN_CHARS.fullmatch(info.client_id)
                        or [str(uri) for uri in info.redirect_uris or []] != [CALLBACK]
                        or info.token_endpoint_auth_method != "none"
                        or info.scope is not None and set(info.scope.split()) != set(scopes)):
                    raise Denied("wispr_registration_binding_refused")
                grant = Grant(account, info.client_id, scopes)
                store.save(grant)
            pkce = PKCEParameters.generate()
            state = secrets.token_urlsafe(32)
            url = AUTHORIZE + "?" + urlencode({
                "response_type": "code", "client_id": grant.client_id, "redirect_uri": CALLBACK,
                "scope": " ".join(scopes), "resource": RESOURCE, "state": state,
                "code_challenge": pkce.code_challenge, "code_challenge_method": "S256",
            })
            code = await browser(url, state)
            grant = await _exchange(http, grant, {"grant_type": "authorization_code", "code": code,
                                                 "redirect_uri": CALLBACK, "code_verifier": pkce.code_verifier},
                                    "token_exchange")
            store.save(grant)
    return grant


async def access(store, account, allow_refresh, *, transport=None):
    grant = store.load(account)
    if grant is None or grant.token is None:
        raise Denied("wispr_authorization_required")
    if grant.expires_at <= time() + 30:
        if not allow_refresh or not grant.token.refresh_token:
            raise Denied("wispr_token_expired")
        try:
            with anyio.fail_after(12):
                async with wispr_http({("POST", TOKEN)}, transport) as http:
                    grant = await _exchange(http, grant, {"grant_type": "refresh_token",
                                                         "refresh_token": grant.token.refresh_token}, "refresh")
        except Denied as error:
            if str(error).endswith("_invalid_grant"):
                store.save(replace(grant, token=None, expires_at=None))
            raise
        store.save(grant)
    return grant.token.access_token


async def disconnect(store, account, revoke, *, transport=None):
    grant = store.load(account)
    revoke_status = "not_requested"
    try:
        if revoke and grant and grant.token:
            tokens = {"access_token": grant.token.access_token, "refresh_token": grant.token.refresh_token}
            with anyio.fail_after(16):
                async with wispr_http({("POST", REVOKE)}, transport) as http:
                    statuses = []
                    for kind, token in tokens.items():
                        if token:
                            response = await http.post(REVOKE, data={"token": token, "token_type_hint": kind,
                                                                     "client_id": grant.client_id})
                            statuses.append(response.status_code in (200, 204))
                    revoke_status = "acknowledged" if all(statuses) else "unconfirmed"
    except (OSError, httpx.HTTPError, Denied, TimeoutError):
        revoke_status = "unconfirmed"
    finally:
        store.remove()
    return {"state": "disconnected", "provider_revocation": revoke_status}
