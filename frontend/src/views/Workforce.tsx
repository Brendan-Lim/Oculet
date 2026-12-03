import { useResource } from "../adapter/AdapterContext";
import type { DirectProviderStatus, Principal } from "../adapter/contract";
import { fmtDateTime } from "../graph/present";
import { Glyph, Mark } from "../lib/glyphs";
import { StateNote } from "../lib/ui";
import { ProviderTile } from "../providers/ProviderIcon";
import { principalConnection } from "../providers/connection";
import { KIND_LABEL, PROVIDERS, STATUS_LABEL, providerById, providerForRuntime, type ProviderEntry } from "../providers/registry";
import { AppShell } from "./AppShell";

/** Workforce and integrations: three groups that look different on purpose.
 *  1 agents configured in this workspace (live read) · 2 business systems · 3 optional tools never connected.
 *  Identity colour never signals status; status is always a separate glyph + word chip. */
export default function Workforce({ path }: { path: string }) {
  const integ = useResource((a) => a.integrations());
  const d = integ.last?.data;
  const agents = (d?.principals ?? []).filter((p) => p.permission === "agent");
  const systems = PROVIDERS.filter((p) => p.kind === "system");
  const optional = PROVIDERS.filter((p) => p.status === "documented_untested" || p.status === "proposed");
  const direct = PROVIDERS.filter((p) => p.status === "verified_direct_read" || p.status === "adapter_ready");
  const providerState = (id: string) => d?.providers.find((p) => p.provider === id);
  return (
    <AppShell path={path} title="Workforce" crumbs={<><span>Workspace</span><span aria-hidden="true">/</span><b>Workforce</b></>}>
      <div className="page">
        <h1 className="page-h">Workforce</h1>
        {(!integ.last || (integ.result && !integ.result.ok)) && <StateNote result={integ.result} what="Workforce" />}
        <section aria-label="Agents in this workspace">
          <h2 className="label" style={{ margin: "0 0 10px" }}>Agents in this workspace</h2>
          <div className="wf2-g">
            {agents.length === 0 && d && <p className="muted">No agents are configured in this workspace.</p>}
            {agents.map((p) => <AgentCard key={p.principal_id} p={p} />)}
          </div>
        </section>
        <section aria-label="Business systems">
          <h2 className="label" style={{ margin: "0 0 10px" }}>Business systems</h2>
          <div className="wf2-g">{systems.map((s) => <SystemCard key={s.id} s={s} here={providerState(s.id)} />)}</div>
        </section>
        <section aria-label="Direct connections">
          <h2 className="label" style={{ margin: "0 0 10px" }}>Direct connections · Oculet's own client</h2>
          <div className="wf2-g">{direct.map((s) => <DirectCard key={s.id} s={s}
            here={d?.direct_providers?.find((p) => p.provider === (s.id === "wispr-flow-notetaker" ? "wispr" : s.id))} />)}</div>
        </section>
        <section aria-label="Optional tools">
          <h2 className="label" style={{ margin: "0 0 10px" }}>Optional tools · not connected to Oculet</h2>
          <ul className="wf2-opt">{optional.map((o) => (
            <li key={o.id}><ProviderTile id={o.id} size="sm" /><span><b>{o.product}</b> <span className="muted small">{KIND_LABEL[o.kind]}</span></span><Mark kind="unknown">{STATUS_LABEL[o.status].label}</Mark></li>
          ))}</ul>
        </section>
        <details className="card"><summary>All providers and recorded evidence</summary>
          <table className="tbl" style={{ marginTop: 10 }}><thead><tr><th>Product</th><th>Kind</th><th>Recorded status</th><th>Evidence</th></tr></thead>
            <tbody>{PROVIDERS.map((p) => <tr key={p.id}><td>{p.product}</td><td>{KIND_LABEL[p.kind]}</td><td>{STATUS_LABEL[p.status].label}<div className="small muted">{p.statusDetail}</div></td><td className="mono small">{p.evidence.join(", ")}</td></tr>)}</tbody></table>
          {d && <p className="small muted">This workspace: transport {d.transport} · {d.providers.map((p) => `${p.provider} ${p.state}${p.reason ? ` (${p.reason.replace(/_/g, " ")})` : ""}`).join(" · ")}</p>}
          <p className="small muted">Icons are original Oculet glyphs, not vendor logos. Listing a product implies no partnership or endorsement.</p>
        </details>
      </div>
    </AppShell>
  );
}

function AgentCard({ p }: { p: Principal }) {
  const pv = providerForRuntime(p.runtime);
  const connection = principalConnection(p);
  return (
    <article className="wf2">
      <ProviderTile id={pv?.id ?? ""} size="lg" />
      <div className="wf2-b">
        <b>{pv?.product ?? p.runtime}</b>
        <span className="small muted">{p.principal_id} · {p.permission}</span>
        <span><Mark kind={connection.ready ? "verified" : "unknown"}>
          {p.state === "configured_unverified" ? "Configured · not reporting yet" : connection.label}
        </Mark></span>
        {p.last_authenticated_at && <span className="small muted">Last authenticated {fmtDateTime(p.last_authenticated_at)}</span>}
        {pv && <span className="small">Project record: {STATUS_LABEL[pv.status].label.toLowerCase()}</span>}
      </div>
      <details className="dec-d"><summary>Observable</summary><span className="small">{p.activity_coverage.join(", ") || "—"}</span></details>
    </article>
  );
}

function SystemCard({ s, here }: { s: ProviderEntry; here?: { state: string; reason?: string } }) {
  return (
    <article className="wf2">
      <ProviderTile id={s.id} size="lg" />
      <div className="wf2-b">
        <b>{s.product}</b>
        <span><Mark kind="verified">{STATUS_LABEL[s.status].label}</Mark></span>
        <span className="small">{s.id === "github" ? "Reads verified. One integrated milestone title update read back." : "Reads verified. One unsent test draft read back."}</span>
        <span className="small muted"><Glyph name={here?.state === "ready" ? "verified" : "blocked"} size={10} /> This workspace: {here ? `${here.state}${here.reason ? ` · ${here.reason.replace(/_/g, " ")}` : ""}` : "not configured"}</span>
      </div>
      <details className="dec-d"><summary>Setup</summary><span className="small">Connecting needs owner authorization, the dedicated test account and a connector configuration on the backend.</span></details>
    </article>
  );
}

function DirectCard({ s, here }: { s: ProviderEntry; here?: DirectProviderStatus }) {
  const verified = s.status === "verified_direct_read";
  const scope = verified
    ? ["Read-only, one owner-approved meeting summary", "Kept in native Relate after reopening", "Manual repeat read matched; no background sync", "Wispr itself was never modified"]
    : ["Controlled MCP tests passed with native Relate persistence", "Authenticated access needs an eligible credential", "No live read yet"];
  return (
    <article className="wf2">
      <ProviderTile id={s.id} size="lg" />
      <div className="wf2-b">
        <b>{s.product}</b>
        <span className="small muted">{KIND_LABEL[s.kind]}</span>
        <span><Mark kind={verified ? "verified" : "unknown"}>{STATUS_LABEL[s.status].label}</Mark></span>
        <span className="small">{verified ? "Verified within its tested scope." : "Independent adapter; not yet connected to a live account."}</span>
        <span className="small muted"><Glyph name="unknown" size={10} /> {here
          ? `This workspace: authorization ${here.authorization.replace(/_/g, " ")}`
          : "This workspace: status unavailable"}</span>
        {here && <span className="small">{here.last_recorded_receipt
          ? `Last recorded receipt ${fmtDateTime(here.last_recorded_receipt.recorded_at)} · r${here.last_recorded_receipt.graph_revision}`
          : "No direct-read receipt in this workspace."}</span>}
      </div>
      <details className="dec-d"><summary>What was tested</summary>
        <ul className="small wf2-scope">{scope.map((x) => <li key={x}>{x}</li>)}</ul>
        <span className="small muted">Connecting from this page isn't available: the backend has no setup contract for this provider yet.</span>
      </details>
    </article>
  );
}

export { providerById };
