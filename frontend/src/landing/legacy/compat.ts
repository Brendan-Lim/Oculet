// Bind the landing renderer to the shared brand, mascot and provider registry.
import { BRAND } from "../../brand/brand";
import "../../brand/oc";                       // loads the original mascot source (window.OC)
import { PROVIDERS } from "../../providers/registry";
import { EVIDENCE, FUTURES, KIND, LIMITS, NEXT, STATUS, WEEK, WORKFORCE } from "../data";
import { NAMES } from "../../content/presentation";

const w = window as unknown as Record<string, any>;
w.OCULET_BRAND = { ...BRAND, mascot: { ...BRAND.mascot }, links: { demo: "#/demo/launch/1", workforce: "#/demo/launch/1", runLocally: "#run" } };

const G: Record<string, string> = {
  confirmed: `<path d="M6 1 L11 6 L6 11 L1 6 Z" fill="currentColor"/>`,
  potential: `<path d="M6 1.6 L10.4 6 L6 10.4 L1.6 6 Z" fill="none" stroke="currentColor" stroke-width="1.5"/>`,
  unknown: `<rect x="1.5" y="1.5" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.3" stroke-dasharray="2 1.5"/><path d="M4.6 4.7a1.5 1.5 0 1 1 2.1 1.4c-.5.2-.7.5-.7 1" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="6" cy="8.6" r=".7" fill="currentColor"/>`,
  clear: `<circle cx="6" cy="6" r="4.3" fill="none" stroke="currentColor" stroke-width="1.4"/>`,
  verified: `<path d="M2 6.3 L4.8 9 L10 3.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"/>`,
  hypo: `<circle cx="3" cy="3" r="1.6" fill="currentColor"/><circle cx="3" cy="9.5" r="1.6" fill="currentColor"/><circle cx="9.2" cy="5" r="1.6" fill="currentColor"/><path d="M3 4.4 V8 M3 6.8 C3 5.3 6 5 7.8 5" fill="none" stroke="currentColor" stroke-width="1.2"/>`,
  sim: `<circle cx="6" cy="6" r="4.3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-dasharray="1.6 1.6"/>`,
  blocked: `<circle cx="6" cy="6" r="4.4" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3 9 L9 3" stroke="currentColor" stroke-width="1.4"/>`,
  changed: `<path d="M2 6 H9 M6.5 3 L9.5 6 L6.5 9" fill="none" stroke="currentColor" stroke-width="1.5"/>`,
  arrow: `<path d="M2 6 H10 M7 3 L10 6 L7 9" fill="none" stroke="currentColor" stroke-width="1.5"/>`,
  founder: `<path d="M6 1.3 L7.4 4.4 L10.7 4.6 L8.1 6.8 L9 10.1 L6 8.3 L3 10.1 L3.9 6.8 L1.3 4.6 L4.6 4.4 Z" fill="currentColor"/>`,
  pin: `<path d="M6 1.5 V7 M3.5 4.5 H8.5 M6 7 L6 10.5" stroke="currentColor" stroke-width="1.4" fill="none"/><circle cx="6" cy="4.5" r="2.4" fill="none" stroke="currentColor" stroke-width="1.3"/>`,
};
const K: Record<string, string> = {
  Milestone: '<path d="M4 14V2.5M4 3h7.5l-1.6 2.5L11.5 8H4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
  Commitment: '<path d="M3 8.5l3 3 7-7.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="8" cy="8" r="6.6" fill="none" stroke="currentColor" stroke-width="1.3" opacity=".45"/>',
  Task: '<rect x="2.5" y="2.5" width="11" height="11" rx="3" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5.3 8.2l1.8 1.8 3.6-3.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
  Customer: '<circle cx="8" cy="5.5" r="2.7" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M2.8 14c.6-2.8 2.7-4.2 5.2-4.2s4.6 1.4 5.2 4.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
  Lead: '<circle cx="8" cy="8" r="5.8" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="8" r="2.8" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="8" r=".9" fill="currentColor"/>',
  Reservation: '<path d="M2.5 4.5h11v2a1.5 1.5 0 000 3v2h-11v-2a1.5 1.5 0 000-3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M9.5 5v6" stroke="currentColor" stroke-width="1.2" stroke-dasharray="1.2 1.4"/>',
};
const providerGlyph = (id: string, size = 16) => {
  const p = PROVIDERS.find((x) => x.id === id);
  if (!p) return "";
  let r = "";
  p.glyph.forEach((row, y) => row.split("").forEach((k, x) => { if (k === "#") r += `<rect x="${x}" y="${y}" width="1" height="1"/>`; if (k === "+") r += `<rect x="${x}" y="${y}" width="1" height="1" fill="var(--pv-accent, currentColor)"/>`; }));
  return `<svg viewBox="0 0 12 12" width="${size}" height="${size}" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true">${r}</svg>`;
};
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches || /[?&]reduced=1/.test(location.search);
const ease = { inOut3: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2), out3: (t: number) => 1 - Math.pow(1 - t, 3),
  outBack: (t: number) => { const c1 = 1.5, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); } };

w.WF = {
  glyph: (name: string, size = 12) => `<svg width="${size}" height="${size}" viewBox="0 0 12 12" aria-hidden="true">${G[name] ?? ""}</svg>`,
  kindIcon: (kind: string, s = 16) => `<svg width="${s}" height="${s}" viewBox="0 0 16 16" aria-hidden="true">${K[kind] ?? K.Task}</svg>`,
  mark(kind: string, text?: string) {
    const words: Record<string, string> = { confirmed: "Confirmed", potential: "Potential", unknown: "Unknown", clear: "Clear", verified: "Verified", hypo: "Hypothetical", sim: "Simulated", changed: "Changed" };
    const cls = kind === "changed" ? "ink" : kind;
    return `<span class="st st--${cls}">${w.WF.glyph(kind, 11)}${text || words[kind] || kind}</span>`;
  },
  providerGlyph,
  /** 6C: hero cards show the product's original pixel glyph (vendor identity) with a department ring (role), never initials. */
  cardIcon(c: { rt: string; who: string }) {
    const id = /Claude Code/.test(c.rt) ? "claude-code" : /Codex/.test(c.rt) ? "codex" : /Gmail/.test(c.rt) ? "gmail" : "";
    const dep = /Sales/.test(c.who) ? "sales" : /Marketing/.test(c.who) ? "marketing" : /Engineering/.test(c.who) ? "engineering" : "founder";
    return `<span class="rd rd--pv pv-${id || "neutral"} dep-${dep}" title="${c.rt} · ${c.who}">${providerGlyph(id, 18)}</span>`;
  },
  lockup: (size = 32, theme?: string) => (window as any).Oculet.lockup(size, theme),
  lerp: (a: number, b: number, t: number) => a + (b - a) * t,
  ease, reduced,
  sleep: (ms: number) => new Promise((r) => setTimeout(r, reduced() ? 0 : ms)),
  tween(dur: number, fn: (v: number, t: number) => void, e?: (t: number) => number) {
    return new Promise<void>((res) => {
      if (reduced() || dur <= 0) { fn(1, 1); return res(); }
      const t0 = performance.now(), f = e || ease.inOut3;
      (function step(now: number) { const t = Math.min(1, (now - t0) / dur); fn(f(t), t); t < 1 ? requestAnimationFrame(step) : res(); })(t0);
    });
  },
  study: () => "",
  names: NAMES,
  oculet: { STATUS, KIND, WORKFORCE, NEXT, WEEK, EVIDENCE, LIMITS },
  fixture: { futures: { branches: FUTURES } },
};
