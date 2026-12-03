"""Bounded outbound MCP client for approved loopback endpoints and fixed remote providers."""

from datetime import UTC, datetime, timedelta
from ipaddress import IPv6Address, IPv6Network, ip_address
import socket
from typing import Annotated, Literal

import anyio
import httpx
from jsonschema import Draft202012Validator
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from pydantic import AwareDatetime, Field, StringConstraints
from referencing import Registry

from watchforge.models import Authority, Contract, Identifier
from watchforge.security import canonical

from .events import accepted, activity_events
from .identity import Denied

MAX_WIRE_BYTES = 262144
VIKTOR_MCP = "https://api.viktor.com/mcp"
REMOTE_TOOLS = {"viktor": frozenset({"get_run"})}
IPV6_TRANSLATION = (IPv6Network("64:ff9b::/96"), IPv6Network("64:ff9b:1::/48"))


class ObservationResult(Contract):
    observation_id: Identifier
    occurred_at: AwareDatetime
    content: Annotated[str, StringConstraints(max_length=96000)]


class MCPDestination(Contract):
    url: str
    transport: Literal["streamable_http"] = "streamable_http"
    allowed_tools: dict[Identifier, dict]
    provider: Literal["viktor"] | None = None
    timeout_seconds: Annotated[float, Field(gt=0, le=30)] = 5.0


def endpoint(url, provider=None):
    if provider is not None:
        if provider == "viktor" and url == VIKTOR_MCP:
            return httpx.URL(url)
        raise Denied("destination_denied")
    parsed = httpx.URL(url)
    if (parsed.scheme != "http" or parsed.host != "127.0.0.1" or not parsed.port or
            parsed.userinfo or parsed.fragment or parsed.query or parsed.path != "/mcp"):
        raise Denied("destination_denied")
    return parsed


async def public_address(host):
    records = await anyio.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    if not records or len(records) > 32:
        raise Denied("destination_resolution_denied")
    addresses = [ip_address(record[4][0]) for record in records]
    if any(not address.is_global or address.is_multicast or address.is_reserved
           or isinstance(address, IPv6Address) and (address.ipv4_mapped or address.scope_id or
               address.sixtofour or address.teredo or any(address in prefix for prefix in IPV6_TRANSLATION))
           for address in addresses):
        raise Denied("destination_resolution_denied")
    # Prefer IPv4 where offered. The selected number is used directly, so the connector
    # cannot resolve a different destination between validation and the socket connection.
    return str(min(addresses, key=lambda address: (address.version, int(address))))


class PinnedTLSTransport(httpx.AsyncBaseTransport):
    def __init__(self, target, address):
        self.address = address
        self.host = target.host
        self.transport = httpx.AsyncHTTPTransport(verify=True, trust_env=False, retries=0)

    async def handle_async_request(self, request):
        rewritten = httpx.Request(
            request.method, request.url.copy_with(host=self.address),
            headers={**dict(request.headers), "host": self.host}, stream=request.stream,
            extensions={**request.extensions, "sni_hostname": self.host},
        )
        return await self.transport.handle_async_request(rewritten)

    async def aclose(self):
        await self.transport.aclose()


class BoundedStream(httpx.AsyncByteStream):
    def __init__(self, source):
        self.source = source

    async def __aiter__(self):
        received = 0
        async for chunk in self.source:
            received += len(chunk)
            if received > MAX_WIRE_BYTES:
                raise Denied("provider_output_too_large")
            yield chunk

    async def aclose(self):
        await self.source.aclose()


class DestinationTransport(httpx.AsyncBaseTransport):
    def __init__(self, target, transport=None, *, remote=False):
        self.remote = remote
        self.target = target
        self.transport = transport or httpx.AsyncHTTPTransport(retries=0)

    async def handle_async_request(self, request):
        if request.url != self.target:
            raise Denied("destination_denied")
        response = await self.transport.handle_async_request(request)
        if self.remote and response.status_code >= 300:
            await response.aclose()
            code = {401: "provider_authentication_required", 403: "provider_permission_denied",
                    429: "provider_rate_limited"}.get(response.status_code)
            raise Denied(code or ("provider_redirect_denied" if response.is_redirect else "provider_unavailable"))
        if response.headers.get("content-encoding", "identity").lower() != "identity":
            await response.aclose()
            raise Denied("unexpected_content_encoding")
        if response.is_stream_consumed:
            if len(response.content) > MAX_WIRE_BYTES:
                raise Denied("provider_output_too_large")
        else:
            response.stream = BoundedStream(response.stream)
        return response

    async def aclose(self):
        await self.transport.aclose()


class OutboundMCP:
    def __init__(self, destination: MCPDestination, token=None, *, transport=None):
        self.target = endpoint(destination.url, destination.provider)
        if destination.provider and not destination.allowed_tools.keys() <= REMOTE_TOOLS[destination.provider]:
            raise Denied("tool_denied")
        self.settings = destination
        self.token = token
        self.transport = transport
        self.state = "configured_unverified"
        self.last_success = None
        self.last_error = None
        self.tool_manifest = None
        for request in destination.allowed_tools.values():
            Draft202012Validator.check_schema(request)

    def health(self):
        stale = self.last_success and datetime.now(UTC) - self.last_success > timedelta(minutes=5)
        return {"state": "stale" if stale and self.state == "authenticated" else self.state,
                "transport": self.settings.transport, "last_success": (
                    self.last_success.isoformat() if self.last_success else None),
                "last_error": self.last_error, "discovered_tools": (
                    sorted(self.tool_manifest) if self.tool_manifest else [])}

    async def run(self, tool=None, arguments=None, *, decode=None):
        if tool is not None:
            if self.settings.provider and not self.token:
                raise Denied("provider_authentication_required")
            if tool not in self.settings.allowed_tools:
                raise Denied("tool_denied")
            if not Draft202012Validator(self.settings.allowed_tools[tool]).is_valid(arguments):
                raise Denied("invalid_arguments")
            if len(canonical(arguments).encode()) > 16384:
                raise Denied("invalid_arguments")
        headers = {"Accept-Encoding": "identity"}
        if self.token:
            headers["Authorization"] = "Bearer " + self.token
        try:
            with anyio.fail_after(self.settings.timeout_seconds):
                remote = self.settings.provider is not None
                downstream = self.transport
                if remote and downstream is None:
                    downstream = PinnedTLSTransport(self.target, await public_address(self.target.host))
                transport = DestinationTransport(self.target, downstream, remote=remote)
                async with httpx.AsyncClient(headers=headers, transport=transport, follow_redirects=False,
                                             trust_env=False, timeout=self.settings.timeout_seconds) as http:
                    async with streamable_http_client(str(self.target), http_client=http) as channel:
                        async with ClientSession(channel[0], channel[1]) as session:
                            info = await session.initialize()
                            tools = await session.list_tools()
                            manifest = {entry.name: entry.inputSchema for entry in tools.tools}
                            if tools.nextCursor or len(manifest) > 64 or len(manifest) != len(tools.tools):
                                raise Denied("discovery_exceeds_bound")
                            resources = []
                            if info.capabilities.resources and not remote:
                                page = await session.list_resources()
                                if page.nextCursor or len(page.resources) > 64:
                                    raise Denied("discovery_exceeds_bound")
                                resources = [str(resource.uri) for resource in page.resources]
                            data = {"tools": sorted(manifest), "resources": resources,
                                    "capability_changed": self.tool_manifest is not None and self.tool_manifest != manifest}
                            if data["capability_changed"] and tool is not None:
                                raise Denied("capability_changed")
                            if self.tool_manifest is None:
                                self.tool_manifest = manifest
                            if tool is not None:
                                if tool not in manifest or not Draft202012Validator(manifest[tool], registry=Registry()).is_valid(arguments):
                                    raise Denied("capability_changed")
                                result = await session.call_tool(tool, arguments)
                                if result.isError:
                                    raise Denied("provider_tool_error")
                                if decode is not None:
                                    data["observation"] = decode(result)
                                elif result.structuredContent is not None:
                                    data["observation"] = ObservationResult.model_validate(result.structuredContent)
                                else:
                                    raise Denied("provider_tool_error")
        except TimeoutError:
            self.state, self.last_error = "degraded", "provider_timeout"
            raise Denied(self.last_error) from None
        except Exception as error:
            # MCP uses task groups, which wrap errors during stream cleanup.
            def reasons(err):
                if isinstance(err, BaseExceptionGroup):
                    return [code for child in err.exceptions for code in reasons(child)]
                return [str(err)] if isinstance(err, Denied) else []
            decoded = reasons(error)
            self.state, self.last_error = "degraded", decoded[0] if decoded else "provider_protocol_error"
            raise Denied(self.last_error) from None
        if self.settings.provider and tool is None:
            self.state, self.last_error = "discovered", None
        else:
            self.state, self.last_error, self.last_success = "authenticated", None, datetime.now(UTC)
        return data

    async def ingest(self, service, authority: Authority, tool, arguments):
        if not authority.namespace.startswith("mcp-provider-") or authority.verification != "observed_fact":
            raise Denied("source_binding_required")
        response = (await self.run(tool, arguments))["observation"]
        events = activity_events(authority, response.observation_id, "Observed external MCP tool result",
                                 response.occurred_at.isoformat(), response.content, "tool_output")
        receipts = []
        for event in events:
            receipt = await anyio.to_thread.run_sync(service.ingest, event, authority)
            receipts.append(receipt)
            if not accepted(receipt):
                break
        return receipts
