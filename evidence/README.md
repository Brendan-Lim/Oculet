# Technical evidence

`claims.v1.json` contains allowlisted aggregate measurements and provider-test summaries. The original tests and data are represented by scope, methods and public-safe readback statements. The figures are historical and machine-specific.

- **Matched database comparison** used Relate 1.2.0, indexed SQLite 3.53.4 and LadybugDB 0.23.0 on one Apple Silicon macOS machine. The same generated workloads and bounded dependency queries were checked against exact paths. Eight fixtures span 100 to 1,350 seeded records at two densities. The largest dense fixture began with 6,765 typed relationships and received 15 committed updates. File bytes include remaining regular files after orderly close. Results cover reopening and exact path matching. Durability under a crash was outside this comparison. Both alternatives recorded lower warm traversal latency, with largest-dense medians of 1.140 ms for SQLite and 2.553 ms for LadybugDB versus 14.083 ms for Relate.
- **Application benchmark** is separate. The median event-to-durable-finding and Blast Radius measurements use the production application on four synthetic scales. Their samples, medians and largest graph counts are in the aggregate file. Connected-context recall uses six scripted lookup tasks with expected relevant records and dependency paths. Neither experiment measures sustained throughput or external service latency.
- **Portable workflow parity** compares the frozen synthetic inputs and native expectations to browser-native Relate. Run `node tests/parity.mjs` from `frontend` with the pinned Playwright browsers installed. It executes queries in Chromium, Firefox and WebKit. Run `python evidence/check-claims.py` from the root to verify the aggregate comparison arithmetic.
- **Recorded interactions** are historical summaries. The controlled and live verification scopes are in [integrations](../docs/INTEGRATIONS.md). Synthetic scenario outcomes are recomputed from each scenario's input.

Use `python evidence/matched_comparison.py --verify-fixtures` to regenerate the eight input and independent path-oracle digests without timing a database. For an optional remeasurement on a machine with the listed versions and Ladybug 0.23.0 installed separately, run `python evidence/matched_comparison.py --output ./new-comparison.json`. The harness uses two checked warmups, 25 measured warm traversals, 15 date-and-event commit/query pairs, seven pairs of isolated alternatives and five rereads after reopen. Results vary with the environment. No new measurements were taken for this release.

## Inspect the persistent Relate sample

With the official Relate CLI 1.2.0 available, point read-only Cypher at `evidence/sample.rl`:

```sh
relate --database evidence/sample.rl --read-only --mode table 'MATCH (n:Entity) RETURN n.id LIMIT 10'
```

Regenerate the sample at a new destination with `python -m watchforge export-synthetic --output ./new-sample.rl --relate-cli "$(command -v relate)"`. The local app uses its own writable sample workspace.
