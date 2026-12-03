import { useEffect, useMemo, useRef, useState } from "react";
import { useResource } from "../adapter/AdapterContext";
import type { GraphProjection } from "../adapter/contract";
import { GraphCanvas } from "../graph/GraphCanvas";
import { layoutIslands, layoutTracks, type Layout } from "../graph/layout";
import { DEPT_LABEL, DEPT_ORDER, storedTitle, titleOf, type Dept } from "../graph/model";
import { findingSentence, keyFact, marksFromFindings } from "../graph/present";
import { Glyph, KindIcon, Mark } from "../lib/glyphs";
import { Empty, ReadStamp, StateNote } from "../lib/ui";
import { AppShell, EmptyInspector } from "./AppShell";
import { Inspector } from "./Inspector";

type Treatment = "islands" | "tracks" | "list";
const narrow = () => typeof window !== "undefined" && window.matchMedia("(max-width: 700px)").matches;

export function CompanyGraph({ path }: { path: string }) {
  const graph = useResource((a) => a.graph(100));
  const conf = useResource((a) => a.conflicts());
  const metrics = useResource((a) => a.metrics());
  const [treatment, setTreatment] = useState<Treatment>(() => (narrow() ? "list" : (new URLSearchParams(location.hash.split("?")[1]).get("v") as Treatment) || "islands"));
  const [selected, setSelected] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);   // collapsed until a record is selected
  const [showAll, setShowAll] = useState(false);
  const [hidden, setHidden] = useState<Set<Dept>>(new Set());
  const [q, setQ] = useState("");
  const search = useRef<HTMLInputElement>(null);

  const full: GraphProjection | null = graph.last?.data ?? null;
  
  // disclosed as one control so the milestone, commitments and their path lead; every policy and any relationship
  // touching one stays one click away, in the list view and in search. Nothing is deleted or re-labelled.
  const [showPolicies, setShowPolicies] = useState(false);
  const policyIds = useMemo(() => new Set((full?.entities ?? []).filter((e) => e.kind === "Policy").map((e) => e.id)), [full]);
  const policiesShown = showPolicies || (!!selected && policyIds.has(selected));
  const proj: GraphProjection | null = useMemo(() => {
    if (!full || policiesShown || treatment === "list" || policyIds.size === 0 || policyIds.size === full.entities.length) return full;
    return { ...full, entities: full.entities.filter((e) => !policyIds.has(e.id)), relationships: full.relationships.filter((r) => !policyIds.has(r.subject_id) && !policyIds.has(r.object_id)) };
  }, [full, policiesShown, policyIds, treatment]);
  const hiddenPolicyRels = full && proj ? full.relationships.length - proj.relationships.length : 0;
  const prevLayout = useRef<Layout | undefined>(undefined);
  const layout = useMemo(() => {
    if (!proj) return null;
    const prev = prevLayout.current?.strategy === (treatment === "tracks" ? "tracks" : "islands") ? prevLayout.current : undefined;
    const L = treatment === "tracks" ? layoutTracks(proj, { previous: prev }) : layoutIslands(proj, { previous: prev, targetAspect: 3.4 });
    prevLayout.current = L;
    return L;
  }, [proj, treatment]);
  const findings = conf.last?.data.findings ?? [];
  const marks = useMemo(() => marksFromFindings(findings), [findings]);
  const matches = useMemo(() => {
    if (!q.trim() || !full) return undefined;
    const t = q.toLowerCase();
    return new Set(full.entities.filter((e) => [titleOf(e), storedTitle(e), e.kind, keyFact(e), e.id].join(" ").toLowerCase().includes(t)).map((e) => e.id));
  }, [q, full]);

  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === "/" && !(e.target as HTMLElement).closest("input,textarea")) { e.preventDefault(); search.current?.focus(); } };
    window.addEventListener("keydown", on); return () => window.removeEventListener("keydown", on);
  }, []);

  const m = (name: string) => metrics.last?.data.metrics.find((x) => x.name === name);
  const confirmed = findings.filter((f) => f.classification === "confirmed" && !["resolved_by_state", "no_longer_applicable"].includes(f.state));
  const potential = findings.filter((f) => f.classification === "potential");
  const depts = layout ? DEPT_ORDER.filter((d) => layout.groups.some((g) => g.dept === d)) : [];
  const ent = selected && full ? full.entities.find((e) => e.id === selected) : null;
  const records = full ? full.entities.filter((e) => e.kind !== "BusinessFunction") : [];
  const hiddenMatches = matches && !policiesShown ? [...matches].filter((id) => policyIds.has(id)).length : 0;

  const fig = (name: string, label: string, conflict = false) => {
    const x = m(name);
    return (
      <div className={`fig${conflict ? " fig--conf" : ""}`} title={x ? `${x.definition} · ${x.completeness} · r${x.graph_revision}` : undefined}>
        <span className="fig-n">{x?.value ?? "—"}</span>
        <span className="fig-l">{conflict && <Glyph name="confirmed" size={10} />}{label}</span>
        {metrics.result && !metrics.result.ok && <span className="fig-src">unavailable</span>}
      </div>
    );
  };

  return (
    <AppShell path={path} title="Company graph" stamp={<ReadStamp revision={proj?.graph_revision} readAt={graph.last?.readAt} loading={graph.loading} />} crumbs={<><span>Workspace</span><span aria-hidden="true">/</span><b>Company graph</b></>}
      search={<label className="search">
          <Glyph name="search" />
          <span className="sr-only">Search the returned records</span>
          <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search the ${records.length} records in view`} />
          <kbd>/</kbd>
        </label>}
      inspectorOpen={inspectorOpen} onToggleInspector={() => setInspectorOpen((v) => !v)}
      inspector={ent && layout ? <Inspector entity={ent} membership={layout.membership.get(ent.id)} findings={findings} projection={full!} /> : <EmptyInspector />}>
      <section className="story" aria-label="Since the last read">
        <div className="story-s">
          <h1 className="story-h">
            {confirmed.length ? <><b>{confirmed.length} conflict{confirmed.length === 1 ? "" : "s"}</b>{potential.length ? ` and ${potential.length} possible` : ""}. <span className="serif">{findingSentence(confirmed[0], proj?.entities ?? [])}</span></>
              : conf.result?.ok ? <>No open conflicts{potential.length ? `; ${potential.length} possible` : ""}.</> : "Reading the business graph…"}
          </h1>
        </div>
        <div className="story-f">
          {fig("resolutions_awaiting_review", "decisions waiting", true)}
          {fig("customer_commitments", "customer commitments")}
          {fig("open_conflicts", "open conflicts")}
        </div>
      </section>
      <div className="tools">
        <div className="seg" role="group" aria-label="Graph treatment">
          {(["islands", "tracks", "list"] as Treatment[]).map((t) => (
            <button key={t} type="button" aria-pressed={treatment === t} onClick={() => setTreatment(t)}><Glyph name={t} size={12} />{t[0].toUpperCase() + t.slice(1)}</button>
          ))}
        </div>
        <div className="deps" role="group" aria-label="Show or hide departments">
          {depts.map((d) => (
            <button key={d} type="button" className={`dep dep-${d}`} aria-pressed={!hidden.has(d)} onClick={() => setHidden((s) => { const n = new Set(s); n.has(d) ? n.delete(d) : n.add(d); return n; })}>
              <span className="dep-dot" />{DEPT_LABEL[d]}
            </button>
          ))}
        </div>
        {policyIds.size > 0 && treatment !== "list" && (
          <button type="button" className={`pol-tog${policiesShown ? " is-on" : ""}`} aria-pressed={policiesShown} onClick={() => setShowPolicies((v) => !v)}>
            <KindIcon kind="Policy" size={13} /><span>{policiesShown ? "Hide" : "Show"} {policyIds.size} founder polic{policyIds.size === 1 ? "y" : "ies"}</span>
          </button>
        )}
        <span className="scope" role="status">
          {matches ? `${matches.size} of ${records.length} match${hiddenMatches ? ` (${hiddenMatches} among hidden policies)` : ""} · ` : ""}{full ? `${records.length} records` : ""}{!policiesShown && policyIds.size > 0 && treatment !== "list" ? ` · ${policyIds.size} policies${hiddenPolicyRels ? ` and ${hiddenPolicyRels} relationship${hiddenPolicyRels === 1 ? "" : "s"}` : ""} not drawn` : ""}
          {proj?.truncated && <Mark kind="partial">Graph truncated at {proj.limit}: not every record is shown</Mark>}
        </span>
      </div>
      <div className="stage">
        {(!graph.last || (graph.result && !graph.result.ok)) && <StateNote result={graph.result} what="Business graph" />}
        {proj && layout && proj.entities.length === 0 && <Empty title="This workspace has no records yet">Agents and connected sources add records as they report. Nothing is missing: the store is empty.</Empty>}
        {proj && layout && proj.entities.length > 0 && treatment !== "list" && (
          <GraphCanvas projection={proj} layout={layout} marks={marks} view="overview" showAll={showAll} onShowAll={setShowAll}
            // Revealing policies frames them at a readable zoom, so the toggle shows the policy records themselves
            // instead of refitting the whole graph into department summaries. Display only; the projection is unchanged.
            frame={showPolicies ? [...policyIds] : null} frameKey={showPolicies ? "policies" : "all"}
            selected={selected} onSelect={(id) => { setSelected(id); if (id) setInspectorOpen(true); }} filteredDepts={hidden} matches={matches}
            label={`Company graph, ${records.length} records in ${layout.groups.length} groups. Revision ${proj.graph_revision}.`} />
        )}
        {proj && layout && treatment === "list" && (
          <div className="listv" role="list" aria-label="Records grouped by department">
            {depts.filter((d) => !hidden.has(d)).map((d) => {
              const rows = records.filter((e) => layout.membership.get(e.id)?.dept === d && (!matches || matches.has(e.id)));
              if (!rows.length) return null;
              return (
                <section key={d} className={`lv-g dep-${d}`} role="listitem" aria-label={`${DEPT_LABEL[d]}, ${rows.length} records`}>
                  <h3><span className="dep-dot" style={{ background: "var(--c)", width: 9, height: 9, borderRadius: 9 }} />{DEPT_LABEL[d]}<small>{rows.length}</small></h3>
                  <ul>{rows.map((e) => {
                    const mk = marks.get(e.id)?.find((x) => x.primary);
                    return (
                      <li key={e.id}><button type="button" className="lv-row" aria-current={selected === e.id} onClick={() => { setSelected(e.id); setInspectorOpen(true); }}>
                        <span className="gn-ic"><KindIcon kind={e.kind} /></span>
                        <span className="lv-t">{titleOf(e)}</span>
                        <span className="lv-k">{e.kind}</span>
                        <span className="lv-m">{keyFact(e) || "—"}</span>
                        <span className="lv-s">{mk ? <Mark kind={mk.classification === "confirmed" ? "confirmed" : mk.classification === "potential" ? "potential" : "unknown"}>{mk.detector}</Mark> : null}</span>
                      </button></li>
                    );
                  })}</ul>
                </section>
              );
            })}
          </div>
        )}
        {treatment !== "list" && (
          <div className="legend" aria-label="Legend">
            <div><svg width="26" height="8" aria-hidden="true"><path d="M1 4 H22" stroke="currentColor" strokeWidth="1.6" /><path d="M20 1 L25 4 L20 7" fill="currentColor" /></svg>recorded direction; a dependency points to its prerequisite</div>
            <div><svg width="26" height="8" aria-hidden="true"><path d="M1 4 H25" stroke="currentColor" strokeWidth="1.6" strokeDasharray="6 5" /></svg>inferred</div>
            <div><svg width="26" height="8" aria-hidden="true"><path d="M1 4 H25" stroke="currentColor" strokeWidth="2" strokeDasharray="1.5 5" strokeLinecap="round" /></svg>agent claim</div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
