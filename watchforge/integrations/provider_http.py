"""Explicit fixed-origin HTTP integration with bounded response decoding."""

import json
import re

import httpx2

from .identity import Denied


class ProviderError(Denied):
    def __init__(self, code, *, retry_after=None):
        super().__init__(code)
        self.retry_after = retry_after


class ProviderHTTP:
    def __init__(self, origin, token=None, *, transport=None, accept="application/json", headers=None):
        self.origin = origin
        self.token = token
        self.transport = transport
        self.headers = {"Accept": accept, "Accept-Encoding": "identity", **(headers or {})}
        if token:
            self.headers["Authorization"] = "Bearer " + token

    def request(self, method, path, *, params=None, payload=None, missing=False):
        if not path.startswith("/") or "?" in path or "#" in path or "//" in path or ".." in path.split("/"):
            raise ProviderError("destination_denied")
        try:
            with httpx2.Client(transport=self.transport, trust_env=False, follow_redirects=False,
                               timeout=15.0, headers=self.headers) as client:
                with client.stream(method, self.origin + path, params=params, json=payload) as response:
                    status = response.status_code
                    if status == 404 and missing:
                        return None, response.headers
                    if status == 429 or (status == 403 and (response.headers.get("x-ratelimit-remaining") == "0"
                                           or "retry-after" in response.headers)):
                        value = response.headers.get("retry-after", "60")
                        delay = int(value) if re.fullmatch(r"[0-9]{1,5}", value) else 60
                        raise ProviderError("provider_rate_limited", retry_after=max(1, min(delay, 3600)))
                    if status in (401, 403):
                        raise ProviderError("provider_permission_denied")
                    if not 200 <= status <= 299:
                        raise ProviderError("provider_unavailable", retry_after=30 if status >= 500 else None)
                    if response.headers.get("content-encoding", "identity").lower() != "identity":
                        raise ProviderError("unexpected_content_encoding")
                    data = bytearray()
                    for chunk in response.iter_bytes(chunk_size=16384):
                        data.extend(chunk)
                        if len(data) > 2_000_000:
                            raise ProviderError("provider_output_too_large")
                    parsed = json.loads(data)
                    return parsed, response.headers
        except httpx2.TimeoutException:
            raise ProviderError("provider_timeout", retry_after=30) from None
        except httpx2.HTTPError:
            raise ProviderError("provider_unavailable", retry_after=30) from None
        except (ValueError, RecursionError):
            raise ProviderError("provider_invalid_response") from None
