import { useResource } from "../adapter/AdapterContext";
import { fmtDateTime, short } from "../graph/present";
import { href } from "../lib/router";
import { Empty, StateNote } from "../lib/ui";
import { AppShell } from "./AppShell";
import { stateMark } from "./Decisions";

/** Execution, verification and reconciliation overview. Lists every decided proposal with its backend state; detail and
 *  the founder-controlled reconciliation request live on each review page. */
export default function Execution({ path }: { path: string }) {
  const all = useResource((a) => a.proposals(null));
  const m = useResource((a) => a.metrics());
  const items = (all.last?.data.proposals ?? []).filter((p) => p.state !== "awaiting_review");
  const metric = (n: string) => m.last?.data.metrics.find((x) => x.name === n)?.value ?? "—";
  return (
    <AppShell path={path} title="Execution" crumbs={<><span>Founder</span><span aria-hidden="true">/</span><b>Execution and reconciliation</b></>}>
      <div className="page">
        <div>
          <h1 className="page-h">Execution</h1>
          <p className="page-lead">What ran, what was checked, and what is still uncertain.</p>
        </div>
        <div className="grid3">
          {[["unknown_execution_outcomes", "Unknown outcomes"], ["partial_resolution_outcomes", "Partial outcomes"], ["resolution_reconciliation_backlog", "Reconciliation backlog"], ["stale_approvals", "Stale approvals"], ["verified_internal_resolution_operations", "Verified internal operations"], ["verified_provider_operations", "Verified provider operations"]].map(([k, l]) => (
            <div key={k} className="met"><span className="met-v">{metric(k)}</span><span className="met-n">{l}</span></div>
          ))}
        </div>
        {(!all.last || (all.result && !all.result.ok)) && <StateNote result={all.result} what="Proposals" />}
        {all.last && items.length === 0 && <Empty title="Nothing has been decided yet">Approved, rejected, deferred and executed proposals will appear here.</Empty>}
        {items.length > 0 && (
          <div className="card tbl-wrap">
            <table className="tbl">
              <thead><tr><th>Proposal</th><th>State</th><th>Source</th><th>Updated</th><th /></tr></thead>
              <tbody>{items.map((p) => (
                <tr key={p.id}><td><b>{p.title}</b><div className="mono muted">{short(p.id)} · v{p.version}</div></td><td>{stateMark(p.state)}</td><td className="mono">r{p.graph_revision}</td><td className="mono">{fmtDateTime(p.updated_at)}</td>
                  <td><a className="btn btn--outline btn--sm" href={href(`/app/review/${p.id}`)}>Inspect</a></td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>
    </AppShell>
  );
}
