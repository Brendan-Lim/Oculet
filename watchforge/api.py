"""Versioned, read-only localhost API backed by the production domain service."""

from contextlib import AsyncExitStack, asynccontextmanager

from anyio import create_task_group, sleep, to_thread
from pathlib import Path
import secrets
from typing import Annotated, Literal

import relate
from fastapi import Depends, FastAPI, HTTPException, Path as PathParameter, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.routing import Route
from mcp.server.transport_security import RequestBodyLimitMiddleware

from .integrations.events import Observation, observe
from .integrations.extraction import ExtractionStatus
from .integrations.health import Health
from .integrations.identity import Denied, Registry
from .integrations.mcp_server import IntegrationServer
from .integrations.reconcile import Coordinator
from .models import (
    ActivityPage, Context, Entity, Evidence, GraphVersion, History, ID_PATTERN, Impact, Projection, Receipt,
)
from .queries import MAX_DEPTH, MAX_PAGE
from .service import WatchForge
from .resolution_contracts import ProposalInput, ProposalPage, ProposalRef, Review, ReviseProposal, SimulationInput
from .resolution_providers import ProviderBindings
from .resolutions import Resolutions
from .store import StoreUnavailable

Subject = Annotated[str, PathParameter(pattern=ID_PATTERN)]
HashKey = Annotated[str, PathParameter(pattern=r"^[a-f0-9]{64}$")]
PageSize = Annotated[int, Query(ge=1, le=MAX_PAGE)]
Depth = Annotated[int, Query(ge=1, le=MAX_DEPTH)]
Bearer = Annotated[HTTPAuthorizationCredentials | None, Depends(HTTPBearer(auto_error=False))]


def _found(value):
    if value is None:
        raise HTTPException(status_code=404, detail="not_found")
    return value


async def _poll_source(service, source, interval):
    connector = Coordinator(service, source)
    while True:
        try:
            await to_thread.run_sync(connector.sync)
        except (Denied, StoreUnavailable, relate.Error):
            # The journal retains retry or incomplete-source state.
            pass
        await sleep(interval)


def create_app(data_dir: Path | str, read_token: str, registry_path: Path | None = None, *,
               connector_sources=(), poll_seconds=60, founder_registry_path: Path | None = None,
               provider_operation_permits=()) -> FastAPI:
    if not isinstance(read_token, str) or not read_token.isascii() or not 32 <= len(read_token) <= 256:
        raise ValueError("Set a local read token of 32–256 ASCII characters")
    if any(not 33 <= ord(char) <= 126 for char in read_token):
        raise ValueError("The local read token must not contain spaces or control characters")

    if not 30 <= poll_seconds <= 3600:
        raise ValueError("Set a polling interval between 30 and 3600 seconds")
    registry = Registry(registry_path) if registry_path is not None else None
    founder_registry = Registry(founder_registry_path) if founder_registry_path is not None else None
    bindings = ProviderBindings(connector_sources, provider_operation_permits)
    health_state = Health()

    @asynccontextmanager
    async def lifespan(app):
        with WatchForge(data_dir) as service:
            async with AsyncExitStack() as lifetime:
                app.state.service = service
                app.state.resolutions = Resolutions(service, founder_registry, agent_registry=registry, providers=bindings)
                if registry is not None:
                    app.state.mcp = IntegrationServer(service, registry, health_state,
                                                      resolutions=app.state.resolutions if founder_registry else None)
                    await lifetime.enter_async_context(app.state.mcp.manager.run())
                pollers = await lifetime.enter_async_context(create_task_group()) if connector_sources else None
                if pollers:
                    for source in connector_sources:
                        pollers.start_soon(_poll_source, service, source, poll_seconds)
                try:
                    yield
                finally:
                    if pollers:
                        pollers.cancel_scope.cancel()

    app = FastAPI(title="Oculet", version="1.0.0", lifespan=lifespan, docs_url=None, redoc_url=None,
                  description="Oculet's local business graph and decision API.")
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1"])
    app.add_middleware(RequestBodyLimitMiddleware, max_body_size=700000)

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request, error):
        return JSONResponse(status_code=422, content={"detail": "invalid_request"})

    async def unavailable(request, error):
        return JSONResponse(status_code=503, content={"detail": "graph_unavailable"})

    app.add_exception_handler(StoreUnavailable, unavailable)
    app.add_exception_handler(relate.Error, unavailable)

    def authorized(request: Request, credentials: Bearer) -> WatchForge:
        if credentials is None or not credentials.credentials.isascii() or not secrets.compare_digest(
                credentials.credentials, read_token):
            raise HTTPException(status_code=401, detail="unauthorized", headers={"WWW-Authenticate": "Bearer"})
        return request.app.state.service

    Service = Annotated[WatchForge, Depends(authorized)]
    read_responses = {401: {"description": "Local read token required"},
                      404: {"description": "Record unavailable"},
                      503: {"description": "Local graph unavailable"}}

    @app.get("/v1/health", tags=["health"])
    def health(request: Request) -> dict[str, str]:
        request.app.state.service.graph_version()
        return {"status": "ready"}

    # Use explicit dependencies so FastAPI's OpenAPI includes each token requirement.
    @app.get("/v1/revision", tags=["graph"], responses=read_responses)
    def revision(service: Service) -> GraphVersion:
        return service.graph_version()

    @app.get("/v1/entities/{entity_id}", tags=["graph"], responses=read_responses)
    def entity(service: Service, entity_id: Subject) -> Entity:
        return _found(service.entity(entity_id))

    @app.get("/v1/entities/{entity_id}/history", tags=["graph"], responses=read_responses)
    def history(service: Service, entity_id: Subject, limit: PageSize = 40) -> History:
        return _found(service.history(entity_id, limit))

    @app.get("/v1/entities/{entity_id}/impact", tags=["graph"], responses=read_responses)
    def impact(service: Service, entity_id: Subject, depth: Depth = MAX_DEPTH, limit: PageSize = 40) -> Impact:
        return _found(service.impact(entity_id, depth, limit))

    @app.get("/v1/context/{entity_id}", tags=["context"], responses=read_responses)
    def context(service: Service, entity_id: Subject, limit: PageSize = 40) -> Context:
        return _found(service.context(entity_id, limit))

    @app.get("/v1/graph", tags=["graph"], responses=read_responses)
    def graph(service: Service, limit: PageSize = 40) -> Projection:
        return service.projection(limit)

    @app.get("/v1/evidence/{evidence_id}", tags=["evidence"], responses=read_responses)
    def evidence(service: Service, evidence_id: HashKey) -> Evidence:
        return _found(service.evidence(evidence_id))

    @app.get("/v1/receipts/{event_key}", tags=["evidence"], responses=read_responses)
    def receipt(service: Service, event_key: HashKey) -> Receipt:
        return _found(service.receipt(event_key))

    @app.get("/v2/extractions/{evidence_id}", tags=["integration"], responses=read_responses)
    def extraction_status(service: Service, evidence_id: HashKey) -> ExtractionStatus:
        return _found(service.extraction_status(evidence_id))

    @app.get("/v1/activity", tags=["evidence"], responses=read_responses)
    def activity(service: Service, limit: PageSize = 40,
                 status: Literal["accepted", "deferred", "rejected"] | None = None) -> ActivityPage:
        return service.activity(limit, status)

    @app.get("/v3/conflicts", tags=["consistency"], responses=read_responses)
    def conflicts(service: Service, limit: PageSize = 40):
        return service.conflicts(limit=limit)

    @app.get("/v3/conflicts/{identity}", tags=["consistency"], responses=read_responses)
    def conflict(service: Service, identity: HashKey):
        output = service.conflicts(identity=identity)
        return _found(output if output["findings"] else None)

    @app.get("/v3/conflicts/{identity}/history", tags=["consistency"], responses=read_responses)
    def conflict_history(service: Service, identity: HashKey, limit: PageSize = 40):
        output = service.conflict_history(identity, limit=limit)
        return _found(output if output["history"] else None)

    @app.get("/v3/consistency-coverage", tags=["consistency"], responses=read_responses)
    def consistency_coverage(service: Service, limit: PageSize = 40):
        return service.consistency_coverage(limit)

    @app.get("/v3/entities/{entity_id}/blast-radius", tags=["consistency"], responses=read_responses)
    def blast_radius(service: Service, entity_id: Subject, limit: PageSize = 40):
        return _found(service.blast_radius(entity_id, limit=limit))

    @app.get("/v3/business-metrics", tags=["consistency"], responses=read_responses)
    def business_metrics(service: Service):
        entries = [health_state.entry(p) for p in registry.principals()] if registry else []
        return service.metrics(entries)

    def founder_session(request: Request, credentials: Bearer):
        if not request.client or request.client.host not in {"127.0.0.1", "::1"}:
            raise HTTPException(status_code=403, detail="local_peer_required")
        origin = request.headers.get("origin")
        if (origin is not None and origin != f"http://{request.headers.get('host')}") or (
                request.headers.get("sec-fetch-site") == "cross-site"):
            raise HTTPException(status_code=403, detail="origin_not_allowed")
        if (credentials is None or not credentials.credentials.isascii()
                or secrets.compare_digest(credentials.credentials, read_token)):
            raise HTTPException(status_code=401, detail="founder_bearer_required", headers={"WWW-Authenticate": "Bearer"})
        if request.method != "GET" and request.headers.get("content-type", "").split(";", 1)[0] != "application/json":
            raise HTTPException(status_code=415, detail="json_content_required")
        return request.app.state.resolutions, "Bearer " + credentials.credentials

    Founder = Annotated[tuple, Depends(founder_session)]

    @app.exception_handler(Denied)
    async def denied(request, error):
        code = str(error)
        if code in {"simulation_evicted", "simulation_unavailable"}:
            return JSONResponse({"detail": code}, status_code=404, headers={"Cache-Control": "no-store"})
        status = 401 if code == "unauthorized" else 403 if code.endswith(
            ("_required", "_disabled")) and code != "exact_eligible_simulation_required" else 409
        return JSONResponse(status_code=status, content={"detail": code})

    if founder_registry is not None:
        @app.get("/v4/conflicts/{identity}/resolution-templates", tags=["resolutions"])
        def suggest_resolution(identity: HashKey, session: Founder):
            engine, bearer = session
            return engine.templates(bearer, identity)

        @app.get("/v4/resolutions", tags=["resolutions"], response_model=ProposalPage)
        def list_resolutions(session: Founder, limit: PageSize = 40,
                             after: Annotated[str | None, Query(pattern=r"^[a-f0-9]{32}$")] = None,
                             state: Annotated[str | None, Query(pattern=r"^[a-z_]{1,32}$")] = None):
            engine, bearer = session
            response = JSONResponse(engine.proposals(bearer, limit, after, state))
            response.headers["Cache-Control"] = "no-store"
            return response

        @app.post("/v4/resolutions", tags=["resolutions"])
        def propose_resolution(payload: ProposalInput, session: Founder):
            engine, bearer = session
            return engine.propose(bearer, payload)

        @app.post("/v4/resolutions/revise", tags=["resolutions"])
        def revise_resolution(payload: ReviseProposal, session: Founder):
            engine, bearer = session
            return engine.revise(bearer, payload)

        @app.get("/v4/resolutions/{identity}", tags=["resolutions"])
        def inspect_resolution(identity: Subject, session: Founder):
            engine, bearer = session
            response = JSONResponse(engine.inspect(bearer, identity))
            response.headers["Cache-Control"] = "no-store"
            return response

        @app.post("/v4/simulations", tags=["resolutions"])
        def simulate_resolution(payload: SimulationInput, session: Founder):
            engine, bearer = session
            return engine.simulate(bearer, payload)

        @app.get("/v4/simulations/{identity}", tags=["resolutions"])
        def read_simulation(identity: HashKey, session: Founder):
            engine, bearer = session
            response = JSONResponse(engine.simulation(bearer, identity))
            response.headers["Cache-Control"] = "no-store"
            return response

        @app.post("/v4/resolution-reviews", tags=["resolutions"])
        def review_resolution(payload: Review, session: Founder):
            engine, bearer = session
            return engine.review(bearer, payload)

        @app.post("/v4/resolution-reconciliation", tags=["resolutions"])
        def reconcile_resolution(payload: ProposalRef, session: Founder):
            engine, bearer = session
            return engine.reconcile_execution(bearer, payload)

    if registry is not None:
        class McpEndpoint:
            async def __call__(self, scope, receive, send):
                await scope["app"].state.mcp.handle(scope, receive, send)

        app.router.routes.append(Route("/mcp", endpoint=McpEndpoint(), methods=["POST", "GET", "DELETE"]))

        @app.get("/v2/integrations", tags=["integration"])
        def integrations(service: Service):
            return {"contract_version": 3, "transport": "streamable_http",
                    "graph_revision": service.graph_version().graph_revision,
                    "principals": [health_state.entry(p) for p in registry.principals()],
                    "providers": service.integration_status(),
                    "direct_providers": service.direct_integration_status()}

        class ObservationEndpoint:
            async def __call__(self, scope, receive, send):
                request = Request(scope, receive)
                try:
                    if (scope.get("client") or ("",))[0] not in {"127.0.0.1", "::1"}:
                        raise Denied("local_peer_required")
                    if request.headers.get("origin"):
                        raise Denied("origin_not_allowed")
                    principal = registry.authenticate(request.headers.get("authorization", ""))
                    if principal.role != "observer":
                        raise Denied("permission_denied")
                    observation = Observation.model_validate_json(await request.body())
                    result = await to_thread.run_sync(observe, request.app.state.service, principal, observation)
                    health_state.mark(principal, result["receipt"].get("event_key"))
                    response = JSONResponse(result)
                except (Denied, PermissionError):
                    response = JSONResponse({"detail": "permission_denied"}, 403)
                except ValueError:
                    response = JSONResponse({"detail": "invalid_observation"}, 422)
                await response(scope, receive, send)

        app.router.routes.append(Route("/v2/observations",
            endpoint=RequestBodyLimitMiddleware(ObservationEndpoint(), 700000), methods=["POST"]))

    return app
