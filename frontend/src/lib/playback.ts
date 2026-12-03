// Stage-aware guided-demo playback (final polish §5). One authoritative clock per stage:
//   elapsed = acc + (now − since) while running; acc is frozen on pause and reset on every stage change.
// A single deadline timer advances the stage; the progress display only READS this clock (it never advances anything).
// Durations are proposed usability defaults, not measured reading times. null = wait for the visitor; 0 = stop here.
import { useCallback, useEffect, useRef, useState } from "react";

/** Proposed default reading time per stage in seconds (1..10). Stage 8 waits for the visitor; stage 10 stops. */
export const STAGE_SECONDS: (number | null)[] = [8, 6, 7, 8, 10, 12, 18, null, 8, 0];

/** Adapt the default to the content actually rendered at this stage (more outcomes to read = more time). */
export function stageDuration(stage: number, density: { alternatives?: number; staleRound?: boolean; paths?: number } = {}): number | null {
  const base = STAGE_SECONDS[stage - 1];
  if (base == null || base === 0) return base;
  let s = base;
  if (stage === 5 && (density.paths ?? 0) > 3) s += 2 * ((density.paths ?? 0) - 3);
  if (stage === 7) { s += 4 * Math.max(0, (density.alternatives ?? 2) - 2); if (density.staleRound) s += 8; }
  return s * 1000;
}

export type PauseReason = "user" | "evidence" | "edit" | "hidden" | null;
export interface Clock { acc: number; since: number | null; duration: number | null; stage: number }

/** Playback state for one journey. `ready` must be true only once the stage's computation and essential content are
 *  rendered; the reading interval does not start (or run) before that. `advance` moves to the next stage. */
export function usePlayback(stage: number, ready: boolean, duration: number | null, advance: () => void, autostart = false) {
  const [playing, setPlaying] = useState(autostart);
  const [reason, setReason] = useState<PauseReason>(null);
  const clock = useRef<Clock>({ acc: 0, since: null, duration, stage });
  const adv = useRef(advance); adv.current = advance;

  // 1 · every stage change starts a fresh clock (declared before the ticker so it runs after the ticker's cleanup)
  useEffect(() => { clock.current = { acc: 0, since: null, duration, stage }; }, [stage]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { clock.current.duration = duration; }, [duration]);

  // 2 · the single deadline timer for the current stage
  const running = playing && ready && duration != null && duration > 0;
  useEffect(() => {
    if (!running) return;
    const c = clock.current;
    c.since = performance.now();
    const left = Math.max(0, (c.duration ?? 0) - c.acc);
    const t = window.setTimeout(() => { c.acc = c.duration ?? 0; c.since = null; adv.current(); }, left);
    return () => { window.clearTimeout(t); if (c.since != null) { c.acc += performance.now() - c.since; c.since = null; } };
  }, [running, stage, duration]);

  // 3 · the final stage stops playback and stays visible
  useEffect(() => { if (playing && duration === 0) setPlaying(false); }, [playing, duration]);

  // 4 · hiding the tab pauses
  useEffect(() => {
    const on = () => { if (document.hidden) { setPlaying((p) => { if (p) setReason("hidden"); return false; }); } };
    document.addEventListener("visibilitychange", on); return () => document.removeEventListener("visibilitychange", on);
  }, []);

  const pause = useCallback((why: Exclude<PauseReason, null> = "user") => setPlaying((p) => { if (p) setReason(why); return false; }), []);
  const play = useCallback(() => { setReason(null); setPlaying(true); }, []);
  const stop = useCallback(() => { setReason(null); setPlaying(false); }, []);
  return { playing, reason, running, waiting: playing && ready && duration == null, clock, pause, play, stop };
}

/** Elapsed and remaining time of the current stage, read from the authoritative clock (display only). */
export function readClock(c: Clock) {
  const elapsed = c.acc + (c.since != null ? performance.now() - c.since : 0);
  const d = c.duration ?? 0;
  return { elapsed: Math.min(elapsed, d), remaining: Math.max(0, d - elapsed), fraction: d > 0 ? Math.min(1, elapsed / d) : 0 };
}
