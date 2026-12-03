// Typed access to Oculet's original sprite and wordmark API.
import "./oculet-sprites.js";
import { BRAND, type MascotState } from "./brand";

type Grid = string[][];
interface Frame { ms: number; [k: string]: unknown }
interface OCApi {
  setPants(k: string): void;
  states(id: string): Record<string, Frame[]>;
  compose(id: string, f: object): Grid;
  favicon(id: string): Grid;
  palFor(id: string, name: string): Record<string, string>;
  toSVG(g: Grid, pal: Record<string, string>, opts: { size?: number; noShadow?: boolean }): string;
  toCanvas(cv: HTMLCanvasElement, g: Grid, pal: Record<string, string>, scale: number): void;
  pixelWord(word: string, color: string, scale: number): string;
}

export const OC = (globalThis as unknown as { OC: OCApi }).OC;
OC.setPants(BRAND.mascot.shorts);
const ID = BRAND.mascot.sprite;

/** Still frame that best explains each state when nothing moves. */
export const KEY_FRAME: Record<string, number> = { idle: 0, blink: 2, observe: 2, alert: 6, futures: 2, hello: 0 };

export function prefersReducedMotion() {
  if (typeof window === "undefined") return true;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches || /[?&]reduced=1/.test(location.search);
}

export const mascotFrames = (state: MascotState) => OC.states(ID)[state] ?? OC.states(ID).idle;
export const palette = (theme: "light" | "dark" = "light") => OC.palFor(ID, theme === "dark" ? "dark" : "color");
export function drawMascot(cv: HTMLCanvasElement, frame: object, scale: number, theme: "light" | "dark" = "light") {
  OC.toCanvas(cv, OC.compose(ID, frame), palette(theme), scale);
}
export function mascotSVG(size: number, theme: "light" | "dark" = "light") {
  const g = size < 32 ? OC.favicon(ID) : OC.compose(ID, {});
  return OC.toSVG(g, palette(theme), { size, noShadow: true });
}
export function wordmarkSVG(px: number, theme: "light" | "dark" = "light") {
  return OC.pixelWord(BRAND.wordmark, theme === "dark" ? "#faf9f6" : BRAND.colour.brand, px);
}
export function faviconDataURL() {
  const cv = document.createElement("canvas");
  OC.toCanvas(cv, OC.favicon(ID), palette("light"), 2);
  return cv.toDataURL("image/png");
}
