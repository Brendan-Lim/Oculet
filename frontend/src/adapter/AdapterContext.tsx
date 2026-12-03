import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Adapter, Capabilities, Result } from "./contract";

const Ctx = createContext<{ adapter: Adapter; caps: Capabilities | null; refresh: () => void; tick: number } | null>(null);

export function AdapterProvider({ adapter, children }: { adapter: Adapter; children: ReactNode }) {
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => { adapter.capabilities().then(setCaps); }, [adapter, tick]);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  return <Ctx.Provider value={{ adapter, caps, refresh, tick }}>{children}</Ctx.Provider>;
}

export function useAdapter() {
  const c = useContext(Ctx);
  if (!c) throw new Error("AdapterProvider missing");
  return c;
}

/** Keep the previous successful value visible while a resource reloads. */
export function useResource<T>(load: (a: Adapter) => Promise<Result<T>>, deps: unknown[] = []) {
  const { adapter, tick } = useAdapter();
  const [state, setState] = useState<{ result: Result<T> | null; last: { data: T; readAt: string } | null; loading: boolean }>({ result: null, last: null, loading: true });
  const seq = useRef(0);
  useEffect(() => {
    const n = ++seq.current;
    setState((s) => ({ ...s, loading: true }));
    load(adapter).then((result) => {
      if (n !== seq.current) return;
      setState((s) => ({ result, loading: false, last: result.ok ? { data: result.data, readAt: result.readAt } : s.last }));
    });
  }, [adapter, tick, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}
