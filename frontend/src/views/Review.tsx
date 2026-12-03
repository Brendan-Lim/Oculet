import { useEffect, useMemo, useState } from "react";
import { useAdapter, useResource } from "../adapter/AdapterContext";
import type { Branch, ProposalDetail, Result, Simulation } from "../adapter/contract";
import { titleWithStored } from "../graph/model";
import { fmtDateTime, short } from "../graph/present";
import { Glyph, Mark, ProvenanceBadge } from "../lib/glyphs";
import { href, query } from "../lib/router";
import { Dialog, StateNote } from "../lib/ui";
import { StepRail, type StepState } from "../lib/viz";
import { AppShell } from "./AppShell";
import { stateMark } from "./Decisions";
import { isExternal, opText } from "./ParallelFutures";

const ACTIVE = ["approved", "prepared", "dispatching", "verifying"];
const REASON: Record<string, string> = {
  external_write_authorization_required: "This workspace has no write permit for the external test-account operation, so nothing was sent.",
  stale: "The business state changed after approval, so the backend refused to act.",
};

/** Execution as four honest steps. Each state comes from the returned approval and execution records; an
 *  acknowledgement never becomes "Checked", and provider effects count only with independent readback. */
export function ExecutionPanel({ detail, onReconcile, reconciling }: { detail: ProposalDetail; onReconcile?: () => void; reconciling?: boolean }) {
  const e = detail.execution as Record<string, any> | null;
  const a = detail.approval as Record<string, any> | null;
  const outcome: string | undefined = e?.outcome;
  const st = detail.proposal.state;
  const attempts: Record<string, any>[] = e?.attempts ?? [];
  const receipts: Record<string, any>[] = e?.internal_receipts ?? [];
  const ok = outcome === "verified_success";
  if (!a && !e) return <section className="card" aria-label="Execution"><h2>Execution</h2><p className="muted small">Nothing has been approved for this version.</p></section>;
  const step = (cond: boolean, failed: boolean, unknown = false): StepState => (failed ? "failed" : unknown ? "unknown" : cond ? "done" : "pending");
  const reval = e?.revalidation?.result;
  const blocked = outcome === "blocked" || st === "blocked";
  const steps: { title: string; state: StepState; detail?: React.ReactNode }[] = [
    { title: "Approved", state: a ? "done" : "pending", detail: a ? `by ${a.founder} · ${fmtDateTime(String(a.approved_at))} · valid until ${fmtDateTime(String(a.expires_at))}` : undefined },
    { title: "Revalidated", state: step(reval === "passed", !!reval && reval !== "passed" || st === "stale"), detail: reval ? `Policy, evidence and capacity rechecked against the current graph: ${reval}` : st === "stale" ? "Refused: the business state changed" : undefined },
    { title: "Applied", state: blocked ? "blocked" : step(receipts.length > 0 || attempts.length > 0, outcome === "failed", outcome === "unknown"),
      detail: blocked ? REASON[String(e?.reason)] ?? String(e?.reason ?? "Blocked by the backend").replace(/_/g, " ")
        : receipts.length ? `${receipts.length} internal change${receipts.length === 1 ? "" : "s"} recorded (r${receipts.map((r) => r.graph_revision).join(", r")})${attempts.length ? ` · ${attempts.length} provider attempt${attempts.length === 1 ? "" : "s"}` : " · no provider call"}` : undefined },
    { title: "Checked", state: blocked ? "pending" : step(ok, outcome === "failed" || outcome === "partial", outcome === "unknown"),
      detail: ok ? `${String(e?.verification_basis ?? "").replace(/_/g, " ") || "verified"}${(e?.final_conflicts as any[] | undefined)?.length ? " · " + (e!.final_conflicts as any[]).map((f) => `${f.detector} ${String(f.state).replace(/_/g, " ")}`).join(", ") : ""}` : outcome === "partial" ? "Some steps were not verified" : outcome === "unknown" ? "The outcome could not be confirmed; reconcile before retrying" : undefined },
  ];
  const needsReconcile = ["unknown", "partial", "failed"].includes(String(outcome ?? st)) || ["unknown", "partial"].includes(st);
  return (
    <section className="card" aria-label="Execution and verification">
      <h2>Execution</h2>
      <StepRail steps={steps} label="Execution steps" />
      {attempts.map((t, i) => {
        // Verification lives on the execution record, not on the attempt. A provider effect counts as verified only
        // with an actual provider, independent readback and a verified outcome.
        const v = (e?.verification ?? {}) as Record<string, any>;
        const readback = v.independent_readback === true;
        const actual = t.provider_evidence === "actual_provider";
        return (
          <div key={i} className="row small" style={{ marginTop: 4 }}>
            <ProvenanceBadge p={!actual ? "simulated_external" : readback && v.outcome === "verified_success" ? "verified_provider" : "provider_unverified"} />
            <span>{String(t.provider_request?.kind ?? "provider operation").replace(/_/g, " ")} · {v.outcome ? String(v.outcome).replace(/_/g, " ") : "not yet verified"} · {readback ? "read back independently" : "no independent readback"}</span>
          </div>
        );
      })}
      {needsReconcile && onReconcile && (
        <div className="row" style={{ marginTop: 12 }}>
          <button type="button" className="btn btn--outline btn--sm" onClick={onReconcile} disabled={reconciling}>{reconciling ? "Requesting…" : "Reconcile"}</button>
          <span className="small muted">Reads the current state back. It never retries an uncertain write.</span>
        </div>
      )}
      <details className="dec-d" style={{ marginTop: 8 }}><summary>Details</summary>
        <ol className="tl">{detail.history.map((h) => <li key={h.id}><span className="tl-dot"><Glyph name="arrow" size={10} /></span><span className="small">{h.state.replace(/_/g, " ")} · v{h.version} · #{h.sequence} · {h.actor} · {fmtDateTime(h.at)}</span></li>)}</ol>
        {a && <p className="mono small">approval {short(String(a.id), 16)} · branch {short(String(a.branch_id), 16)} · graph {short(String(a.graph_fingerprint), 12)} r{String(a.graph_revision)}</p>}
        {e && <p className="mono small">execution {short(String(e.id), 16)} · outcome {String(outcome ?? e.state)}{e.reason ? ` · reason ${e.reason}` : ""}{e.revalidation ? ` · source ${short(e.revalidation.source_fingerprint, 12)}` : ""}</p>}
      </details>
    </section>
  );
}

export default function Review({ path }: { path: string }) {
  const id = path.split("/")[3] ?? "";
  const q = query();
  const { adapter, refresh } = useAdapter();
  const [nonce, setNonce] = useState(0);
  const det = useResource((a) => a.proposal(id), [id, nonce]);
  const graph = useResource((a) => a.graph(100));
  const binding = { sim: q.get("sim"), branch: q.get("branch"), digest: q.get("digest") };
  const [sim, setSim] = useState<Result<Simulation> | null>(null);
  useEffect(() => { if (binding.sim) adapter.simulation(binding.sim).then(setSim); }, [binding.sim]); // eslint-disable-line react-hooks/exhaustive-deps
  const [minutes, setMinutes] = useState(30);
  const [confirm, setConfirm] = useState(false);
  const [dialog, setDialog] = useState<null | "approve" | "reject" | "defer" | "revoke">(null);
  const [submit, setSubmit] = useState<Result<unknown> | null>(null);
  const [busy, setBusy] = useState(false);

  const d = det.last?.data;
  const branch: Branch | undefined = sim?.ok ? sim.data.branches.find((b) => b.id === binding.branch) : undefined;
  const bindingProblem = useMemo(() => {
    if (!binding.sim) return "Compare this option in Parallel Futures before approving it.";
    if (sim && !sim.ok) return "The bound comparison is no longer available. Compare again.";
    if (sim?.ok && sim.data.state !== "evaluated") return `The bound comparison is ${sim.data.state}. Compare again.`;
    if (sim?.ok && !branch) return "The bound outcome is not part of that comparison.";
    if (branch && branch.operation_digest !== binding.digest) return "The exact change does not match the compared outcome.";
    if (branch && d && (branch.proposal_id !== d.proposal.id || branch.proposal_version !== d.proposal.version)) return "This option changed after the comparison. Compare again.";
    if (d && d.proposal.state !== "awaiting_review") return null;
    if (d && Date.parse(d.proposal.input.expires_at) <= Date.now()) return "This option has expired.";
    if (graph.last && branch && graph.last.data.graph_revision !== branch.source_graph_revision) return `The business state moved (r${branch.source_graph_revision} → r${graph.last.data.graph_revision}) since the comparison. Compare again.`;
    return null;
  }, [binding, sim, branch, d, graph.last]);

  useEffect(() => {
    if (!d || !ACTIVE.includes(d.proposal.state)) return;
    const t = setTimeout(() => setNonce((n) => n + 1), 1000);
    return () => clearTimeout(t);
  }, [d]);

  useEffect(() => {
    if (d?.proposal.state !== "awaiting_review") return;
    const timer = setTimeout(() => setNonce((n) => n + 1), Math.max(0, Date.parse(d.proposal.input.expires_at) - Date.now()));
    return () => clearTimeout(timer);
  }, [d?.proposal.state, d?.proposal.input.expires_at]);

  const send = async (decision: "approve" | "reject" | "defer" | "revoke") => {
    if (!d) return;
    setBusy(true);
    const body = decision === "approve"
      ? { proposal: { id: d.proposal.id, version: d.proposal.version }, decision, simulation_id: binding.sim!, branch_id: binding.branch!, operation_digest: binding.digest!, expires_at: new Date(Math.min(Date.now() + minutes * 60000, Date.parse(d.proposal.input.expires_at))).toISOString() }
      : { proposal: { id: d.proposal.id, version: d.proposal.version }, decision };
    const r = await adapter.review(body);
    setSubmit(r); setBusy(false); setDialog(null); setConfirm(false); setNonce((n) => n + 1); refresh();
  };
  const [reconciling, setReconciling] = useState(false);
  const reconcile = async () => { if (!d) return; setReconciling(true); const r = await adapter.reconcile({ id: d.proposal.id, version: d.proposal.version }); setSubmit(r); setReconciling(false); setNonce((n) => n + 1); };

  const ops = (d?.proposal.input.operations ?? []) as Record<string, unknown>[];
  const ents = graph.last?.data.entities ?? [];
  const ext = ops.filter(isExternal);
  const targets = d ? Object.keys(d.proposal.target_revisions).map((t) => { const e = ents.find((x) => x.id === t); return e ? titleWithStored(e) : t; }) : [];
  const awaiting = d?.proposal.state === "awaiting_review";
  return (
    <AppShell path={path} title="Review" crumbs={<><a href={href("/app/decisions")}>Decisions</a><span aria-hidden="true">/</span><b>Review</b></>}>
      <div className="page rv">
        {(!det.last || (det.result && !det.result.ok)) && <StateNote result={det.result} what="Proposal" />}
        {d && (
          <>
            <div>
              <div className="row">{stateMark(d.proposal.state)}</div>
              <h1 className="page-h">{d.proposal.input.title}</h1>
            </div>
            <section className="rv-what" aria-label="What will change">
              <h2>What will change</h2>
              <ul>{ops.map((op, i) => <li key={i}>{opText(op, ents)}{isExternal(op) && <> <Mark kind="sim">external</Mark></>}</li>)}</ul>
              <p className="small">Why: {d.proposal.input.expected_benefit}.{branch ? ` In the comparison it ${branch.resolved_or_no_longer_applicable.length ? "resolved " + branch.resolved_or_no_longer_applicable.map((f) => f.detector).join(", ") : "resolved nothing"} and ${branch.new_or_worsened.length ? "introduced " + branch.new_or_worsened.length + " new conflict(s)" : "introduced no new conflict"}.` : ""}</p>
              {ext.length > 0 && <p className="note note--sim"><Glyph name="lock" /> {ext.length} external write{ext.length === 1 ? "" : "s"} in a dedicated test account. It runs only if this workspace holds the exact write permit.</p>}
              {d.proposal.input.uncertainty.length > 0 && <p className="note">Uncertain: {d.proposal.input.uncertainty.join(" · ")}</p>}
            </section>
            {d.proposal.state === "expired" && <p className="note note--stale">This option expired on {fmtDateTime(d.proposal.input.expires_at)}. <a href={href("/app/decisions")}>See open proposals</a>.</p>}
            {awaiting && (
              <section className="card rv-decide" aria-label="Decision">
                {bindingProblem && <p className="note note--stale" role="alert"><Glyph name="stale" /> {bindingProblem} <a className="btn btn--outline btn--sm" href={href(`/app/futures?conflict=${d.proposal.input.conflicts[0]}&p=${d.proposal.id}:${d.proposal.version}`)}>{binding.sim ? "Compare again" : "Compare"}</a></p>}
                <label className="row" style={{ alignItems: "flex-start" }}>
                  <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} disabled={!!bindingProblem} style={{ marginTop: 4 }} />
                  <span>I approve exactly {ops.length === 1 ? "this change" : `these ${ops.length} changes`}, as compared, for <select aria-label="Approval valid for" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>{[15, 30, 60].map((m) => <option key={m} value={m}>{m} minutes</option>)}</select>.</span>
                </label>
                <div className="row">
                  <button type="button" className="btn btn--primary" disabled={!confirm || !!bindingProblem || busy} onClick={() => setDialog("approve")}>Approve</button>
                  <button type="button" className="btn btn--outline" disabled={busy} onClick={() => setDialog("defer")}>Defer</button>
                  <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => setDialog("reject")}>Reject</button>
                </div>
              </section>
            )}
            {d.proposal.state === "approved" && <div className="row"><button type="button" className="btn btn--outline btn--sm" onClick={() => setDialog("revoke")}>Revoke approval</button><span className="small muted">Only before execution starts.</span></div>}
            {submit && !submit.ok && <StateNote result={submit} what="Decision" />}
            <ExecutionPanel detail={d} onReconcile={reconcile} reconciling={reconciling} />
            <details className="card"><summary>Details</summary>
              <dl className="kv" style={{ marginTop: 10 }}>
                <dt>Option</dt><dd className="mono">{d.proposal.id} · v{d.proposal.version} · from r{d.proposal.graph_revision}</dd>
                <dt>Exact change</dt><dd className="mono">{d.proposal.operation_digest}</dd>
                <dt>Comparison</dt><dd className="mono">{binding.sim ? `${short(binding.sim, 16)} · outcome ${short(binding.branch, 16)} · ${short(binding.digest, 16)}` : "none bound"}{sim?.ok ? ` · ${sim.data.state} · r${sim.data.source_graph_revision}` : ""}</dd>
                <dt>Authority</dt><dd>{d.proposal.required_authority.map((x) => x.replace(/_/g, " ")).join(", ")} · integrations {d.proposal.integrations.join(", ") || "none"}</dd>
                <dt>Expires</dt><dd>{fmtDateTime(d.proposal.input.expires_at)} · proposed by {d.proposal.proposer} ({d.proposal.proposer_role})</dd>
              </dl>
            </details>
          </>
        )}
      </div>
      <Dialog open={!!dialog} title={dialog === "approve" ? "Approve this exact change?" : dialog === "reject" ? "Reject this option?" : dialog === "defer" ? "Defer this option?" : "Revoke this approval?"} onClose={() => setDialog(null)}>
        {dialog === "approve" && d ? (
          <div className="rv-dlg">
            <ul>{ops.map((op, i) => <li key={i}>{opText(op, ents)}{isExternal(op) ? " · external test-account write" : ""}</li>)}</ul>
            <dl className="kv"><dt>Affects</dt><dd>{targets.join(", ")}</dd><dt>You authorize</dt><dd>{d.proposal.required_authority.map((x) => x.replace(/_/g, " ")).join(", ")} for {minutes} minutes</dd>
              <dt>External</dt><dd>{ext.length ? `${ext.length} write(s), only with an exact write permit` : "None"}</dd></dl>
            <p className="small">Oculet rechecks policy, evidence and capacity first and may refuse.</p>
            <p className="small">Approval ends no later than the proposal expiry at {fmtDateTime(d.proposal.input.expires_at)}.</p>
          </div>
        ) : <p>{dialog === "reject" ? "Closed without any change." : dialog === "defer" ? "Kept for later review." : "Withdrawn before execution."}</p>}
        <div className="row"><button type="button" className="btn btn--primary" disabled={busy} onClick={() => dialog && send(dialog)}>{busy ? "Sending…" : "Confirm"}</button><button type="button" className="btn btn--ghost" onClick={() => setDialog(null)}>Cancel</button></div>
      </Dialog>
    </AppShell>
  );
}
