import { useEffect, useRef } from "react";
import type { MascotState } from "./brand";
import { BRAND } from "./brand";
import { KEY_FRAME, drawMascot, mascotFrames, mascotSVG, prefersReducedMotion, wordmarkSVG } from "./oc";



export function Mascot({ state = "idle", scale = 4, theme = "light", loop = true, label, aim, className }: {
  state?: MascotState; scale?: number; theme?: "light" | "dark"; loop?: boolean; label?: string;
  aim?: { dx?: number; dy?: number } | null; className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const aimRef = useRef(aim);
  aimRef.current = aim;
  useEffect(() => {
    const cv = ref.current!;
    const frames = mascotFrames(state);
    const draw = (i: number) => drawMascot(cv, { ...frames[i % frames.length], ...(aimRef.current || {}) }, scale, theme);
    cv.dataset.state = state;
    if (prefersReducedMotion()) { draw(KEY_FRAME[state] ?? 0); cv.dataset.playing = "false"; return; }
    let i = 0, t: number | undefined, stopped = false;
    const step = () => {
      if (stopped) return;
      draw(i);
      const last = i === frames.length - 1;
      t = window.setTimeout(() => { if (last && !loop) { cv.dataset.playing = "false"; return; } i = (i + 1) % frames.length; step(); }, frames[i].ms);
    };
    cv.dataset.playing = "true";
    step();
    return () => { stopped = true; window.clearTimeout(t); };
  }, [state, scale, theme, loop]);
  return (
    <canvas ref={ref} className={"oc-cv " + (className || "")} style={{ imageRendering: "pixelated" }}
      role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} />
  );
}

/** Static mark (16 px master below 32 px). */
export function MascotMark({ size = 32, theme = "light" }: { size?: number; theme?: "light" | "dark" }) {
  return <span className="oc-mark" aria-hidden="true" dangerouslySetInnerHTML={{ __html: mascotSVG(size, theme) }} />;
}

/** Lockup: mascot + pixel wordmark, named "Oculet" for assistive technology. */
export function Lockup({ size = 32, theme = "light" }: { size?: number; theme?: "light" | "dark" }) {
  const px = Math.max(2, Math.round(size / 10));
  return (
    <span className="oc-lk" role="img" aria-label={BRAND.product}>
      <MascotMark size={size} theme={theme} />
      <span className="oc-lk-w" aria-hidden="true" dangerouslySetInnerHTML={{ __html: wordmarkSVG(px, theme) }} />
    </span>
  );
}
