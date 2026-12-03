import { useAdapter, useResource } from "../adapter/AdapterContext";
import { titleOf } from "../graph/model";
import { Mark } from "../lib/glyphs";
import { StepRail } from "../lib/viz";
import { AppShell } from "./AppShell";

/** Settings: setup as steps with their actual state, a dedicated extraction status, then advanced details.
 *  Read-only: policy editing, credentials and connectors are local administrative workflows. */
export default function Setup({ path }: { path: string }) {
  const { caps } = useAdapter();
  const graph = useResource((a) => a.graph(100));
  const integ = useResource((a) => a.integrations());
  const policies = (graph.last?.data.entities ?? []).filter((e) => e.kind === "Policy");
  const providers = integ.last?.data.providers ?? [];
  const agents = (integ.last?.data.principals ?? []).filter((p) => p.permission === "agent");
  const ollama = providers.find((p) => p.provider === "ollama");
  const hosted = providers.filter((p) => p.provider === "openai" || p.provider === "anthropic");
  return (
    <AppShell path={path} title="Settings" crumbs={<><span>Workspace</span><span aria-hidden="true">/</span><b>Settings</b></>}>
      <div className="page" style={{ maxWidth: 920 }}>
        <h1 className="page-h">Settings</h1>
        {__OCULET_MODE__ === "local" ? <section className="card" aria-label="Setup">
          <h2>Setup</h2>
          <StepRail label="Setup steps" steps={[
            { title: "Local workspace running", state: graph.result?.ok ? "done" : graph.result ? "failed" : "current", detail: graph.result?.ok ? `Graph at revision ${graph.result.data.graph_revision} on 127.0.0.1` : "Start the local API, then reload" },
            { title: "Founder decisions enabled", state: caps?.founderDecisions ? "done" : "blocked", detail: caps?.founderDecisions ? "Founder registry and bearer are configured" : "Add a founder registry and bearer on the backend" },
            { title: "Agents configured", state: agents.length ? "done" : "pending", detail: agents.length ? `${agents.length} agent principal${agents.length === 1 ? "" : "s"} · ${agents.filter((a) => a.state === "authenticated" && a.last_event_key).length} reporting` : "Optional: add Claude Code or Codex with a scoped MCP credential" },
            { title: "Business systems connected", state: providers.some((p) => (p.provider === "gmail" || p.provider === "github") && p.state === "ready") ? "done" : "pending", detail: "Optional. Gmail and GitHub need owner authorization and dedicated test accounts" },
          ]} />
        </section> : <section className="card" aria-label="Setup">
          <h2>Setup</h2>
          <p className="small">This sample workspace runs in your browser using Relate WebAssembly and synthetic data.</p>
        </section>}
        <section className="card" aria-label="Automatic extraction">
          <h2>Automatic extraction</h2>
          <div className="row"><Mark kind="blocked">Off</Mark><span>Oculet does not turn free-text messages into business records automatically.</span></div>
          <p className="small">The tested local model fell below the accuracy threshold, so extraction stays off by default. Agents report structured records instead, and nothing unverified becomes a business fact.</p>
          <p className="small muted">This workspace: local model {ollama ? ollama.state + (ollama.reason ? ` (${ollama.reason.replace(/_/g, " ")})` : "") : "not reported"} · hosted models {hosted.length ? hosted.map((h) => `${h.provider} ${h.state}`).join(", ") : "not reported"}. Hosted processing is never a fallback.</p>
        </section>
        <section className="card" aria-label="Founder policies">
          <h2>Founder policies</h2>
          {policies.length === 0 ? <p className="muted">No policies recorded. Without one, actions are denied.</p> : <ul>{policies.map((p) => <li key={p.id}>{titleOf(p)}</li>)}</ul>}
        </section>
        {__OCULET_MODE__ === "local" && <details className="card"><summary>Advanced</summary>
          <ol className="small">
            <li><code>python frontend/scripts/local_workspace.py --scenario A --dir &lt;new empty dir&gt; --port 8790</code></li>
            <li><code>OCULET_API=http://127.0.0.1:8790 OCULET_READ_TOKEN_FILE=&lt;dir&gt;/read.token OCULET_FOUNDER_TOKEN_FILE=&lt;dir&gt;/founder.token npm run dev</code></li>
          </ol>
          <p className="small muted">The API binds to loopback. Tokens stay in owner-only files read by the local server and never reach this page. The local server refuses cross-origin requests to the API. This page cannot grant provider access.</p>
          {caps?.notes.map((n, i) => <p key={i} className="small">{n}</p>)}
        </details>}
      </div>
    </AppShell>
  );
}
