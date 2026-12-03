import { providerById, type ProviderEntry } from "./registry";

/** Original Oculet pixel glyph for a provider, drawn in currentColor with a muted accent.
 *  Decorative by default: the product's plain-text name is always rendered next to it by the caller. */
export function ProviderGlyph({ id, size = 20, title }: { id: string; size?: number; title?: string }) {
  const p = providerById(id);
  if (!p) return <NeutralGlyph size={size} />;
  return <GlyphSVG p={p} size={size} title={title} />;
}

function GlyphSVG({ p, size, title }: { p: ProviderEntry; size: number; title?: string }) {
  const rects: JSX.Element[] = [];
  p.glyph.forEach((row, y) => row.split("").forEach((k, x) => {
    if (k === "#") rects.push(<rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" />);
    if (k === "+") rects.push(<rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill="var(--pv-accent, currentColor)" />);
  }));
  return (
    <svg className="pv-glyph" viewBox="0 0 12 12" width={size} height={size} shapeRendering="crispEdges" fill="currentColor"
      role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true} data-provider={p.id}>
      {title ? <title>{title}</title> : null}
      {rects}
    </svg>
  );
}

function NeutralGlyph({ size }: { size: number }) {
  return (
    <svg className="pv-glyph" viewBox="0 0 12 12" width={size} height={size} shapeRendering="crispEdges" fill="currentColor" aria-hidden="true">
      <rect x="2" y="2" width="8" height="1" /><rect x="2" y="9" width="8" height="1" /><rect x="2" y="2" width="1" height="8" /><rect x="9" y="2" width="1" height="8" />
    </svg>
  );
}

/** Identity tile: the product's original glyph on its Oculet identity colour (never a status colour). */
export function ProviderTile({ id, size = "md" }: { id: string; size?: "sm" | "md" | "lg" }) {
  const px = size === "lg" ? 26 : size === "sm" ? 14 : 18;
  return <span className={`pv-tile pv-${providerById(id) ? id : "neutral"}${size !== "md" ? " pv-tile--" + size : ""}`} aria-hidden="true"><ProviderGlyph id={id} size={px} /></span>;
}

/** Glyph + plain-text name. Never implies partnership or a verified connection: status is shown separately. */
export function ProviderName({ id, size = "md" }: { id: string; size?: "sm" | "md" | "lg" }) {
  const p = providerById(id);
  return (
    <span className="pv-name">
      <ProviderTile id={id} size={size} />
      <span>{p ? p.product : id}</span>
    </span>
  );
}
