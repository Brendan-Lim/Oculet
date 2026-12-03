
import { useState } from "react";
import { Glyph } from "../lib/glyphs";
import { ProviderTile } from "../providers/ProviderIcon";
import { PARITY, PERF, STORE, STORE_ENGINES, STORE_ENV, STORE_RUN, WARM_LARGEST, pctSmaller } from "../content/relateEvidence";
import { INCIDENT, INCIDENT_RECORDED, sgt } from "../content/wisprIncident";

const kb = (b: number) => (b >= 1e6 ? `${(b / 1e6).toFixed(2)} MB` : `${(b / 1e3).toFixed(b < 1e4 ? 1 : 0)} kB`);
const largest = STORE[STORE.length - 1];
const vsSql = pctSmaller(largest.relate, largest.sqlite), vsLady = pctSmaller(largest.relate, largest.ladybug);
const smallestAll = STORE.every((s) => s.relate < s.sqlite && s.relate < s.ladybug);
const range = (xs: number[], d = 0) => `${Math.min(...xs).toFixed(d)}–${Math.max(...xs).toFixed(d)}`;

/** Compact proof strip under the hero. Three scoped measurements, method one link away. */
export function RelateProof() {
  return (
    <div className="rpf rpf--7d">
      <div className="rpf-h">
        <span className="rpf-k mono">Powered by Relate</span>
        <h2 id="rpH" className="rpf-title">Big on connections. <em>Small on footprint.</em></h2>
      </div>
      <ol className="rpf-m">
        <li>
          <b className="rpf-n">{Math.round(vsLady)}<small>% smaller</small></b>
          <span>Closed database footprint versus the largest tested embedded alternative, in our largest matched workload.</span>
          <small className="mono">smallest in {smallestAll ? "all" : "not all"} {STORE.length} matched workloads</small>
        </li>
        <li>
          <b className="rpf-n">{range(PERF.map((t) => t.blastP50), 0)}<small> ms</small></b>
          <span>median Business Blast Radius across four application workloads</span>
          <small className="mono">medians {range(PERF.map((t) => t.blastP50), 1)} ms · up to {PERF[PERF.length - 1].relationships.toLocaleString()} relationships · one machine</small>
        </li>
        <li>
          <b className="rpf-n">{PARITY.engines[0].matched}/{PARITY.variants}</b>
          <span>portable workflow variants matched native results in each of {PARITY.engines.length} browser engines</span>
          <small className="mono">Relate WASM in {PARITY.engines.map((e) => e.name).join(", ")}</small>
        </li>
      </ol>
      <a className="rpf-more" href="#relate">How Relate powers Oculet, and how this was measured</a>
    </div>
  );
}

const ROLE: [string, string, string][] = [
  ["Typed business context", "Decisions, commitments and milestones are stored as typed relationships, with the source of each one.", "hypo"],
  ["Real dependency traversal", "Multi-hop paths follow the stored direction from a change to everything that depends on it.", "arrow"],
  ["Business Blast Radius", "Every commitment a change reaches, in order, with the evidence for each hop.", "confirmed"],
  ["Isolated Parallel Futures", "Each alternative runs in its own in-memory graph. Live records never move.", "hypo"],
  ["Embedded and local", "The business graph lives in one local store. No database server to run.", "pin"],
  ["In your browser", "This demo runs real Relate graph queries through WebAssembly. No sign-in, no server.", "verified"],
];

/** The essential role of Relate, then the scoped footprint statistic with an accessible method disclosure. */
export function RelateStats() {
  const max = largest.ladybug;
  const bars = [
    { k: "relate", label: "Relate", sub: "Oculet's graph store", v: largest.relate, focal: true },
    { k: "sqlite", label: "Embedded SQL database", sub: "indexed, same records", v: largest.sqlite },
    { k: "ladybug", label: "Embedded graph database", sub: "same records", v: largest.ladybug },
  ];
  return (
    <div className="r7">
      <ul className="r7-role" aria-label="What Relate does in Oculet">
        {ROLE.map(([h, p, g]) => <li key={h}><span className="r7-ic"><Glyph name={g} size={14} /></span><b>{h}</b><span>{p}</span></li>)}
      </ul>
      <div className="r7-fp">
        <div className="r7-fp-h">
          <p className="mono r7-k">Closed store size · largest matched workload</p>
          <h3><span className="r7-big">{Math.round(vsLady)}%</span> smaller than the largest store we tested. <span className="r7-big r7-big--2">{Math.round(vsSql)}%</span> smaller than the next.</h3>
          <p className="r7-sub">Seeded with {STORE_RUN.seededRecords.toLocaleString()} business records and {STORE_RUN.seededRelationships.toLocaleString()} typed relationships. After {STORE_RUN.updates} committed updates: {largest.nodes.toLocaleString()} nodes and {largest.relationships.toLocaleString()} relationships. The same data in each engine.</p>
        </div>
        <div className="r7-bars" role="img" aria-label={`Closed store size: ${bars.map((b) => `${b.label} ${kb(b.v)}`).join(", ")}`}>
          {bars.map((b) => (
            <div key={b.k} className={`r7-bar${b.focal ? " is-focal" : ""}`}>
              <span className="r7-bl"><b>{b.label}</b><small>{b.sub}</small></span>
              <span className="r7-track"><span className="r7-fill" style={{ width: `max(6px, ${(b.v / max) * 100}%)` }} /></span>
              <span className="r7-bv mono">{kb(b.v)}</span>
            </div>
          ))}
        </div>
        <div className="r7-eight" aria-label={`Relate had the smallest closed store in ${STORE.filter((s) => s.relate < Math.min(s.sqlite, s.ladybug)).length} of ${STORE.length} matched workloads`}>
          {STORE.map((s) => (
            <span key={s.entities + s.density} className={`r7-cell${s.relate < Math.min(s.sqlite, s.ladybug) ? " is-on" : ""}`} title={`${s.entities} records, ${s.density}: Relate ${kb(s.relate)}`}>
              <Glyph name="verified" size={10} /><small>{s.entities.toLocaleString()}<br />{s.density}</small>
            </span>))}
          <span className="r7-eight-l">Smallest in {STORE.filter((s) => s.relate < Math.min(s.sqlite, s.ladybug)).length} of {STORE.length} workloads</span>
        </div>
        <details className="r7-d">
          <summary>Engines, workloads, file sizes and limits</summary>
          <div className="r7-d-b">
            <p><b>Engines.</b> {STORE_ENGINES.relate}, {STORE_ENGINES.sqlite} and {STORE_ENGINES.ladybug}, all embedded, on one {STORE_ENV} machine. The two unnamed bars above are SQLite (embedded SQL) and LadybugDB (embedded graph).</p>
            <p><b>Workload.</b> Eight matched synthetic fixtures (100, 500, 1,000 and 1,350 business records, sparse and dense). The largest seeded {STORE_RUN.seededRecords.toLocaleString()} records and {STORE_RUN.seededRelationships.toLocaleString()} typed relationships, then applied {STORE_RUN.updates} committed updates. Every engine returned the same exact dependency paths. {STORE_RUN.cases} of {STORE_RUN.cases} engine-workload cases passed correctness, committed readback, isolation and reopen checks.</p>
            <table className="r7-t">
              <caption>Closed store bytes after an orderly close, including any remaining sidecar files</caption>
              <thead><tr><th scope="col">Records · density</th><th scope="col">Relate</th><th scope="col">SQLite</th><th scope="col">LadybugDB</th><th scope="col">Relate smaller by</th></tr></thead>
              <tbody>{STORE.map((s) => (
                <tr key={s.entities + s.density}><th scope="row">{s.entities.toLocaleString()} · {s.density}</th><td>{s.relate.toLocaleString()}</td><td>{s.sqlite.toLocaleString()}</td><td>{s.ladybug.toLocaleString()}</td>
                  <td>{pctSmaller(s.relate, s.sqlite).toFixed(1)}% · {pctSmaller(s.relate, s.ladybug).toFixed(1)}%</td></tr>))}</tbody>
            </table>
            <p><b>Latency at the largest dense workload</b> (median warm dependency-path query): Relate {WARM_LARGEST.relate} ms, SQLite {WARM_LARGEST.sqlite} ms, LadybugDB {WARM_LARGEST.ladybug} ms. Both other engines recorded lower warm traversal latency than Relate in all eight workloads. Peak process memory at that workload: Relate {WARM_LARGEST.rssMiB.relate} MiB, SQLite {WARM_LARGEST.rssMiB.sqlite} MiB, LadybugDB {WARM_LARGEST.rssMiB.ladybug} MiB.</p>
            <p><b>Limits.</b> Store formats and durability guarantees differ; orderly close and reopen were checked, crash durability was not. File size was measured as the regular files left after close, without block-level sampling. Results describe this bounded harness on one machine and do not establish general storage or performance efficiency. The comparison used a frozen protocol, verified fixture digests before timing and {STORE_RUN.samples.toLocaleString()} stored timing samples.</p>
            <p><b>Application timings.</b> Median Business Blast Radius {range(PERF.map((t) => t.blastP50), 1)} ms and event-to-durable-finding {range(PERF.map((t) => t.eventP50))} ms across four separate Oculet application workloads ({PERF[0].blastN} and {PERF[0].eventN} samples per tier). These are application-level timings on one machine, not throughput guarantees.</p>
          </div>
        </details>
      </div>
    </div>
  );
}

/* ───────── verified Wispr incident ───────── */

const PROV = {
  provider: ["observed", "Actual provider read"],
  recorded: ["replay", "Recorded evidence · replayed here"],
  founder: ["founder", "Founder-confirmed"],
  synthetic: ["sim", "Synthetic test input"],
  relate: ["hypo", "Actual Relate computation"],
  executed: ["verified", "Verified internal change"],
} as const;
type ProvKey = keyof typeof PROV;
const Chip = ({ k }: { k: ProvKey }) => <span className={`wi-chip wi-chip--${k}`}><Glyph name={PROV[k][0]} size={10} />{PROV[k][1]}</span>;

const DAYS = Array.from({ length: 9 }, (_, i) => `2026-12-${String(8 + i).padStart(2, "0")}T16:00:00+08:00`);
const dayX = (iso: string) => { const d = Math.round((new Date(iso).getTime() - new Date(DAYS[0]).getTime()) / 864e5); return 4 + (d / (DAYS.length - 1)) * 92; };

/** Release and onboarding dates through the recorded workflow, on an honest day scale. */
function DateStory({ step }: { step: 0 | 1 | 2 }) {
  const I = INCIDENT;
  const rel = step === 0 ? I.release.original : I.release.reported;
  const onb = step === 2 ? I.execution.reopened.onboarding : I.commitment.due;
  const conflict = step === 1;
  const label = step === 0 ? `Planned: release ${sgt(I.release.original, false)}, onboarding ${sgt(I.commitment.due, false)}. Onboarding follows the release.`
    : step === 1 ? `Delay reported: release ${sgt(I.release.reported, false)}, but onboarding is still due ${sgt(I.commitment.due, false)}, three days before the release it requires.`
    : `After the founder's decision: release ${sgt(I.execution.reopened.release, false)}, onboarding ${sgt(I.execution.reopened.onboarding, false)}. The timeline conflict is resolved.`;
  return (
    <div className={`wi-dates is-s${step}`} role="img" aria-label={label}>
      <div className="wi-axis" aria-hidden="true">{DAYS.map((d) => <span key={d} style={{ left: `${dayX(d)}%` }}>{sgt(d, false)}</span>)}</div>
      {[["Engineering release", rel, step > 0 ? I.release.original : null, "rel"], ["Customer onboarding · Operations", onb, step === 2 ? I.commitment.due : null, "onb"]].map(([t, at, was, k]) => (
        <div key={k as string} className={`wi-lane wi-lane--${k}`}>
          <span className="wi-lane-t">{t}</span>
          <span className="wi-track" aria-hidden="true">
            {conflict && k === "onb" && <span className="wi-gap" style={{ left: `${dayX(I.commitment.due)}%`, width: `${dayX(I.release.reported) - dayX(I.commitment.due)}%` }}><small>3 days short</small></span>}
            {was && <span className="wi-was" style={{ left: `${dayX(was as string)}%` }} />}
            {was && <span className="wi-move" style={{ left: `${dayX(was as string)}%`, width: `${dayX(at as string) - dayX(was as string)}%` }} />}
            <span className={`wi-pin${conflict && k === "onb" ? " is-conf" : ""}${step === 2 && k === "onb" ? " is-new" : ""}`} style={{ left: `${dayX(at as string)}%` }}><b>{sgt(at as string, false)}</b></span>
          </span>
        </div>
      ))}
    </div>
  );
}

export function WisprIncident() {
  const [step, setStep] = useState<0 | 1 | 2>(1);
  const I = INCIDENT;
  const [restore, move] = I.futures.branches;
  return (
    <div className="wi">
      <div className="wi-head">
        <div>
          <p className="mono wi-k"><ProviderTile id="wispr-flow-notetaker" size="sm" /> Verified with Wispr Flow · recorded {new Date(INCIDENT_RECORDED).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</p>
          <h2 id="wiH" className="sec-h sec-h--sig">From a real meeting note <em>to a founder’s decision.</em></h2>
        </div>
        <p className="wi-lead">Oculet read a real meeting note from a dedicated Wispr Flow test account, kept it in Relate and caught what a schedule change would break. Then it let the founder compare two fixes before anything changed. The company, commitment and delay are fictional test data. Nothing in Wispr was modified.</p>
      </div>

      <div className="wi-story">
        <div className="seg wi-seg" role="group" aria-label="Show the dates">
          {(["Planned", "Delay reported", "After the decision"] as const).map((t, i) => <button key={t} type="button" aria-pressed={step === i} onClick={() => setStep(i as 0 | 1 | 2)}>{t}</button>)}
        </div>
        <DateStory step={step} />
        <p className="wi-state" aria-live="polite">{step === 0 ? <>Onboarding <b>requires</b> the release, and the plan holds.</> : step === 1 ? <><Glyph name="confirmed" size={11} /> <b>CF-01 Timeline conflict, confirmed.</b> Onboarding is due before the release it requires.</> : <><Glyph name="verified" size={11} /> <b>Resolved.</b> Onboarding moved to {sgt(I.execution.reopened.onboarding)}; Relate reopened with the new dates.</>}</p>
      </div>

      <ol className="wi-rail" aria-label="What happened, step by step">
        <li><span className="wi-n">1</span><div><b>Oculet reads the note</b><p>Its own OAuth client signed in to a dedicated Free account and read one owner-approved meeting summary over MCP. No transcript.</p><Chip k="provider" /></div></li>
        <li><span className="wi-n">2</span><div><b>Relate keeps it</b><p>The bounded summary was stored in native Relate and survived a reopen. A repeat read, with the Wispr app observed closed before and after, matched and was deduplicated.</p><Chip k="recorded" /></div></li>
        <li><span className="wi-n">3</span><div><b>The founder confirms the commitment</b><p>Operations onboarding due {sgt(I.commitment.due)} <b>requires</b> the Engineering release, then planned for {sgt(I.release.original)}.</p><Chip k="founder" /></div></li>
        <li><span className="wi-n">4</span><div><b>Engineering reports a delay</b><p>A local test agent calls Oculet's <code>{I.release.reportedVia}</code> MCP tool: release now {sgt(I.release.reported)}.</p><Chip k="synthetic" /></div></li>
        <li><span className="wi-n">5</span><div><b>Relate finds the blast radius</b><p>Traversal follows the stored <code>{I.relationship.kind}</code> edge from the release to the onboarding commitment. Oculet's rule flags a possible timeline conflict, confirmed once the founder confirms the new date.</p><Chip k="relate" /></div></li>
      </ol>

      <div className="wi-fut" aria-label="Parallel Futures: two isolated alternatives">
        <div className="wi-fut-src"><Glyph name="pin" size={11} /> One recorded moment · revision {I.futures.isolatedRevision} <Chip k="relate" /></div>
        <svg className="wi-fut-lines" viewBox="0 0 200 40" preserveAspectRatio="none" aria-hidden="true"><path d="M100 0 C100 22 50 18 50 40 M100 0 C100 22 150 18 150 40" /></svg>
        <div className="wi-fut-g">
          {[restore, move].map((b) => {
            const chosen = b.option === I.approved;
            return (
              <article key={b.option} className={`wi-b${b.eligible ? "" : " is-x"}${chosen ? " is-chosen" : ""}`}>
                <span className="wi-b-k"><Glyph name="hypo" size={11} /> Isolated alternative</span>
                <h3>{b.label}</h3>
                <ul>
                  {b.resolved.map((d) => <li key={d} className="ok"><Glyph name="clear" size={10} /> {d} timeline conflict cleared</li>)}
                  {b.newOrWorsened.map((f) => <li key={f.detector} className="bad"><Glyph name="potential" size={10} /> New possible {f.detector} · conflicting release dates</li>)}
                  {b.newOrWorsened.length === 0 && <li className="ok"><Glyph name="clear" size={10} /> Nothing new or worse found</li>}
                </ul>
                <p className={`wi-b-e${b.eligible ? "" : " is-x"}`}>{b.eligible ? <><Glyph name="verified" size={10} /> Eligible for approval</> : <><Glyph name="blocked" size={10} /> Not eligible: adds a new finding</>}</p>
                {chosen && <p className="wi-b-c"><Glyph name="founder" size={11} /> The founder approved this exact change</p>}
              </article>
            );
          })}
        </div>
      </div>

      <div className="wi-end">
        <div><b>Applied and verified</b><p>Oculet revalidated the approval against the current graph, committed one internal change and reopened Relate: release {sgt(I.execution.reopened.release)}, onboarding {sgt(I.execution.reopened.onboarding)}, conflict resolved by state. {I.execution.providerAttempts} external calls.</p><Chip k="executed" /></div>
        <details className="r7-d">
          <summary>Exactly what was verified, and what wasn’t</summary>
          <div className="r7-d-b">
            <p><b>Actual provider read:</b> Oculet's own OAuth registration and consent on a dedicated Free account, {I.provider.authenticatedTools} authenticated MCP tools discovered, one owner-approved meeting read with <code>{I.provider.readTool}</code>, a {I.provider.retainedSummaryCharacters}-character redacted summary retained, no transcript requested.</p>
            <p><b>Recorded and replayed here:</b> this page shows sanitized values from the recorded run. It does not contact Wispr and contains no meeting text, identifiers or credentials.</p>
            <p><b>Synthetic:</b> the company, the onboarding commitment and the engineering delay are fictional test inputs. The delay came from a local test MCP client, not a real engineering agent.</p>
            <p><b>Not claimed:</b> no continuous or background Wispr sync (the repeat was a manual, approved read), no write to Wispr, no real customer and no commercial incident. The provider’s write entitlement for the grant was not tested.</p>
          </div>
        </details>
      </div>
    </div>
  );
}
