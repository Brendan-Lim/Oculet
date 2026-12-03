
// MCP tool names, APIs, database identifiers, fixtures and archives keep it, and the UI never shows it as the
// product name.

export type MascotState = "idle" | "blink" | "observe" | "alert" | "futures" | "hello";

export const BRAND = {
  product: "Oculet",
  wordmark: "oculet",
  wordmarkStyle: "pixel",
  tagline: { line1: "Many agents.", line2: "One watchful eye." },
  valueProposition:
    "Connect your AI workforce, catch conflicting decisions, understand their consequences and stay in control.",
  problem:
    "Every AI agent can make a reasonable decision in isolation while their combined decisions damage the business.",
  mascot: {
    name: "Oculet",
    referAs: "Oculet, the cyclops",
    sprite: "O",
    shorts: "ink",
    states: ["idle", "blink", "observe", "alert", "futures", "hello"] as MascotState[],
    rule: "Decorative movement never implies unobserved live activity. Alert is reserved for a confirmed finding.",
  },
  colour: { brand: "#0007cb", canvas: "#faf9f6", night: "#070a2e", hypothetical: "#0369a1" },
  meta: {
    siteName: "Oculet",
    title: "Oculet · Many agents. One watchful eye.",
    description:
      "Oculet connects your AI workforce in one business graph, catches conflicting decisions, shows their consequences and keeps the founder in control.",
    themeColor: "#0007cb",
    locale: "en",
  },
} as const;

export const pageTitle = (page?: string) => (page ? `${BRAND.product} · ${page}` : BRAND.meta.title);
