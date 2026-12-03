import { lazy, Suspense, useMemo } from "react";
import { AdapterProvider } from "./adapter/AdapterContext";
import type { Adapter } from "./adapter/contract";
import { localAdapter } from "./adapter/local";
import { useRoute } from "./lib/router";
import { CompanyGraph } from "./views/CompanyGraph";

const Landing = lazy(() => import("./landing/Landing"));
const Journey = lazy(() => import("./demo/Journey"));
const Views = {
  decisions: lazy(() => import("./views/Decisions")),
  conflicts: lazy(() => import("./views/Conflicts")),
  activity: lazy(() => import("./views/Activity")),
  metrics: lazy(() => import("./views/Metrics")),
  execution: lazy(() => import("./views/Execution")),
  workforce: lazy(() => import("./views/Workforce")),
  setup: lazy(() => import("./views/Setup")),
  blast: lazy(() => import("./views/BlastRadius")),
  futures: lazy(() => import("./views/ParallelFutures")),
  review: lazy(() => import("./views/Review")),
  history: lazy(() => import("./views/History")),
};

export function App({ mode }: { mode: "local" | "public" }) {
  const path = useRoute();
  const adapter: Adapter | Promise<Adapter> = useMemo(
    () => __OCULET_MODE__ === "local" ? localAdapter : import("./adapter/public").then((m) => m.publicAdapter),
    [],
  );
  if (path === "/" && mode === "public") return <Suspense fallback={null}><Landing /></Suspense>;
  if (path.startsWith("/demo")) return <Suspense fallback={<Boot />}><Journey path={path} /></Suspense>;
  return <AdapterGate adapter={adapter}><Route path={path === "/" ? "/app/graph" : path} /></AdapterGate>;
}

function Route({ path }: { path: string }) {
  const seg = path.split("/")[2] ?? "graph";
  if (seg === "graph") return <CompanyGraph path={path} />;
  const View = (Views as Record<string, React.LazyExoticComponent<(p: { path: string }) => JSX.Element>>)[seg];
  if (!View) return <CompanyGraph path="/app/graph" />;
  return <Suspense fallback={<Boot />}><View path={path} /></Suspense>;
}

function Boot() {
  return <div className="boot" role="status">Loading…</div>;
}

import { useEffect, useState } from "react";
function AdapterGate({ adapter, children }: { adapter: Adapter | Promise<Adapter>; children: React.ReactNode }) {
  const [a, setA] = useState<Adapter | null>(adapter instanceof Promise ? null : adapter);
  useEffect(() => { if (adapter instanceof Promise) adapter.then(setA); else setA(adapter); }, [adapter]);
  if (!a) return <Boot />;
  return <AdapterProvider adapter={a}>{children}</AdapterProvider>;
}
