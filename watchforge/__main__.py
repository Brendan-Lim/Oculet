"""Oculet local CLI."""

import argparse
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from .api import create_app
from .fixtures import replay
from .service import WatchForge
from .integrations import wispr


def export(destination: Path, cli: str):
    destination = destination.absolute()
    if destination.suffix != ".rl" or destination.exists() or destination.is_symlink():
        raise ValueError("Choose a new .rl destination")
    cli = str(Path(cli).absolute())
    release = subprocess.run([cli, "--version"], check=True, capture_output=True, text=True, timeout=15)
    if release.stdout.splitlines()[0] != "Relate v1.2.0":
        raise ValueError("Snapshot export requires the pinned Relate CLI v1.2.0")
    with TemporaryDirectory(prefix="watchforge-export-") as scratch:
        data = Path(scratch) / "data"
        with WatchForge(data) as service:
            receipts = replay(service)
        subprocess.run([cli, "clone", str(data / "graph"), str(destination)], check=True,
                       capture_output=True, timeout=60)
    return {"artifact": destination.name, "fixture_events": len(receipts), "relate": "1.2.0"}


def extract_local(data_dir, config_path, evidence_id):
    from datetime import UTC, datetime
    from uuid import uuid4

    import anyio

    from .integrations.extraction import LOCAL_AUTHORITY, message, record
    from .integrations.identity import Denied
    from .integrations.models import Extraction, ExtractionRequest, ModelClient, ModelConfig

    with config_path.open("rb") as file:
        config = file.read(131073)
    if len(config) > 131072:
        raise ValueError("Model configuration exceeds size limit")
    try:
        config = ModelConfig.model_validate_json(config)
    except ValueError:
        raise ValueError("Invalid model configuration") from None
    if config.provider != "ollama" or not config.enabled:
        raise ValueError("Select an enabled Ollama configuration")
    try:
        with WatchForge(data_dir) as service:
            source = message(service, evidence_id)
            model = ModelClient(config)
            request = ExtractionRequest(evidence_id=evidence_id, content=source.content, synthetic=False)
            result = anyio.run(model.extract, request)
            receipt = record(service, LOCAL_AUTHORITY, evidence_id, "ollama-" + uuid4().hex,
                             datetime.now(UTC).isoformat(), Extraction.model_validate(result["extraction"]),
                             model={key: result[key] for key in ("model", "digest", "usage", "latency_ms")})
            if receipt.status != "accepted":
                raise ValueError("Local interpretation could not be recorded")
            return receipt.model_dump(mode="json")
    except Denied as error:
        raise ValueError(str(error)) from None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    for name in ("init", "seed", "serve"):
        action = actions.add_parser(name)
        action.add_argument("--data-dir", type=Path, default=Path(".watchforge"))
        if name == "serve":
            action.add_argument("--port", type=int, default=8765)
            action.add_argument("--registry", type=Path)
            action.add_argument("--founder-registry", type=Path)
            action.add_argument("--authorized-write-operation", action="append", default=[],
                                metavar="EXACT_OPERATION_SHA256")
            action.add_argument("--connector-config", type=Path)
            action.add_argument("--authorize-provider-reads", action="store_true")
            action.add_argument("--poll-seconds", type=int, default=60)
    export_parser = actions.add_parser("export-synthetic")
    export_parser.add_argument("--output", type=Path, required=True)
    export_parser.add_argument("--relate-cli", default=os.environ.get("WF_RELATE_CLI"))
    extraction = actions.add_parser("extract-local")
    extraction.add_argument("--data-dir", type=Path, required=True)
    extraction.add_argument("--config", type=Path, required=True)
    extraction.add_argument("--evidence-id", required=True)
    viktor = actions.add_parser("observe-viktor", help="Read a single explicitly approved test run")
    viktor.add_argument("--data-dir", type=Path, required=True)
    viktor.add_argument("--workspace", required=True, help="Operator-scoped test workspace alias")
    viktor.add_argument("--run-id", required=True)
    viktor.add_argument("--credential-file", type=Path, required=True)
    viktor.add_argument("--authorize-exact-read", action="store_true")
    wispr.parser(actions)
    args = parser.parse_args()
    try:
        if args.action == "serve":
            import uvicorn
            if not 1 <= args.port <= 65535:
                raise ValueError("Port must be between 1 and 65535")
            if args.connector_config and not args.authorize_provider_reads:
                raise ValueError("Connector polling requires separate authorized provider reads")
            sources = ()
            if args.connector_config:
                from .integrations.business import load_sources
                sources = load_sources(args.connector_config)
            if args.authorized_write_operation:
                import re
                if not (args.founder_registry and sources and all(
                        re.fullmatch(r"[a-f0-9]{64}", item) for item in args.authorized_write_operation)):
                    raise ValueError("Exact provider operation hashes need a founder registry and enabled connectors")
            app = create_app(args.data_dir, os.environ.get("WATCHFORGE_READ_TOKEN"), args.registry,
                             connector_sources=sources, poll_seconds=args.poll_seconds,
                             founder_registry_path=args.founder_registry,
                             provider_operation_permits=args.authorized_write_operation)
            uvicorn.run(app, host="127.0.0.1", port=args.port, access_log=False, proxy_headers=False,
                        h11_max_incomplete_event_size=16_384)
            return
        if args.action == "export-synthetic":
            if not args.relate_cli:
                raise ValueError("Supply --relate-cli or WF_RELATE_CLI")
            print(json.dumps(export(args.output, args.relate_cli)))
            return
        if args.action == "observe-viktor":
            import anyio
            from .integrations.identity import Denied
            from .integrations.viktor import ViktorRun, read_credential
            if not args.authorize_exact_read:
                raise ValueError("The dedicated test workspace and run must have exact read authorization")
            try:
                observer = ViktorRun(args.workspace, args.run_id, read_credential(args.credential_file))
                with WatchForge(args.data_dir) as service:
                    print(json.dumps(anyio.run(observer.capture, service)))
            except Denied as error:
                raise ValueError(str(error)) from None
            return
        if args.action == "wispr":
            import logging

            import anyio
            import httpx
            from .integrations.identity import Denied

            # The SDK's diagnostics can contain session IDs or untrusted response bodies.
            logging.disable(logging.CRITICAL)
            try:
                print(json.dumps(anyio.run(wispr.run, args)))
            except Denied as error:
                raise ValueError(str(error)) from None
            except (httpx.HTTPError, TimeoutError, OSError):
                raise ValueError("wispr_transport_unavailable") from None
            return
        if args.action == "extract-local":
            print(json.dumps(extract_local(args.data_dir, args.config, args.evidence_id)))
            return
        with WatchForge(args.data_dir) as service:
            if args.action == "seed":
                result = {"events": len(replay(service)), **service.graph_version().model_dump()}
            else:
                result = service.graph_version().model_dump()
        print(json.dumps(result))
    except (ValueError, RuntimeError, OSError, subprocess.SubprocessError) as error:
        parser.exit(1, f"WatchForge operation failed: {error if isinstance(error, ValueError) else type(error).__name__}\n")


if __name__ == "__main__":
    main()
