import { useResource } from "../adapter/AdapterContext";
import type { Metric } from "../adapter/contract";
import { fmtDateTime } from "../graph/present";
import { Mark } from "../lib/glyphs";
import { ReadStamp, StateNote } from "../lib/ui";
import { CapacityBar } from "../lib/viz";
import { AppShell } from "./AppShell";

const GROUPS: { title: string; names: [string, string][] }[] = [
  { title: "Conflicts", names: [["open_conflicts", "Open"], ["potential_conflicts", "Possible"], ["founder_attention", "Need you"]] },
  { title: "Decisions", names: [["resolutions_awaiting_review", "Waiting"], ["resolutions_approved", "Approved"], ["stale_approvals", "Stale"], ["rejected_resolutions", "Rejected"]] },
  { title: "Outcomes", names: [["verified_internal_resolution_operations", "Verified internal changes"], ["verified_provider_operations", "Verified provider operations"], ["verified_simulated_provider_operations", "Simulated provider operations"], ["partial_resolution_outcomes", "Partial"], ["unknown_execution_outcomes", "Unknown"], ["resolution_reconciliation_backlog", "Awaiting reconciliation"]] },
  { title: "Business", names: [["customer_commitments", "Customer commitments"], ["upcoming_milestones", "Upcoming milestones"], ["overdue_milestones", "Overdue milestones"], ["potential_leads", "Potential leads"], ["qualified_leads", "Qualified leads"]] },
  { title: "Workforce", names: [["observed_agents", "Agents seen in records"], ["connected_agents", "Agents reporting now"]] },
];

function CountBars({ rows }: { rows: { label: string; m?: Metric }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.m?.value ?? 0));
  return (
    <div className="cnt" role="list">
      {rows.map(({ label, m }) => (
        <div key={label} className="cnt-r" role="listitem" aria-label={`${label}: ${m?.value ?? "unknown"}`} title={m ? `${m.definition} · ${m.source_records.length} source records · r${m.graph_revision}` : "Not returned"}>
          <span className="cnt-l">{label}{m && m.completeness !== "recorded_scope" && <small>{m.completeness === "process_local" ? "since server start" : m.completeness.replace(/_/g, " ")}</small>}</span>
          <span className="cnt-t">{m?.value != null && m.value > 0 && <span style={{ width: `${(m.value / max) * 100}%` }} />}</span>
          <span className="cnt-v">{m?.value ?? "—"}</span>
        </div>
      ))}
    </div>
  );
}

/** Business metrics (WF-12): every bar is a returned value with its definition and sources one hover or tap away.
 *  No history is invented, so there are no trend charts. */
export default function Metrics({ path }: { path: string }) {
  const m = useResource((a) => a.metrics());
  const data = m.last?.data;
  const by = new Map((data?.metrics ?? []).map((x) => [x.name, x]));
  const known = new Set(GROUPS.flatMap((g) => g.names.map((n) => n[0])));
  const extra = (data?.metrics ?? []).filter((x) => !known.has(x.name));
  const resources = (data?.resources ?? []) as Record<string, any>[];
  return (
    <AppShell path={path} title="Metrics" stamp={<ReadStamp revision={data?.graph_revision} readAt={m.last?.readAt} loading={m.loading} />}
      crumbs={<><span>Workspace</span><span aria-hidden="true">/</span><b>Metrics</b></>}>
      <div className="page">
        <h1 className="page-h">Metrics</h1>
        {(!m.last || (m.result && !m.result.ok)) && <StateNote result={m.result} what="Metrics" />}
        {data && (
          <div className="met-g">
            {resources.length > 0 && (
              <section className="card" aria-label="Resources">
                <h2>Resources</h2>
                {resources.map((r, i) => r.capacity != null
                  ? <div key={i} style={{ marginBottom: 12 }}><b className="small">{String(r.title ?? r.resource_id ?? "Resource")}</b><CapacityBar capacity={Number(r.capacity)} held={Number(r.capacity) - Number(r.available ?? r.capacity)} unit={String(r.unit ?? "units").replace(/_/g, " ")} /></div>
                  : <pre key={i} className="mono small">{JSON.stringify(r)}</pre>)}
                {data.resource_completeness && data.resource_completeness !== "recorded_scope" && <Mark kind="partial">{data.resource_completeness.replace(/_/g, " ")}</Mark>}
              </section>
            )}
            {GROUPS.map((g) => (
              <section key={g.title} className="card" aria-label={g.title}>
                <h2>{g.title}</h2>
                <CountBars rows={g.names.map(([n, l]) => ({ label: l, m: by.get(n) }))} />
              </section>
            ))}
            {extra.length > 0 && <section className="card"><h2>Other</h2><CountBars rows={extra.map((x) => ({ label: x.name.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()), m: x }))} /></section>}
          </div>
        )}
        {data && (
          <details className="card"><summary>Definitions and sources</summary>
            <table className="tbl" style={{ marginTop: 10 }}><thead><tr><th>Metric</th><th>Definition</th><th>Value</th><th>Sources</th><th>Scope</th></tr></thead>
              <tbody>{data.metrics.map((x) => <tr key={x.name}><td className="mono">{x.name}</td><td>{x.definition}</td><td>{x.value ?? "—"}</td><td className="mono">{x.source_records.slice(0, 3).join(", ") || "—"}{x.source_records.length > 3 ? "…" : ""}</td><td>{x.completeness.replace(/_/g, " ")}</td></tr>)}</tbody></table>
            <p className="small muted">Computed {fmtDateTime(data.computed_at)} at r{data.graph_revision}. A connected view of recorded state, not a CRM or ledger.</p>
          </details>
        )}
      </div>
    </AppShell>
  );
}
