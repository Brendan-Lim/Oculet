import { useEffect, useMemo, useRef, useState } from "react";
import { readClock, stageDuration, usePlayback, type Clock } from "../lib/playback";
import { Lockup, Mascot } from "../brand/Mascot";
import { BRAND, pageTitle, type MascotState } from "../brand/brand";
import { prefersReducedMotion } from "../brand/oc";
import { GraphCanvas } from "../graph/GraphCanvas";
import { GraphLegend } from "../graph/GraphLegend";
import { layoutIslands } from "../graph/layout";
import { titleOf } from "../graph/model";
import { marksFromFindings } from "../graph/present";
import { Glyph, Mark } from "../lib/glyphs";
import { CapacityBar, DateCompare, PathChain } from "../lib/viz";
import { go, href } from "../lib/router";
import { ProviderTile } from "../providers/ProviderIcon";
import { NAMES } from "../content/presentation";
import { providerById } from "../providers/registry";
import { JourneyFutures } from "./JourneyFutures";
import { initWasm, snapshot, toDependencyPath, type Snapshot } from "../adapter/public/journey";
import { CASES, EXPORT_VERSION, SCENARIOS, STAGES, fmt, type ScenarioDef } from "../adapter/public/scenarios";
import type { CaseInput } from "../adapter/public/engine";


const HOST = (s: Snapshot | null): MascotState => {
  if (!s) return "idle";
  if (s.stage === 1) return "hello";
  if (s.stage === 6) return s.initial === "confirmed" ? "alert" : "observe";
  if (s.stage === 7) return "futures";
  if (s.stage === 10) return s.finalState === "resolved_by_state" || s.finalState === "no_longer_applicable" ? "hello" : "observe";
  return s.stage >= 2 && s.stage <= 5 ? "observe" : "idle";
};

/** Business-language stage headings per scenario (the rail keeps the canonical ten-stage names). */
const HEAD: Record<ScenarioDef["key"], string[]> = {
  launch: ["The team plans Release 2.0", "Engineering delays the release", "Release update received", "Relate records the new date", "Who does the change reach?", "Launch conflict detected", "Compare possible outcomes", "Review decision", "Decision applied", "Business context updated"],
  budget: ["Two agents plan spending", "Marketing reserves budget", "Reservation received", "Relate records the reservation", "Who does the reservation reach?", "Budget limit exceeded", "Compare possible outcomes", "Review decision", "Decision applied", "Business context updated"],
  prospect: ["A prospect is in play", "The prospect asks for a feature", "Reply received", "Relate records the capability", "Who depends on the capability?", "Incompatible commitment detected", "Compare possible outcomes", "Review decision", "Decision applied", "Business context updated"],
};
const AGENT_PROVIDER: Record<string, string> = { "Engineering agent": "claude-code", "Marketing agent": "codex", "Sales agent": "codex" };

/** Guided ten-stage journeys for DEMO-A/B/C on Relate WASM. Route: #/demo/<launch|budget|prospect>/<stage>?case=<id> */
export default function Journey({ path }: { path: string }) {
  const [, , key = "launch", st = "1"] = path.split("/");
  const def = SCENARIOS.find((s) => s.key === key) ?? SCENARIOS[0];
  const stage = Math.min(10, Math.max(1, Number(st) || 1));
  const params = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const variants = CASES.filter((c) => c.scenario === def.id);
  const caseId = params.get("case") && variants.some((v) => v.id === params.get("case")) ? params.get("case")! : variants[0].id;
  const base = variants.find((v) => v.id === caseId)!;
  const [edits, setEdits] = useState<Partial<CaseInput>>({});
  const input: CaseInput = useMemo(() => ({ ...stripNative(base), ...edits }), [base, edits]);
  const [choice, setChoice] = useState<string | null>(null);
  const [appliedChoice, setAppliedChoice] = useState<string | null>(null);
  const [initMs, setInitMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const narrow = typeof window !== "undefined" && window.matchMedia("(max-width: 760px)").matches;
  const [showGraph, setShowGraph] = useState(!narrow);
  const reduced = prefersReducedMotion();

  useEffect(() => { document.title = pageTitle(`Demo · ${def.title}`); }, [def]);
  useEffect(() => { initWasm().then(setInitMs).catch((e) => setError(String(e?.message ?? e))); }, []);
  useEffect(() => { setEdits({}); setChoice(null); setAppliedChoice(null); }, [def.key, caseId]);
  const branch = stage >= 9 ? appliedChoice : choice;
  const edited = Object.keys(edits).length > 0;
  const snap = useMemo(() => { if (initMs == null) return null; try { return snapshot(def, input, stage, branch, !edited); } catch (e) { setError(String((e as Error).message)); return null; } }, [initMs, def, input, stage, branch, edited]);

  const choiceValid = !!choice && (snap?.branches2 ?? snap?.branches ?? []).some((b) => b.id === choice);
  const requiresChoice = stage === 8 && (!snap || snap.initial === "confirmed");
  const to = (s: number) => {
    if (requiresChoice && s > 8) {
      if (!choiceValid) return;
      setAppliedChoice(choice);
    }
    go(`/demo/${def.key}/${Math.min(10, Math.max(1, s))}?` + new URLSearchParams({ case: caseId, ...(params.get("play") ? { play: "1" } : {}) }).toString());
  };
  // Playback (final polish §5): the reading timer starts only once this stage's computation has produced its content.
  const ready = !!snap && snap.stage === stage && !error;
  const duration = stageDuration(stage, { alternatives: (snap?.branches?.length ?? 0), staleRound: !!snap?.branches2, paths: snap?.paths?.length ?? 0 });
  const pb = usePlayback(stage, ready, duration, () => {
    // an outdated timer never navigates: advance only while this journey stage is still the current route
    if (location.hash.split("?")[0] === `#/demo/${def.key}/${stage}`) to(stage + 1);
  }, params.get("play") === "1");
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,select,textarea,.oc-flow")) return;
      if (e.key === "ArrowRight") { e.preventDefault(); to(stage + 1); }
      if (e.key === "ArrowLeft") { e.preventDefault(); to(stage - 1); }
    };
    window.addEventListener("keydown", on); return () => window.removeEventListener("keydown", on);
  });
  // opening evidence or the editor pauses playback ("toggle" does not bubble, so listen in the capture phase)
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = cardRef.current; if (!el) return;
    const on = (e: Event) => { const d = e.target as HTMLDetailsElement; if (d.open) pb.pause(d.classList.contains("jr-edit") ? "edit" : "evidence"); };
    el.addEventListener("toggle", on, true); return () => el.removeEventListener("toggle", on, true);
  }, [pb.pause]);
  const edit = (e: Partial<CaseInput>) => { pb.pause("edit"); setChoice(null); setAppliedChoice(null); setEdits(e); };

  const layout = useMemo(() => (snap ? layoutIslands(snap.projection, { targetAspect: 1.8 }) : null), [snap?.projection]); // eslint-disable-line react-hooks/exhaustive-deps
  const highlight = useMemo(() => {
    if (!snap) return undefined;
    const reached = new Set<string>(), hot = new Set<string>(), conflictEdges = new Set<string>(), hit = new Set<string>();
    if (snap.paths && snap.stage >= 5) for (const p of snap.paths) { p.forEach((x) => reached.add(x)); toDependencyPath(p).relationship_ids.forEach((r) => hot.add(r)); }
    if (snap.finding?.classification === "confirmed" && snap.stage >= 6) { snap.def.findingEntities.forEach((x) => hit.add(x)); for (const p of snap.paths ?? []) if (snap.def.findingEntities.every((x) => p.includes(x))) toDependencyPath(p).relationship_ids.forEach((r) => conflictEdges.add(r)); }
    const changed = snap.stage >= 4 ? new Map([[snap.def.id === "DEMO-B" ? "budget" : "release", { now: snap.def.id === "DEMO-A" ? "available " + fmt(snap.state.available as string) : snap.def.id === "DEMO-B" ? `${snap.state.balance} of ${snap.state.capacity} left` : "capability " + String(snap.state.capability ?? "unknown") }]]) : undefined;
    return { reached, hotEdges: hot, conflictEdges, hit, changed, impact: snap.stage === 5 ? { edgeIds: hot, play: 5 + (snap.paths?.length ?? 0), runs: 1 } : undefined };
  }, [snap]);
  const futuresView = !!snap && (stage === 7 || stage === 8) && !!snap.branches?.length;
  const marks = useMemo(() => (snap?.finding && snap.stage >= 6 && snap.finding.classification !== "clear" ? marksFromFindings([snap.finding]) : new Map()), [snap]);

  return (
    <div className="jr">
      <header className="jr-top">
        <a href={href("/")} className="jr-brand"><Lockup size={26} /></a>
        <nav className="seg jr-scen" aria-label="Scenarios">
          {SCENARIOS.map((s) => <a key={s.key} href={href(`/demo/${s.key}/1`)} aria-current={s.key === def.key ? "page" : undefined}>{s.short}</a>)}
        </nav>
        <div className="row jr-labels">
          <details className="jr-ctxd" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) pb.pause("evidence"); }}>
            <summary className="chip chip--demo"><Glyph name="hypo" size={11} /> Interactive demo · sample company</summary>
            <div className="jr-ctxd-b" role="note">
              <p><b>Computed here.</b> Every stage runs in this browser. Relate WASM holds the graph, follows the dependency paths and keeps each outcome in its own isolated copy. Oculet's own deterministic rules decide what counts as a conflict.</p>
              <p><b>Synthetic.</b> The company, people and dates are a sample. Edit them under “Try your own numbers” and every stage recomputes.</p>
              <p><b>Simulated.</b> External effects, such as an email draft, are labelled where they occur and never sent. This page contacts no provider and needs no sign-in.</p>
            </div>
          </details>
        </div>
      </header>
      <div className="jr-body">
        <ol className="jr-rail" aria-label="Journey stages">
          {STAGES.map((t, i) => (
            <li key={t}><a href={href(`/demo/${def.key}/${i + 1}?case=${caseId}`)} aria-current={stage === i + 1 ? "step" : undefined} className={stage > i + 1 ? "is-done" : ""}>
              <span className="jr-n">{i + 1}</span><span>{t}</span></a></li>
          ))}
        </ol>
        <main className="jr-main" id="main">
          <div className="jr-card" ref={cardRef}>
            <div className="oc-host">
              <Mascot state={HOST(snap)} scale={narrow ? 2 : 3} label={`Oculet, the cyclops, ${HOST(snap) === "alert" ? "alerting on a confirmed conflict" : "guiding the demo"}`} />
              <div>
                <div className="label">{def.title} · {stage} of 10</div>
                <h1 className="jr-h">{stageHeading(def, stage, snap)}</h1>
              </div>
            </div>
            {stage === 1 && <p className="jr-ctx">Explore {BRAND.product} with a sample company. Decisions run through Relate in your browser.</p>}
            {error && <div className="state-note is-error" role="alert"><b>Relate could not start in this browser.</b><p>{error}. Nothing is shown in its place.</p></div>}
            {!snap && !error && <div className="state-note" role="status"><span className="spinner" aria-hidden="true" />Starting Relate in your browser…</div>}
            {snap && stage >= 9 && snap.approval && !appliedChoice && <p className="chip chip--demo">Recorded scenario choice</p>}
            {snap && <StageBody snap={snap} onChoose={setChoice} waiting={pb.waiting} chosen={choiceValid} />}
            {snap && [4, 5, 6, 7].includes(stage) && <RelateReadout snap={snap} initMs={initMs} edited={Object.keys(edits).length > 0} />}
            <ProgressRail def={def} caseId={caseId} stage={stage} clock={pb.clock} duration={duration} playing={pb.playing} running={pb.running} waiting={pb.waiting} reason={pb.reason} reduced={reduced} />
            <div className="jr-ctl">
              <button type="button" className="btn btn--outline btn--sm" onClick={() => to(stage - 1)} disabled={stage === 1}>Back</button>
              <button type="button" className="btn btn--primary btn--sm" onClick={() => to(stage + 1)} disabled={stage === 10 || (requiresChoice && !choiceValid)}>{stage === 10 ? "Done" : NEXT[stage - 1]}</button>
              <button type="button" className="btn btn--ghost btn--sm" aria-pressed={pb.playing} disabled={stage === 10} onClick={() => (pb.playing ? pb.pause("user") : pb.play())}><Glyph name={pb.playing ? "pause" : "play"} />{pb.playing ? "Pause" : pb.reason ? "Resume" : "Play"}</button>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => { pb.stop(); setEdits({}); setChoice(null); setAppliedChoice(null); to(1); }}>Reset</button>
            </div>
            {snap && <HowRelate snap={snap} initMs={initMs} />}
            <InputEditor def={def} variants={variants} caseId={caseId} input={input} edits={edits} setEdits={edit} onCase={(id) => { edit({}); go(`/demo/${def.key}/${stage}?case=${id}`); }} />
          </div>
          <section className="jr-stage" aria-label={futuresView ? "Parallel Futures" : "Company graph"}>
            <div className="row jr-stage-h">
              <span className="label">{futuresView ? `Parallel Futures · from revision ${snap?.revision}` : `Company graph · revision ${snap?.revision ?? "—"}`}</span>
              <button type="button" className="btn btn--ghost btn--sm" aria-pressed={showGraph} onClick={() => setShowGraph((v) => !v)}>{showGraph ? "Show as a list" : "Show graph"}</button>
            </div>
            {snap && futuresView && showGraph && <div className="jr-futgraph"><JourneyFutures snap={snap} chosen={stage === 8 && choiceValid ? choice : null} /></div>}
            {snap && layout && showGraph && !futuresView && (
              <div className="jr-canvas">
                <GraphCanvas projection={snap.projection} layout={layout} marks={marks} view="story" selected={null} onSelect={() => {}} highlight={highlight}
                  frameKey={def.key} label={`${def.title} graph at stage ${stage}`} />
                <GraphLegend />
              </div>
            )}
            {snap && !showGraph && <RecordList snap={snap} />}
          </section>
        </main>
      </div>
    </div>
  );
}

const NEXT = ["See what happens", "Receive the update", "Record it in Relate", "Follow the dependencies", "Check the rules", "Compare outcomes", "Review a decision", "Apply it", "See the result", "Done"];

function stripNative(c: CaseInput & { native?: unknown }): CaseInput { const { native: _n, ...rest } = c as CaseInput & { native?: unknown }; return rest; }


function name(snap: Snapshot, id: string) { const e = snap.projection.entities.find((x) => x.id === id); return e ? titleOf(e) : id; }

function stageHeading(def: ScenarioDef, stage: number, snap: Snapshot | null) {
  if (stage === 6 && snap && snap.initial !== "confirmed") return snap.initial === "unknown" ? "Not enough evidence to decide" : "No conflict";
  if (stage === 9 && snap?.approval !== "completed") return "Execution outcome";
  return HEAD[def.key][stage - 1];
}
/** Plain-language facts for the current computed state (values only from the WASM state). */
function Facts({ snap }: { snap: Snapshot }) {
  const s = snap.state;
  const rows: [string, string][] = snap.def.id === "DEMO-A"
    ? [["Release available", fmt(s.available as string)], ["Onboarding due", fmt(s.due as string)], ["Commitment", s.status === "withdrawn" ? "withdrawn" : "active"]]
    : snap.def.id === "DEMO-B"
      ? [["Approved budget", `${s.capacity} credits`], ["Held", `${s.held} credits`], ["Remaining", `${s.balance} credits`]]
      : [["Audit log export", String(s.capability ?? "not recorded")], ["Pilot promise", String(s.status)], ["Prospect", `${s.lead} lead`]];
  return <dl className="jr-facts">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

function Visual({ snap }: { snap: Snapshot }) {
  const s = snap.state, i = snap.input;
  if (snap.def.id === "DEMO-A" && s.available && s.due) return <DateCompare a={s.due as string} b={s.available as string} aLabel="Onboarding due" bLabel="Release available" conflict={snap.initial === "confirmed" && snap.stage < 9} />;
  if (snap.def.id === "DEMO-B") return <CapacityBar capacity={s.capacity as number} held={s.held as number} requested={snap.initial === "confirmed" && snap.stage >= 6 && snap.stage < 9 ? i.requested : undefined} unit="credits" />;
  if (snap.def.id === "DEMO-C") return (
    <div className="jr-cap"><span className="vch-n">{name(snap, "contract")}</span><Glyph name="arrow" size={12} /><span className={`vch-n${["withdrawn", "unavailable", "cancelled"].includes(String(s.capability)) ? " is-x" : ""}`}>{name(snap, "release")}: {String(s.capability ?? "not recorded")}</span></div>
  );
  return null;
}

function JourneyPath({ snap, nodes }: { snap: Snapshot; nodes: string[] }) {
  const relationships = new Map(snap.projection.relationships.map((r) => [r.id, r]));
  return <PathChain path={toDependencyPath(nodes)} relationships={relationships} name={(id) => name(snap, id)} />;
}

function RecordList({ snap }: { snap: Snapshot }) {
  return (
    <ol className="paths" aria-label="Records and dependency paths">
      {snap.paths?.map((p, i) => <li key={"p" + i} className="pc"><div className="pc-h"><span>Path {i + 1}</span></div><JourneyPath snap={snap} nodes={p} /></li>)}
      {snap.projection.entities.filter((e) => e.kind !== "BusinessFunction").map((e) => (
        <li key={e.id} className="pc"><div className="pc-h"><span>{titleOf(e)}</span><span className="label">{e.kind}</span></div></li>
      ))}
    </ol>
  );
}

function StageBody({ snap, onChoose, waiting, chosen }: { snap: Snapshot; onChoose: (id: string) => void; waiting?: boolean; chosen?: boolean }) {
  const d = snap.def, i = snap.input;
  switch (snap.stage) {
    case 1: return (<div className="jr-txt"><p className="jr-lead">Every agent is doing its job, from its own context.</p>
      <ul className="jr-agents">{d.agents.map((a) => <li key={a.role}><ProviderTile id={AGENT_PROVIDER[a.role] ?? ""} size="md" /><span><b>{a.role}</b> <span className="muted small">{providerById(AGENT_PROVIDER[a.role] ?? "")?.product ?? ""}</span><span className="small">“{a.belief}”</span></span></li>)}</ul></div>);
    case 2: return (<div className="jr-txt"><p className="jr-lead">{d.event.text(i)}</p><p className="small muted">Reported by {d.event.who}.</p></div>);
    case 3: return (<div className="jr-txt"><p className="jr-lead">{d.observation.tool === "reserve_budget" ? "The reservation arrives through Oculet's controlled path." : d.id === "DEMO-C" ? "The reply arrives in the demo inbox." : "The update arrives over MCP."}</p>
      <details className="jr-d"><summary>Message</summary><pre className="jr-code"><b>{d.observation.tool}</b>({JSON.stringify(d.observation.request(i), null, 2)})</pre><p className="small muted">Demo event: {d.observation.channel}.</p></details></div>);
    case 4: return (<div className="jr-txt"><p className="jr-lead">Relate stores the change as revision {snap.revision}.</p><Visual snap={snap} /><Facts snap={snap} /></div>);
    case 5: return (<div className="jr-txt"><p className="jr-lead">The change reaches {snap.paths?.length ?? 0} connected record{snap.paths?.length === 1 ? "" : "s"}.</p>
      <ol className="jr-paths">{snap.paths?.map((p, k) => <li key={k}><JourneyPath snap={snap} nodes={p} /></li>)}</ol></div>);
    case 6: return (<div className="jr-txt">
      {snap.initial === "confirmed" && <><Mark kind="confirmed">{d.detectorName} conflict · confirmed</Mark><p className="jr-lead conf">{conflictSentence(snap)}</p><Visual snap={snap} /></>}
      {snap.initial === "clear" && <><Mark kind="clear">No conflict</Mark><p className="jr-lead">The rule holds for these dates and amounts. Nothing needs you.</p><Visual snap={snap} /></>}
      {snap.initial === "unknown" && <><Mark kind="unknown">Unknown</Mark><p className="jr-lead">A required value is missing, so Oculet can't confirm or rule out a conflict. It asks for the evidence instead of guessing.</p></>}</div>);
    case 7: return (<div className="jr-txt">{!snap.branches ? <p className="jr-lead">{snap.initial === "unknown" ? "Nothing to compare until the missing evidence arrives." : "Nothing to compare: there is no conflict."}</p> : (<>
      <p className="jr-lead hypo">{snap.branches.length} possible outcomes, each in its own copy of the graph.</p>
      <Branches list={snap.branches} snap={snap} />
      {snap.staleAttempt === "stale" && <p className="note note--stale"><Glyph name="stale" /> Another {i.intervening} credits were reserved while you compared. That comparison is now <b>stale</b> and can't be approved. Fresh outcomes:</p>}
      {snap.staleAttempt === "blocked" && <p className="note">The incoming reservation was refused. No earlier outcome was applied.</p>}
      {snap.branches2 && <Branches list={snap.branches2} snap={snap} />}</>)}</div>);
    case 8: return (<div className="jr-txt">{!snap.choice ? <p className="jr-lead">Nothing to approve.</p> : (<>
      <p className="jr-lead">Choose one exact outcome to approve.</p>
      {waiting && <p className="note jr-wait" role="status"><Glyph name="founder" size={12} /> Playback is waiting for you. Pick an outcome, then choose <b>Apply it</b>. The demo never decides for you.</p>}
      <div className="jr-choices" role="radiogroup" aria-label="Choose an outcome">{(snap.branches2 ?? snap.branches ?? []).map((b) => (
        <button key={b.id} data-branch-id={b.id} type="button" role="radio" aria-checked={!!chosen && snap.choice === b.id} className={`jr-choice${chosen && snap.choice === b.id ? " is-on" : ""}`} onClick={() => onChoose(b.id)}>
          <b>{d.branchText[b.id] ?? b.id}</b><span>{outcomeText(snap, b)}</span></button>))}</div>
      {/* Nothing is pre-selected for the visitor: the outcome counts as chosen only after an explicit click. */}
      {chosen
        ? <p className="small">You chose <b>{d.branchText[snap.choice!] ?? snap.choice}</b>. Apply it to check the selected change against the current business state.</p>
        : <p className="small">Choose an outcome to enable Apply it.</p>}</>)}</div>);
    case 9: return (<div className="jr-txt">
      <p className="jr-lead">{snap.approval === "completed" ? "The approved change was applied and read back from the sample graph."
        : snap.approval === "stale" ? "The comparison is stale. The chosen change was left unapplied."
        : snap.approval === "blocked" ? "The chosen change was refused. It was left unapplied." : "No founder change was applied."}</p>
      <Visual snap={snap} /><Facts snap={snap} />
      {snap.effects > 0 && <p className="chip chip--sim"><Glyph name="sim" size={11} /> Draft prepared in demo · not sent</p>}</div>);
    default: return (<div className="jr-txt">
      <Mark kind={snap.finalState === "resolved_by_state" || snap.finalState === "no_longer_applicable" || snap.finalState === "clear" ? "verified" : snap.finalState === "requires_evidence" ? "unknown" : "potential"}>{snap.def.id === "DEMO-B" && snap.approval === "completed" ? "Budget protected" : finalWord(snap.finalState)}</Mark>
      <p className="jr-lead">{finalSentence(snap)}</p>
      <p className="small muted">What every agent now reads from Oculet:</p><Facts snap={snap} />
      <a className="btn btn--outline btn--sm" href={href("/")}>Back to {BRAND.product}</a></div>);
  }
}

function outcomeText(snap: Snapshot, b: NonNullable<Snapshot["branches"]>[number]) {
  const a = b.after;
  const res = b.comparisonOutcome === false ? "conflict cleared" : b.comparisonOutcome ? "conflict remains" : "outcome unknown";
  if (snap.def.id === "DEMO-A") return `${a.status === "withdrawn" ? "commitment withdrawn" : "onboarding due " + fmt(a.due as string)} · ${res}`;
  if (snap.def.id === "DEMO-B") return `${b.operation.quantity} credits requested · ${a.held} held · ${a.balance} left · ${b.accepted ? res : "allocation refused"}`;
  return `${a.status === "withdrawn" ? "promise withdrawn" : "promise kept"} · draft prepared in demo · ${res}`;
}

function Branches({ list, snap }: { list: NonNullable<Snapshot["branches"]>; snap: Snapshot }) {
  return (
    <div className="jr-futs">{list.map((b, k) => (
      <article key={b.id + b.round} className="jr-fut">
        <span className="fut-k"><Glyph name="hypo" /> Outcome {k + 1}{b.round === 2 ? " · fresh" : ""}</span>
        <b>{snap.def.branchText[b.id] ?? b.id}</b>
        <span className="small">{outcomeText(snap, b)}</span>
      </article>))}</div>
  );
}

function HowRelate({ snap, initMs }: { snap: Snapshot; initMs: number | null }) {
  const db = snap.trace.reduce((a, t) => a + t.ms, 0);
  const phases = ["update", "blast", "rule", "futures", "approve"].filter((p) => snap.trace.some((t) => t.phase === p));
  const uniq = (p: string) => [...new Map(snap.trace.filter((t) => t.phase === p).map((t) => [t.query.trim(), t])).values()];
  const label: Record<string, string> = { update: "Record the change", blast: "Follow dependencies", rule: "Check the rule", futures: "Build isolated outcomes", approve: "Approve and apply" };
  return (
    <details className="jr-d jr-how">
      <summary><Glyph name="search" size={11} /> How Relate found this</summary>
      <p className="small">{snap.trace.length} Relate statements ran in this browser for this stage: {db.toFixed(1)} ms inside Relate, {snap.computeMs.toFixed(1)} ms end to end. Relate started in {initMs != null ? Math.round(initMs) : "—"} ms. Animations are separate and not measured.</p>
      {phases.map((p) => (
        <div key={p} className="jr-q"><b>{label[p]}</b> <span className="mono small muted">{snap.trace.filter((t) => t.phase === p).length} statements · {snap.trace.filter((t) => t.phase === p).reduce((a, t) => a + t.ms, 0).toFixed(2)} ms</span>
          {uniq(p).filter((t) => !/^CREATE|^UNWIND|SET s \+= \$fields/.test(t.query.trim()) || p !== "futures").slice(0, 3).map((t, k) => <pre key={k} className="jr-code">{t.query.trim()}</pre>)}</div>
      ))}
      <p className="small muted">Evidence categories at this stage: {snap.evidence.map((e) => e.replace(/_/g, " ")).join(", ")}. Sample data: {EXPORT_VERSION}. Conflict rules and approval are Oculet application logic; Relate stores the graph, follows paths and isolates each outcome.</p>
    </details>
  );
}

function conflictSentence(s: Snapshot) {
  const st = s.state, i = s.input;
  if (s.def.id === "DEMO-A") return `${NAMES.onboarding} is due ${fmt(st.due as string)}, but the release it needs arrives ${fmt(st.available as string)}.`;
  if (s.def.id === "DEMO-B") return `${st.held} of ${st.capacity} credits are already held. Another ${i.requested} would exceed the approved budget.`;
  return `The pilot promise depends on audit log export, which is ${String(st.capability)}.`;
}
const finalWord = (f: string | null) => ({ resolved_by_state: "Resolved", no_longer_applicable: "No longer applies", requires_founder_review: "Still needs you", requires_evidence: "Needs evidence", clear: "No conflict" } as Record<string, string>)[f ?? ""] ?? "";
function finalSentence(s: Snapshot) {
  if (s.def.id === "DEMO-B") {
    const balance = `${s.state.held} of ${s.state.capacity} credits reserved. ${s.state.balance} credits available.`;
    if (s.approval === "completed") {
      const approved = (s.branches2 ?? []).find((branch) => branch.id === s.choice);
      return `Reduced allocation of ${approved?.operation.quantity} credits approved. ${balance} The original ${s.input.requested}-credit request remains blocked and the conflict remains open.`;
    }
    if (s.finalState === "clear") return `${s.state.held === s.input.first! + s.input.requested!
      ? "Both requests fit within the approved budget." : "Only requests that met the budget limit were reserved."} ${balance}`;
    return `${s.approval === "blocked" ? "The selected allocation was refused." : "No reduced allocation was applied."} ${balance} The original request remains blocked.`;
  }
  switch (s.finalState) {
    case "resolved_by_state": return "The founder moved onboarding to the new release date. The timeline conflict is resolved in the sample graph.";
    case "no_longer_applicable": return `The founder withdrew the commitment. The conflict no longer applies.${s.effects > 0 ? " A simulated clarification draft remains unsent." : ""}`;
    case "requires_founder_review": return s.effects > 0
      ? "The founder prepared a simulated clarification draft. It remains unsent and the incompatible promise still needs a decision."
      : "The commitment remains in the sample graph and the conflict is still open.";
    case "requires_evidence": return "The missing evidence must arrive before anything can be decided.";
    case "clear": return "No conflict for these values.";
    default: return "";
  }
}

function InputEditor({ def, variants, caseId, input, edits, setEdits, onCase }: { def: ScenarioDef; variants: typeof CASES; caseId: string; input: CaseInput; edits: Partial<CaseInput>; setEdits: (e: Partial<CaseInput>) => void; onCase: (id: string) => void }) {
  const date = (k: "available" | "due") => (
    <label className="jr-f">{k === "available" ? "Release available" : "Onboarding due"}
      <input type="date" value={(input[k] ?? "").slice(0, 10)} onChange={(e) => setEdits({ ...edits, [k]: e.target.value ? e.target.value + "T08:00:00Z" : null })} /></label>);
  const num = (k: "capacity" | "first" | "requested" | "intervening" | "replacement", label: string) => (
    <label className="jr-f">{label}<input type="number" min={k === "intervening" ? 0 : 1} max={1000} step={1} value={input[k] ?? 0} onChange={(e) => setEdits({ ...edits, [k]: Math.max(k === "intervening" ? 0 : 1, Math.min(1000, Math.trunc(Number(e.target.value)))) })} /></label>);
  return (
    <details className="jr-edit">
      <summary>Try your own numbers{Object.keys(edits).length ? " · edited" : ""}</summary>
      <label className="jr-f">Starting case<select value={caseId} onChange={(e) => onCase(e.target.value)}>{variants.map((v) => <option key={v.id} value={v.id}>{v.id.replace(/-/g, " ")}</option>)}</select></label>
      <div className="jr-fs">
        {def.id === "DEMO-A" && <>{date("available")}{date("due")}</>}
        {def.id === "DEMO-B" && <>{num("capacity", "Approved budget")}{num("first", "First reservation")}{num("requested", "Second request")}{num("intervening", "Arrives while comparing")}{num("replacement", "Reduced amount")}</>}
        {def.id === "DEMO-C" && <label className="jr-f">Audit log export<select value={input.capability ?? ""} onChange={(e) => setEdits({ ...edits, capability: e.target.value || null })}>
          {["", "available", "active", "unavailable", "withdrawn", "cancelled"].map((v) => <option key={v} value={v}>{v || "not recorded"}</option>)}</select></label>}
      </div>
      {Object.keys(edits).length > 0 && <button type="button" className="btn btn--ghost btn--sm" onClick={() => setEdits({})}>Restore the starting values</button>}
      <p className="small muted">Relate recomputes every stage from your values. The starting cases are the ones verified against the native backend.</p>
    </details>
  );
}

/** Compact ten-segment progress (final polish §5). Reads the playback clock for display only; segments navigate.
 *  The remaining-time text changes once a second and is NOT a live region (no announcement per tick). */
function ProgressRail({ def, caseId, stage, clock, duration, playing, running, waiting, reason, reduced }: {
  def: ScenarioDef; caseId: string; stage: number; clock: React.MutableRefObject<Clock>; duration: number | null;
  playing: boolean; running: boolean; waiting: boolean; reason: string | null; reduced: boolean;
}) {
  const fill = useRef<HTMLSpanElement>(null);
  const [secs, setSecs] = useState<number | null>(null);
  useEffect(() => {
    let raf = 0, last = -1;
    const draw = () => {
      const { fraction, remaining } = readClock(clock.current);
      if (fill.current) fill.current.style.width = `${(duration ? fraction : 0) * 100}%`;
      const s = duration ? Math.ceil(remaining / 1000) : null;
      if (s !== last) { last = s ?? -1; setSecs(s); }
      if (running) raf = reduced ? window.setTimeout(draw, 250) as unknown as number : requestAnimationFrame(draw);
    };
    draw();
    return () => { reduced ? window.clearTimeout(raf) : cancelAnimationFrame(raf); };
  }, [running, stage, duration, reduced, clock]);
  const status = stage === 10 ? "Final stage" : waiting ? "Waiting for your decision" : playing ? (running ? `Next stage in ${secs ?? "—"} s` : "Preparing this stage…")
    : reason === "hidden" ? `Paused while the tab was hidden${duration ? ` · ${secs ?? "—"} s left` : ""}` : reason === "evidence" ? `Paused while you read the details${duration ? ` · ${secs ?? "—"} s left` : ""}`
    : reason === "edit" ? "Paused while you change the numbers" : reason === "user" ? `Paused${duration ? ` · ${secs ?? "—"} s left` : ""}` : "Press Play for a guided run, or step through";
  const announce = stage === 10 ? "Final stage." : waiting ? "Playback is waiting for your decision." : playing ? "Playing." : reason ? "Paused." : "";
  return (
    <div className={`jr-prog${playing ? " is-playing" : ""}${reduced ? " is-reduced" : ""}`}>
      <ol className="jr-segs" aria-label="Demo progress">
        {STAGES.map((t, i) => {
          const n = i + 1, state = n < stage ? "done" : n === stage ? "now" : "next";
          return (
            <li key={t} className={`jr-seg is-${state}`}>
              <a href={href(`/demo/${def.key}/${n}?case=${caseId}`)} aria-current={state === "now" ? "step" : undefined} aria-label={`Stage ${n}, ${t}${state === "done" ? ", complete" : state === "now" ? ", current" : ""}`}>
                <span className="jr-seg-t">{state === "now" && duration ? <span ref={fill} className="jr-seg-f" /> : null}</span>
              </a>
            </li>
          );
        })}
      </ol>
      <p className="jr-prog-s small" aria-hidden="true">{status}</p>
      <span className="sr-only" role="status">{announce}</span>
    </div>
  );
}

/** Visible Relate computation for the current visitor's browser (final polish §9). Every number is measured in this
 *  run; nothing is hard-coded. Relate time = sum of db.execute timings for the phase; app time = whole stage rebuild;
 *  WASM start-up is once per page; animation is never measured or shown as query time. */
function RelateReadout({ snap, initMs, edited }: { snap: Snapshot; initMs: number | null; edited: boolean }) {
  const phase = ({ 4: "update", 5: "blast", 6: "rule", 7: "futures" } as Record<number, string>)[snap.stage];
  const rows = snap.trace.filter((t) => t.phase === phase);
  const ms = rows.reduce((a, t) => a + t.ms, 0), all = snap.trace.reduce((a, t) => a + t.ms, 0);
  const s = snap.state, d = snap.def;
  const result: [string, string][] = [];
  if (snap.stage === 4) result.push(["Graph revision", `r${snap.revision}`], ["Changed record", d.id === "DEMO-B" ? "Budget reservation" : name(snap, "release")]);
  if (snap.stage === 5) result.push(["Dependency paths found", String(snap.paths?.length ?? 0)], ["Records reached", String(new Set((snap.paths ?? []).flat()).size - (snap.paths?.length ? 1 : 0))]);
  if (snap.stage === 6) result.push(["Rule input", d.id === "DEMO-A" ? `due ${fmt(s.due as string)} · available ${fmt(s.available as string)}` : d.id === "DEMO-B" ? `${s.held} held of ${s.capacity} · request ${snap.input.requested}` : `capability ${String(s.capability ?? "not recorded")}`],
    ["Oculet rule result", snap.initial === "confirmed" ? "conflict confirmed" : snap.initial === "clear" ? "no conflict" : "unknown: evidence missing"]);
  if (snap.stage === 7) result.push(["Alternatives evaluated", String((snap.branches?.length ?? 0) + (snap.branches2?.length ?? 0))], ["Isolated graph copies", String((snap.branches?.length ?? 0) + (snap.branches2?.length ?? 0))]);
  return (
    <section className="jr-relate jr-relate--c" aria-label="Relate computation in this browser">
      <p className="jr-relate-line"><span className="jr-relate-k mono">Relate · in your browser</span>
        <span><b>{rows.length}</b> statements · <b>{ms < 10 ? ms.toFixed(1) : Math.round(ms)}</b> ms inside Relate</span>
        {edited && <span className="chip">from your edited values</span>}</p>
      <details className="jr-d">
        <summary>What Relate computed at this step</summary>
        <dl className="jr-relate-dl">{result.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        <p className="small muted">This whole stage: {snap.trace.length} statements, {all.toFixed(1)} ms inside Relate, {snap.computeMs.toFixed(1)} ms including Oculet's own code{initMs != null ? ` · Relate WASM started once in ${Math.round(initMs)} ms` : ""}. Animation time is not included. Oculet's rules decide the conflict; Relate stores the graph, follows the paths and isolates each alternative. The exact statements are under “How Relate found this”.</p>
      </details>
    </section>
  );
}
