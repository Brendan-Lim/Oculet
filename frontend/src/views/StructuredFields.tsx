
// Known business shapes (founder policies) get labelled rows; empty values are omitted; anything structured that is
// not recognised goes into a technical disclosure that preserves the source representation exactly as returned.
import { Fragment } from "react";
import type { Entity } from "../adapter/contract";
import { titleOf } from "../graph/model";
import { fmtDateTime } from "../graph/present";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const empty = (v: unknown) => v == null || v === "" || v === false || (Array.isArray(v) && v.length === 0) || (isObj(v) && Object.values(v).every(empty));
const words = (k: string) => k.replace(/_at$/, "").replace(/_/g, " ");
const OPERATION: Record<string, string> = {
  internal_update: "Update Oculet's internal records", external_write: "Write to an external test account", external_read: "Read an external system",
  send_communication: "Send a communication", financial: "Financial action", reserve_capacity: "Reserve capacity",
};
const LABEL: Record<string, string> = {
  effect: "Effect", operation: "Action", roles: "Roles", actors: "Agents", targets: "Applies to", max_quantity: "Limit",
  channel: "Channel", window: "Time window", scope: "Scope", exclusive_work: "Exclusive work", historical_reference: "Historical reference",
  relied_on_revision: "Relied-on revision", purpose: "Purpose", fact: "Fact", action: "Action",
};

function scalar(k: string, v: unknown, name: (id: string) => string): string {
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (Array.isArray(v)) return v.map((x) => (k === "targets" ? name(String(x)) : String(x).replace(/_/g, " "))).join(", ");
  if (k === "operation") return OPERATION[String(v)] ?? String(v).replace(/_/g, " ");
  if (k === "effect") return String(v) === "allow" ? "Allowed" : String(v) === "deny" ? "Denied" : String(v);
  if (/_at$/.test(k) && typeof v === "string") return fmtDateTime(v);
  return String(v);
}
const isScalarish = (v: unknown) => !isObj(v) && (!Array.isArray(v) || v.every((x) => !isObj(x) && !Array.isArray(x)));

/** Rows for one record's current fields. Title is rendered elsewhere. */
export function StructuredFields({ fields, entities }: { fields: Obj; entities: Entity[] }) {
  const name = (id: string) => { const e = entities.find((x) => x.id === id); return e ? titleOf(e) : id; };
  const rows: [string, string][] = [];
  const technical: [string, unknown][] = [];
  for (const [k, v] of Object.entries(fields)) {
    if (k === "title" || empty(v)) continue;
    if (isScalarish(v)) { rows.push([words(k), scalar(k, v, name)]); continue; }
    if (k === "business" && isObj(v)) {
      const policy = isObj(v.policy) ? v.policy : null;
      if (policy) {
        for (const pk of ["effect", "operation", "targets", "roles", "actors", "max_quantity", "channel", "window", "scope"]) {
          const pv = policy[pk]; if (empty(pv)) continue;
          if (!isScalarish(pv)) { technical.push([`business.policy.${pk}`, pv]); continue; }
          rows.push([LABEL[pk] ?? words(pk), pk === "max_quantity" ? `${pv}${policy.unit ? " " + String(policy.unit).replace(/_/g, " ") : ""}` : scalar(pk, pv, name)]);
        }
      }
      for (const [bk, bv] of Object.entries(v)) {
        if (bk === "policy" || empty(bv)) continue;
        if (isScalarish(bv)) rows.push([LABEL[bk] ?? words(bk), scalar(bk, bv, name)]); else technical.push([`business.${bk}`, bv]);
      }
      continue;
    }
    technical.push([k, v]);
  }
  return (
    <>
      {rows.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}
      {technical.length > 0 && <>
        <dt>Other fields</dt>
        <dd><details className="sf-tech"><summary>{technical.length} structured field{technical.length === 1 ? "" : "s"} as returned</summary>
          {technical.map(([k, v]) => <div key={k}><span className="mono small">{k}</span><pre className="sf-pre">{JSON.stringify(v, null, 2)}</pre></div>)}
        </details></dd></>}
    </>
  );
}
