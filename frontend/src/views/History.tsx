import H from "../content/historical-launch.v1.json";
import { fmtDate } from "../graph/present";
import { Glyph, Mark, Verif } from "../lib/glyphs";
import { DateCompare } from "../lib/viz";
import { ProviderTile } from "../providers/ProviderIcon";
import { AppShell } from "./AppShell";



export default function History({ path }: { path: string }) {
  const rr = H.release_report, cr = H.context_readback;
  const pv = (r: string) => (r === "claude-code" ? "claude-code" : r === "codex" ? "codex" : "");
  return (
    <AppShell path={path} title="Recorded history" crumbs={<><span>Workspace</span><span aria-hidden="true">/</span><b>Recorded history</b></>}>
      <div className="page">
        <div>
          <div className="label">Recorded case · first live agent run</div>
          <h1 className="page-h">A launch date changed. <span className="serif-unk">Oculet could not confirm the conflict.</span></h1>
          <p className="page-lead">Claude Code and Codex reported over MCP in an earlier local test. This is the record of that run, read only. It is not the sample scenario.</p>
        </div>
        <div className="grid2">
          <section className="card" aria-label="What was reported">
            <h2>What was reported</h2>
            <ol className="hist-l">
              {H.receipts.map((r, i) => (
                <li key={i}><ProviderTile id={pv(r.runtime)} size="sm" /><span><b>{r.tool.replace(/_/g, " ")}</b> <span className="muted small">{r.runtime === "claude-code" ? "Claude Code" : "Codex"} · revision {r.graph_revision} · {r.status}</span></span></li>
              ))}
            </ol>
            <p className="small muted">{H.automatic_observations.length} automatic observations were also recorded by Claude Code's hook observer.</p>
          </section>
          <section className="card hist-unk" aria-label="Result">
            <Mark kind="unknown">Unknown · not confirmed</Mark>
            <DateCompare a={cr.training_due} b={rr.available_at} aLabel="Training due" bLabel="Release available (agent claim)" conflict={null} />
            <p className="ib-h">The dates look incompatible, but the release date came only from an agent's claim.</p>
            <dl className="kv">
              <dt>Release date</dt><dd>{fmtDate(rr.available_at)} · <Verif v={rr.verification} /></dd>
              <dt>Training due</dt><dd>{fmtDate(cr.training_due)}</dd>
              <dt>Unverified</dt><dd>The release availability: no observed fact or founder confirmation backed it</dd>
              <dt>Missing</dt><dd>An observed or founder-confirmed release date</dd>
              <dt>Why unknown</dt><dd>{H.documented_reason.text}</dd>
            </dl>
          </section>
        </div>
        <details className="card">
          <summary><Glyph name="search" size={11} /> Sources</summary>
          <dl className="kv" style={{ marginTop: 10 }}>
            <dt>Capture</dt><dd className="mono">{H.source.path}</dd>
            {H.source.sha256 && <><dt>SHA-256</dt><dd className="mono">{H.source.sha256}</dd></>}
            <dt>Readback</dt><dd>Codex read revision {cr.codex_read_revision}; Claude read Codex's decision: {String(cr.claude_read_codex_decision)}; graph reopened at revision {cr.reopen_graph_revision}</dd>
            <dt>Reason source</dt><dd className="mono">{H.documented_reason.source}</dd>
            <dt>Mode</dt><dd>{rr.mode.replace(/_/g, " ").toLowerCase()} · {rr.origin.replace(/_/g, " ").toLowerCase()}</dd>
          </dl>
        </details>
      </div>
    </AppShell>
  );
}
