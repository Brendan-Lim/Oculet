import { useCallback, useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "../brand/oc";

/** One serial, cancellable sequence (MOTION_SPEC B1, GRAPH_INTERACTION_SPEC Blast Radius controls).
 *  The rendered state is a pure function of `stage`, so Run, Step, Skip and Replay can never interleave or lose a
 *  mark: a newer action cancels a running sequence at its next stage boundary, and every path to a stage renders
 *  the same thing. Reduced motion jumps straight to the final stage. */
export function useSequence(final: number, durationOf: (stage: number) => number, opts: { autoplay?: boolean; resetKey?: unknown } = {}) {
  const reduced = prefersReducedMotion();
  const [stage, setStage] = useState(reduced ? final : 0);
  const [running, setRunning] = useState(false);
  const token = useRef(0);
  const stageRef = useRef(stage);
  stageRef.current = stage;

  const playFrom = useCallback(async (from: number) => {
    const my = ++token.current;
    if (reduced) { setStage(final); setRunning(false); return; }
    setRunning(true);
    for (let s = from; s <= final; s++) {
      if (token.current !== my) return;
      setStage(s);
      await new Promise((r) => setTimeout(r, durationOf(s)));
    }
    if (token.current === my) setRunning(false);
  }, [final, durationOf, reduced]);

  const run = useCallback(() => playFrom(stageRef.current >= final ? 0 : stageRef.current + 1), [playFrom, final]);
  const replay = useCallback(() => playFrom(0), [playFrom]);
  const step = useCallback(() => { token.current++; setRunning(false); setStage((s) => Math.min(final, s + 1)); }, [final]);
  const skip = useCallback(() => { token.current++; setRunning(false); setStage(final); }, [final]);
  const jump = useCallback((s: number) => { token.current++; setRunning(false); setStage(Math.max(0, Math.min(final, s))); }, [final]);

  useEffect(() => {
    token.current++;
    if (reduced) { setStage(final); return; }
    setStage(0);
    if (opts.autoplay) { const t = setTimeout(() => playFrom(1), 500); return () => clearTimeout(t); }
  }, [opts.resetKey, final]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { token.current++; }, []);

  return { stage, running, run, replay, step, skip, jump, final };
}
