import type { Entity, Finding } from "../adapter/contract";
import { titleOf } from "../graph/model";
import { CapacityBar, DateCompare } from "../lib/viz";
import { Glyph } from "../lib/glyphs";

/** A finding drawn from its own returned inputs: date comparison (CF-01), capacity (CF-02) or dependency on an
 *  unavailable capability (CF-05). Renders nothing when the backend returned no comparable inputs. */
export function FindingVisual({ f, entities }: { f: Finding; entities: Entity[] }) {
  const i = f.inputs as Record<string, unknown>;
  const t = (id?: string) => { const e = entities.find((x) => x.id === id); return e ? titleOf(e) : id ?? ""; };
  if (f.detector === "CF-01" && i.due_at && i.available_at)
    return <DateCompare a={String(i.due_at)} b={String(i.available_at)} aLabel={`${t(f.entity_ids[0])} due`} bLabel={`${t(f.entity_ids[1])} available`} conflict={f.constraint === "violated"} />;
  if (f.detector === "CF-02" && typeof i.capacity === "number")
    return <CapacityBar capacity={i.capacity as number} held={Number(i.reserved ?? 0)} requested={i.requested != null ? Number(i.requested) : undefined} unit={String(i.unit ?? "units").replace(/_/g, " ")} />;
  if (f.detector === "CF-05" && i.status)
    return <div className="jr-cap"><span className="vch-n">{t(f.entity_ids[0])}</span><Glyph name="arrow" size={12} /><span className={`vch-n${f.constraint === "violated" ? " is-x" : ""}`}>{t(f.entity_ids[1])}: {String(i.status)}</span></div>;
  return null;
}
