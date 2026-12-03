import type { DependencyPath, Relationship } from "../adapter/contract.ts";

export const relationshipWords = (kind: string) => kind.toLowerCase().replaceAll("_", " ");

export function pathHops(path: DependencyPath, relationships: ReadonlyMap<string, Relationship>) {
  return path.entity_ids.slice(1).map((to, index) => {
    const from = path.entity_ids[index];
    const id = path.relationship_ids[index];
    const relation = relationships.get(id);
    if (relation?.subject_id === from && relation.object_id === to)
      return { from, to, relation, direction: "forward" as const };
    if (relation?.subject_id === to && relation.object_id === from)
      return { from, to, relation, direction: "reverse" as const };
    return { from, to, relation: null, direction: "unknown" as const };
  });
}
