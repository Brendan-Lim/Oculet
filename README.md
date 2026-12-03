# Oculet

**Many agents. One watchful eye.**

[Try the browser demo](https://brendan-lim.github.io/Oculet/)

Engineering delays a release, but Sales still promises onboarding on the original date. Both agents can be acting reasonably with the information they have. Oculet gives founders of small teams a shared view of the business decisions, commitments and dependencies that each agent sees only in part.

- **Business Blast Radius** follows typed paths in Relate from a changed record to the affected commitments. The graph inspector shows the source and direction of each relationship.
- **Parallel Futures** evaluates alternatives in isolated graph copies. The founder can approve one exact operation. Oculet checks the graph and authorization again before applying it.
- **Double-Spent Budget** shows a stale comparison after a 10-credit reservation arrives. A fresh 25-credit allocation leaves 5 of 100 credits available and the original 60-credit request blocked.

Native mode uses embedded Relate 1.2.0 and a local Python service to persist activity, version business facts and run deterministic conflict and approval rules. The shared React frontend also runs against a credential-free, synthetic browser demo. Relate WASM executes the queries and branch computations in the browser. External effects in the browser are simulated and labeled.

![Synthetic budget demo. A 25-credit allocation is approved, 5 credits remain, and the original request stays blocked.](docs/images/budget-protected.png)

## Try it on loopback

Use Python 3.12.15 and Node.js 24. The reference setup uses Node.js 24.13.0 on macOS arm64. Install the locked dependencies in an isolated environment.

```sh
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.lock
npm ci --prefix frontend
```

Start the local sample with a directory that does not yet exist. Open the printed URL and choose **Decisions** to compare the launch options. Select “Move the internal release earlier”, review the exact operation, confirm it and inspect the execution receipt. Proposals are valid for eight hours from sample creation. Use a new disposable directory for a fresh review. `--scenario B` and `--scenario C` prepare the budget and prospect samples.

```sh
python scripts/launch_oculet.py sample --scenario A --dir ./sample-a --backend-port 18952 --port 18953 --no-open
```

For the browser demo, build both frontend modes and serve the public build locally. Open the printed URL and choose a guided demo. The flows require no provider accounts, API keys, paid subscriptions or model installation.

```sh
cd frontend
npm run build
npm run preview -- --host 127.0.0.1 --port 18951
```

The local sample writes a persistent Relate store to `sample-a/store/graph`. The repository also includes an inspectable synthetic snapshot and its regeneration instructions in [evidence](evidence/README.md).

## Recorded interoperability

Claude Code and Codex used their native MCP clients to report and retrieve shared context in dedicated local test sessions. Gmail reads and an unsent test draft were read back. GitHub reads and one founder-approved, title-only milestone update were verified with separate provider readback and a durable Relate receipt. The integrated test used the production decision engine and GitHub adapter through a bounded GitHub CLI transport.

Oculet independently read one authorized Wispr Flow meeting summary, reopened it in Relate and deduplicated a recorder-closed repeat. An internal founder decision resolved the resulting synthetic business timeline. Wispr scheduled synchronization is unavailable. Viktor has a controlled-test adapter and needs eligible credentials for live verification. Happenstance and Grok Bot remain investigation targets. [Integration scope](docs/INTEGRATIONS.md)

## Measured results

On the largest dense matched workload, the closed Relate store was 156,748 bytes, 81.0% fewer than SQLite and 94.3% fewer than LadybugDB. All 24 engine/workload combinations returned the expected paths. The two comparators had lower warm traversal latency in that experiment. A separate application benchmark observed median Blast Radius response times of 12.0–17.4 ms on four synthetic workloads. [Methods and limits](evidence/README.md)

Oculet evaluates evidence it has observed or received. It reports missing evidence, gates effects inside its integration boundary and preserves the founder’s authority over execution. Optional hosted inference is disabled by default. [Architecture](docs/ARCHITECTURE.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)

## License

The original application source is available under the [MIT License](LICENSE). Third-party components, fonts and reference attributions are listed in [Third-party notices](THIRD_PARTY_NOTICES.md).
