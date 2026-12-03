"""Start Oculet on loopback using the installed, pinned Python and frontend dependencies."""

import argparse
from contextlib import ExitStack
import os
from pathlib import Path
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
from urllib.request import ProxyHandler, build_opener
import webbrowser

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"


def check_ports(ports):
    if len(set(ports)) != len(ports):
        raise ValueError("Choose distinct backend and frontend ports")
    for port in ports:
        if not 1024 <= port <= 65535:
            raise ValueError("Choose ports between 1024 and 65535")
        with socket.socket() as probe:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                probe.bind(("127.0.0.1", port))
                probe.listen(1)
            except OSError:
                raise ValueError(f"Loopback port {port} is unavailable. Choose another port.") from None


def ready(child, url):
    opener = build_opener(ProxyHandler({}))
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        if child.poll() is not None:
            break
        try:
            with opener.open(url, timeout=1) as response:
                if response.status == 200 and child.poll() is None:
                    return
        except OSError:
            time.sleep(.2)
    raise RuntimeError("A local service failed to start. Check its output above.")


def stop(child):
    if child.poll() is not None:
        return
    child.terminate()
    try:
        child.wait(timeout=8)
    except subprocess.TimeoutExpired:
        child.kill()
        child.wait()


def secret(path):
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "w") as handle:
        value = secrets.token_urlsafe(36)
        handle.write(value + "\n")
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace", choices=("sample", "real"))
    parser.add_argument("--dir", required=True, type=Path)
    parser.add_argument("--scenario", choices="ABC")
    parser.add_argument("--backend-port", type=int, default=8790)
    parser.add_argument("--port", type=int, default=5173)
    parser.add_argument("--no-open", action="store_true")
    parser.add_argument("--agent-registry", type=Path, help="Existing private agent registry for a real workspace")
    parser.add_argument("--founder-registry", type=Path, help="Existing private founder registry for a real workspace")
    parser.add_argument("--founder-token-file", type=Path, help="Owner-only founder credential file for a real workspace")
    args = parser.parse_args()
    if args.workspace == "real" and args.scenario:
        parser.error("--scenario is for sample workspaces")
    if args.workspace == "sample" and (args.agent_registry or args.founder_registry or args.founder_token_file):
        parser.error("Sample workspaces use their isolated synthetic registries")
    if bool(args.founder_registry) != bool(args.founder_token_file):
        parser.error("Use --founder-registry and --founder-token-file together")
    if sys.version_info[:3] != (3, 12, 15):
        parser.error("Use Python 3.12.15 with requirements.lock installed")
    node = shutil.which("node")
    vite = FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"
    if not node or not vite.is_file():
        parser.error("Install the pinned frontend dependencies with npm ci in frontend/")
    try:
        check_ports((args.backend_port, args.port))
        root = args.dir.absolute()
        if root.is_symlink() or any(parent.is_symlink() for parent in root.parents if parent not in (Path("/var"), Path("/tmp"))):
            raise ValueError("Use an owner-controlled workspace path without symbolic links")
        if args.workspace == "sample":
            if not root.exists():
                subprocess.run([sys.executable, str(FRONTEND / "scripts" / "local_workspace.py"),
                                "--dir", str(root), "--scenario", args.scenario or "A", "--prepare-only",
                                "--port", str(args.backend_port)], cwd=ROOT, check=True)
                (root / "oculet-sample").write_text((args.scenario or "A") + "\n")
            marker = root / "oculet-sample"
            if marker.is_symlink() or not marker.is_file() or marker.read_text().strip() not in {"A", "B", "C"}:
                raise ValueError("Choose a new sample directory or one previously opened by this launcher")
            if args.scenario and marker.read_text().strip() != args.scenario:
                raise ValueError("Choose a separate sample directory for another scenario")
        elif (root / "oculet-sample").exists():
            raise ValueError("Choose a separate directory for real records")

        subprocess.run([node, str(vite), "build", "--mode", "native", "--outDir", "dist/local"],
                       cwd=FRONTEND, check=True)
        with ExitStack() as cleanup:
            scratch = Path(cleanup.enter_context(tempfile.TemporaryDirectory(prefix="oculet-launch-")))
            token_file = scratch / "read.token"
            read_token = secret(token_file)
            backend_url = f"http://127.0.0.1:{args.backend_port}"
            frontend_url = f"http://127.0.0.1:{args.port}"
            backend = [sys.executable, "-m", "watchforge", "serve", "--port", str(args.backend_port),
                       "--data-dir", str(root / "store" if args.workspace == "sample" else root)]
            ui_env = {k: v for k, v in os.environ.items() if not k.startswith("WF_TEST_") and k != "WATCHFORGE_READ_TOKEN"}
            ui_env.update(OCULET_API=backend_url, OCULET_READ_TOKEN_FILE=str(token_file),
                          OCULET_FOUNDER_TOKEN_FILE="")
            if args.workspace == "sample":
                backend += ["--registry", str(root / "runtime" / "registry.json"),
                            "--founder-registry", str(root / "founder.json")]
                ui_env["OCULET_FOUNDER_TOKEN_FILE"] = str(root / "founder.token")
            else:
                if args.agent_registry:
                    backend += ["--registry", str(args.agent_registry.absolute())]
                if args.founder_registry:
                    backend += ["--founder-registry", str(args.founder_registry.absolute())]
                    ui_env["OCULET_FOUNDER_TOKEN_FILE"] = str(args.founder_token_file.absolute())
            backend_env = {k: v for k, v in ui_env.items() if not k.startswith("OCULET_")}
            backend_env["WATCHFORGE_READ_TOKEN"] = read_token
            native = subprocess.Popen(backend, cwd=ROOT, env=backend_env)
            cleanup.callback(stop, native)
            ready(native, backend_url + "/v1/health")
            ui = subprocess.Popen([node, str(vite), "preview", "--mode", "native", "--outDir", "dist/local",
                                   "--port", str(args.port)], cwd=FRONTEND, env=ui_env)
            cleanup.callback(stop, ui)
            ready(ui, frontend_url + "/")
            destination = frontend_url + "/#/app/graph"
            print(f"Oculet {args.workspace} workspace at {destination}", flush=True)
            if not args.no_open:
                webbrowser.open(destination)
            while native.poll() is None and ui.poll() is None:
                time.sleep(.3)
            raise RuntimeError("An Oculet service exited")
    except KeyboardInterrupt:
        return
    except (ValueError, OSError, RuntimeError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Oculet startup failed. {error}\n")


if __name__ == "__main__":
    def interrupt(signum, frame):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, interrupt)
    main()
