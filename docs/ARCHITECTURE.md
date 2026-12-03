# Architecture

The local Python service serializes graph writes and records evidence, source identity and deduplication keys. A typed business graph in embedded Relate records revisions, commitments, resource balances and dependencies. Activity history is available separately from the business view.

Business Blast Radius follows bounded, typed dependency paths. Parallel Futures snapshots a bounded source revision and evaluates operations in isolated graph copies. Oculet validates the exact proposal version and digest, the selected simulation branch, source state, scope, policy and expiry before applying an approval. External execution adds a separate operation permit and provider readback.

A shared frontend has a loopback API adapter and a credential-free browser adapter. The browser adapter uses synthetic input and Relate WASM, rebuilds its graph for each scenario and labels simulated external effects. Recorded interoperability evidence is displayed separately. The sample launcher creates a disposable native graph with synthetic data and separate read and founder credentials.
