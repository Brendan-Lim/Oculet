
// Survey statistics use Diagram Design's unit-grid and bar grammars; the Relate section uses its data-flow and
// architecture-delta grammars. Every figure is sourced (data.ts, content/relateEvidence.ts, content/capabilities.json).
import { Bars, UnitGrid } from "../lib/viz";
import { Glyph } from "../lib/glyphs";
import { ProviderTile } from "../providers/ProviderIcon";
import { CAPABILITY_VERSION, EVIDENCE, LIMITS } from "./data";
import { CONFLICT, CONTEXT, CONTEXT_METRICS } from "../content/relateEvidence";

const src = (html: string) => <span dangerouslySetInnerHTML={{ __html: html }} />;

export function EvidenceVisuals() {
  const [g45, g21, u34] = EVIDENCE;
  return (
    <div className="evv">
      <figure className="evv-c">
        <UnitGrid filled={45} label="45 of 100 respondents" />
        <figcaption><span className="evv-n">45%</span><span>of B2B buyers say overseeing and correcting agents eats <b>more than a quarter</b> of the productivity gains they expected.<sup>1</sup></span></figcaption>
      </figure>
      <figure className="evv-c evv-c--wide">
        <div className="evv-k">At least six hours a week overseeing agents<sup>2</sup></div>
        <Bars label="Share of organizations reporting at least six hours a week of agent oversight" rows={[{ label: "Small businesses", note: "1–249 employees", value: 21 }, { label: "Large enterprises", value: 40, focal: true }]} />
      </figure>
      <figure className="evv-c">
        <UnitGrid filled={34} label="34 of 100 small-business leaders" tone="ultra" />
        <figcaption><span className="evv-n">34%</span><span>of U.S. small-business leaders (10–99 employees) are <b>piloting</b> agents that plan across systems.<sup>3</sup></span></figcaption>
      </figure>
      <ol className="evv-src mono">{[g45, g21, u34].map((e) => <li key={e.id}>{src(e.src)}</li>)}</ol>
    </div>
  );
}

const AGENTS = [
  { id: "claude-code", who: "Engineering · Claude Code", says: "Release 2.0 moves to 14 Dec" },
  { id: "codex", who: "Marketing · Codex", says: "Launch campaign follows the release" },
  { id: "codex", who: "Sales · Codex, session 2", says: "Onboarding promised for 11 Dec" },
];

export function RelateFlow() {
  return (
    <div className="rf2">
      <p className="rf2-eg mono">Example · the broken launch</p>
      <ol className="rf2-cols" aria-label="How Oculet uses Relate">
        <li className="rf2-col">
          <span className="rf2-n">1</span><h3>Agents report</h3>
          <ul className="rf2-agents">{AGENTS.map((a) => <li key={a.who}><ProviderTile id={a.id} size="sm" /><span><small>{a.who}</small>{a.says}</span></li>)}</ul>
        </li>
        <li className="rf2-col rf2-col--relate">
          <span className="rf2-n">2</span><h3>Relate connects</h3>
          <svg viewBox="0 0 220 150" className="rf2-graph" role="img" aria-label="Launch campaign and customer onboarding both depend on Release 2.0; the onboarding is promised to an existing customer">
            <defs><marker id="rfA" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" fill="currentColor" /></marker></defs>
            <g className="rf2-e"><path d="M60 40 L148 72" markerEnd="url(#rfA)" /><path d="M60 112 L148 82" markerEnd="url(#rfA)" /><path d="M48 124 L48 136" /></g>
            <g className="rf2-v"><rect x="150" y="62" width="64" height="28" rx="14" className="is-root" /><text x="182" y="80">Release</text>
              <rect x="4" y="26" width="88" height="28" rx="14" /><text x="48" y="44">Campaign</text>
              <rect x="4" y="98" width="88" height="28" rx="14" className="is-hit" /><text x="48" y="116">Onboarding</text></g>
            <text x="110" y="146" className="rf2-cap">depends on · stored relationships</text>
          </svg>
        </li>
        <li className="rf2-col">
          <span className="rf2-n">3</span><h3>Consequences surface</h3>
          <p className="rf2-hit"><Glyph name="confirmed" size={11} /> Onboarding is due <b>11 Dec</b>, three days before the release it needs.</p>
          <p className="rf2-ok"><Glyph name="clear" size={11} /> The campaign follows the release.</p>
        </li>
        <li className="rf2-col">
          <span className="rf2-n">4</span><h3>You decide</h3>
          <p>Compare isolated futures, then approve one exact change.</p>
        </li>
      </ol>
      <div className="rf2-split">
        <div><h4>What Relate does</h4><ul><li>Stores every reported record as typed, connected business context</li><li>Follows multi-hop dependency paths for the Blast Radius</li><li>Holds each future in its own isolated in-memory graph</li><li>Keeps the local graph embedded, and runs in your browser through WebAssembly</li></ul></div>
        <div><h4>What Oculet adds</h4><ul><li>Conflict rules for eight classes</li><li>Founder policies and exact approval</li><li>Revalidation and independent checks before anything changes</li></ul></div>
      </div>
    </div>
  );
}

const pct = (n: number) => `${Math.round(n)}%`;


export function RelateEvidence() {
  return (
    <details className="rev-more">
    <summary>More measurements: connected context and conflict rules</summary>
    <div className="rev">
      <div className="rev-c rev-c--ctx">
        <p className="rev-k mono">Relate · connected context</p>
        <h3><span className="rev-big">0% → 100%</span>dependency paths recovered, isolated departments versus connected context</h3>
        <table className="rev-t">
          <caption className="sr-only">Six scripted founder tasks: {CONTEXT_METRICS.recall} and {CONTEXT_METRICS.pathRecall} for each context</caption>
          <thead><tr><th scope="col">Context given</th><th scope="col">{CONTEXT_METRICS.recall}</th><th scope="col">{CONTEXT_METRICS.pathRecall}</th></tr></thead>
          <tbody>{CONTEXT.map((c) => (
            <tr key={c.key} className={c.key === "C_relate" ? "is-focal" : c.key === "B_flat_shared" ? "is-peer" : ""}>
              <th scope="row">{c.label}</th>
              <td><span className="rev-bar"><i style={{ width: `${c.recall}%` }} /></span>{pct(c.recall)}</td>
              <td><span className="rev-bar"><i style={{ width: `${c.pathRecall}%` }} /></span>{pct(c.pathRecall)}</td>
            </tr>))}</tbody>
        </table>
        <p className="rev-note">Agents working from their own department missed every cross-team dependency. Connected context recovered all of them.</p>
        <details className="rev-m"><summary>Method</summary><p>Six scripted tasks over the same data and record budget. Relevant-record recall is the share of each task's expected records returned; dependency-path recall is the share of its expected paths. A strong flat shared context given the same records also reached 100% on both. {CONTEXT_METRICS.latencyMs} per task: {CONTEXT.map((c) => `${c.label} ${c.latencyMs < 1 ? c.latencyMs.toFixed(2) : c.latencyMs.toFixed(1)} ms`).join("; ")}. No model or human trials.</p></details>
      </div>
      <div className="rev-c rev-c--rules">
        <p className="rev-k mono">Oculet · conflict rules on the Relate graph</p>
        <p className="rev-rules"><b>{CONFLICT.frozenMatches}/{CONFLICT.cases}</b> author-labelled conflict cases matched exactly in the frozen run; <b>{CONFLICT.adjudicatedMatches}/{CONFLICT.cases}</b> after two disputed fixture labels were independently adjudicated, with the rules unchanged.</p>
        <details className="rev-m"><summary>Scope</summary><p>Oculet's own rules for eight conflict classes, evaluated on synthetic fixtures. {CONFLICT.unknownFindings} findings were deliberately left Unknown when evidence was missing ({Math.round(CONFLICT.caseAbstentionRate * 100)}% of cases abstained). This is not a real-world accuracy figure, and it is not a result of Relate alone.</p></details>
      </div>
    </div>
    </details>
  );
}

export function Capabilities() {
  return (
    <>
      <div className="lim-c"><h3><Glyph name="verified" size={12} /> Proven end to end</h3><ul>{LIMITS.verified.map((x) => <li key={x.lead}><b>{x.lead}.</b> {x.text}</li>)}</ul></div>
      <div className="lim-c lim-c--guard"><h3><Glyph name="lock" size={12} /> Guardrails by design</h3><ul>{LIMITS.guardrails.map((x) => <li key={x.lead}><b>{x.lead}.</b> {x.text}</li>)}</ul></div>
      <div className="lim-c lim-c--no"><h3><Glyph name="unknown" size={12} /> Next up</h3><ul>{LIMITS.notYet.map((x) => <li key={x.lead}><b>{x.lead}.</b> {x.text}</li>)}</ul></div>
      <p className="lim-v mono">{CAPABILITY_VERSION}</p>
    </>
  );
}
