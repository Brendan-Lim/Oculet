import { useMemo, useState } from "react";
import { useResource } from "../adapter/AdapterContext";
import type { ActivityItem } from "../adapter/contract";
import { fmtDateTime, short } from "../graph/present";
import { Mark, Verif } from "../lib/glyphs";
import { Empty, ReadStamp, StateNote } from "../lib/ui";
import { ProviderTile } from "../providers/ProviderIcon";
import { AppShell } from "./AppShell";

/** Who acted, recognised from the returned actor/runtime/event fields only. Unrecognised actors stay neutral. */
function who(i: ActivityItem): { id: string; name: string } {
  const s = [i.actor_id, i.runtime_id, i.agent_id, i.event_id].join(" ").toLowerCase();
  if (s.includes("claude")) return { id: "claude-code", name: "Claude Code" };
  if (s.includes("codex")) return { id: "codex", name: "Codex" };
  if (s.includes("github")) return { id: "github", name: "GitHub" };
  if (s.includes("gmail")) return { id: "gmail", name: "Gmail" };
  if (s.includes("owner") || s.includes("founder")) return { id: "", name: "Founder" };
  return { id: "", name: i.actor_id ?? "Unknown actor" };
}
const WHAT: Record<string, string> = {
  "entity.revise": "updated a record", "dependency.revise": "linked two records", "activity.record": "reported activity",
  "resource.define": "defined a resource", "resource.reserve": "reserved capacity", "resource.release": "released capacity",
};
const subject = (i: ActivityItem) => i.summary ?? i.event_id.replace(/^policy:/, "policy ").replace(/:\d+$/, "").replace(/[:_-]/g, " ");

/** Activity timeline (WF-02 layer 1). Values only from /v1/activity; findings mark events that triggered them. */
export default function Activity({ path }: { path: string }) {
  const [status, setStatus] = useState<string>("all");
  const act = useResource((a) => a.activity(100));
  const conf = useResource((a) => a.conflicts());
  const triggers = new Set((conf.last?.data.findings ?? []).filter((f) => f.classification !== "clear").map((f) => f.trigger_event_key));
  const items = act.last?.data.activity ?? [];
  const shown = useMemo(() => (status === "all" ? items : items.filter((i) => i.status === status)), [items, status]);
  const days = useMemo(() => {
    const m = new Map<string, ActivityItem[]>();
    for (const i of shown) { const d = (i.occurred_at ?? i.observed_at ?? "").slice(0, 10) || "Undated"; if (!m.has(d)) m.set(d, []); m.get(d)!.push(i); }
    return [...m.entries()];
  }, [shown]);
  return (
    <AppShell path={path} title="Activity" stamp={<ReadStamp revision={act.last?.data.graph_revision} readAt={act.last?.readAt} loading={act.loading} />}
      crumbs={<><span>Workspace</span><span aria-hidden="true">/</span><b>Activity</b></>}>
      <div className="page">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-end" }}>
          <h1 className="page-h">Activity</h1>
          <label className="row small">Show <select value={status} onChange={(e) => setStatus(e.target.value)}>{["all", "accepted", "deferred", "rejected"].map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        </div>
        {act.last?.data.truncated && <Mark kind="partial">Showing the 100 most recent events</Mark>}
        {(!act.last || (act.result && !act.result.ok)) && <StateNote result={act.result} what="Activity" />}
        {act.last && shown.length === 0 && <Empty title="No activity for this filter" />}
        {days.map(([day, list]) => (
          <section key={day} aria-label={day}>
            <h2 className="label" style={{ margin: "0 0 8px" }}>{day === "Undated" ? day : new Date(day).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}</h2>
            <ol className="tl2">{list.map((i) => { const w = who(i); const hot = triggers.has(i.event_key); return (
              <li key={i.event_key} className={hot ? "is-hot" : ""}>
                <ProviderTile id={w.id} />
                <div className="tl2-b">
                  <div><b>{w.name}</b> {WHAT[i.event_kind] ?? i.event_kind}: <span>{subject(i)}</span>
                    {hot && <> <Mark kind="confirmed">started a conflict</Mark></>}
                    {i.status !== "accepted" && <> <Mark kind={i.status === "rejected" ? "blocked" : "potential"}>{i.status}</Mark></>}</div>
                  <div className="small muted">{(i.occurred_at ?? i.observed_at ?? "").slice(11, 16)} UTC · <Verif v={i.verification} /></div>
                  <details className="dec-d"><summary>Evidence</summary>
                    <dl className="kv mono small"><dt>Event</dt><dd>{i.event_id} · {short(i.event_key, 12)}</dd><dt>Actor</dt><dd>{i.actor_id ?? "—"}{i.runtime_id ? ` · ${i.runtime_id}` : ""}{i.session_id ? ` · ${short(i.session_id)}` : ""}</dd>
                      <dt>Ingested</dt><dd>{fmtDateTime(i.ingested_at)}</dd><dt>Evidence</dt><dd>{i.evidence_ids.map((e) => short(e, 10)).join(", ") || "—"}</dd></dl>
                  </details>
                </div>
              </li>); })}</ol>
          </section>
        ))}
      </div>
    </AppShell>
  );
}
