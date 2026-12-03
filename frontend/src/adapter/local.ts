// Local adapter: the loopback Oculet API through the Vite /api proxy, which attaches the owner-local read and
// founder bearers server-side. Responses are passed through; this module adds provenance labels and maps HTTP
// failures to explicit Result states. It contains no business rules.
import type { Adapter, Capabilities, Result, ReviewInput } from "./contract";

const BASE = "./api";
const now = () => new Date().toISOString();

async function call<T>(path: string, init?: RequestInit, extra?: Record<string, unknown>): Promise<Result<T>> {
  let response: Response;
  try {
    response = await fetch(BASE + path, { ...init, headers: { Accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}) } });
  } catch (error) {
    return { ok: false, status: "unavailable", reason: "The local Oculet API did not respond (" + String((error as Error).message || error) + ")" };
  }
  let body: unknown = null;
  try { body = await response.json(); } catch { body = null; }
  if (response.ok) return { ok: true, data: { ...(body as T), ...(extra || {}) } as T, readAt: now() };
  const detail = (body && typeof body === "object" && ("detail" in body || "error" in body))
    ? JSON.stringify((body as Record<string, unknown>).detail ?? (body as Record<string, unknown>).error) : response.statusText;
  const status = response.status === 401 || response.status === 403 ? "unauthorized"
    : response.status === 404 ? (path.startsWith("/v4/") ? "unavailable" : "not_found") : "error";
  return { ok: false, status, reason: detail, httpStatus: response.status };
}

const local = { provenance: "actual_local_state" as const };

export const localAdapter: Adapter = {
  async capabilities(): Promise<Capabilities> {
    const probe = await call<{ proposals: unknown[] }>("/v4/resolutions?limit=1");
    return {
      mode: "local", label: "Local · native Relate", founderDecisions: probe.ok, liveProviders: false,
      notes: probe.ok ? [] : ["Founder decisions are unavailable: the server has no founder registry, or the founder bearer is not configured (" + (probe.ok ? "" : probe.reason) + ")."],
    };
  },
  revision: () => call("/v1/revision"),
  graph: (limit = 100) => call<import("./contract").GraphProjection>(`/v1/graph?limit=${limit}`, undefined, { ...local, limit }),
  entity: (id) => call(`/v1/entities/${encodeURIComponent(id)}`),
  history: (id) => call(`/v1/entities/${encodeURIComponent(id)}/history`),
  context: (id) => call(`/v1/context/${encodeURIComponent(id)}`),
  blastRadius: (id) => call<import("./contract").BlastRadius>(`/v3/entities/${encodeURIComponent(id)}/blast-radius`, undefined, local),
  conflicts: () => call<import("./contract").Conflicts>("/v3/conflicts", undefined, local),
  conflictHistory: (id) => call(`/v3/conflicts/${encodeURIComponent(id)}/history`),
  metrics: () => call<import("./contract").Metrics>("/v3/business-metrics", undefined, local),
  activity: (limit = 100) => call<import("./contract").Activity>(`/v1/activity?limit=${limit}`, undefined, local),
  integrations: () => call<import("./contract").Integrations>("/v2/integrations", undefined, local),
  coverage: () => call("/v3/consistency-coverage"),
  proposals: (after, state) => {
    const q = new URLSearchParams({ limit: "40" });
    if (after) q.set("after", after);
    if (state) q.set("state", state);
    return call(`/v4/resolutions?${q}`);
  },
  proposal: (id) => call(`/v4/resolutions/${encodeURIComponent(id)}`),
  simulate: (refs) => call<import("./contract").Simulation>("/v4/simulations", { method: "POST", body: JSON.stringify({ proposals: refs }) }, local),
  simulation: (id) => call<import("./contract").Simulation>(`/v4/simulations/${encodeURIComponent(id)}`, undefined, local),
  review: (input: ReviewInput) => call("/v4/resolution-reviews", { method: "POST", body: JSON.stringify(input) }),
  reconcile: (ref) => call("/v4/resolution-reconciliation", { method: "POST", body: JSON.stringify(ref) }),
};
