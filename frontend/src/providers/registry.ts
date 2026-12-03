// Provider scopes, evidence labels and original Oculet glyphs.

export type ProviderKind = "agent" | "tool" | "context" | "system";
export type ProviderStatus = "verified_local" | "verified_test_account" | "verified_direct_read" | "adapter_ready" | "documented_untested" | "proposed";
export type Department = "founder" | "engineering" | "marketing" | "sales" | "support" | "finance";

export interface ProviderEntry {
  id: string;
  product: string;            // plain-text product name, always rendered
  accessibleName: string;
  kind: ProviderKind;
  glyph: string[];            // 12×12 original pixel glyph: "#" ink, "+" accent, "." empty
  status: ProviderStatus;
  statusDetail: string;
  evidence: string[];         // public evidence labels for the reported status
  brandSource: { url: string; retrieved: string; terms: string };
  redistribution: "original-oculet-glyph";
  officialAsset: null;        
  fallback: "glyph-and-name";
  lightDark: "single original glyph rendered in currentColor; works on light and dark";
}

export const KIND_LABEL: Record<ProviderKind, string> = {
  agent: "Autonomous agent", tool: "AI tool", context: "Context source", system: "Business system",
};

export const STATUS_LABEL: Record<ProviderStatus, { label: string; tone: "verified" | "unknown" }> = {
  verified_local: { label: "Verified locally", tone: "verified" },
  verified_test_account: { label: "Verified in test account", tone: "verified" },
  verified_direct_read: { label: "Verified · direct read", tone: "verified" },
  adapter_ready: { label: "Adapter ready · live read pending", tone: "unknown" },
  documented_untested: { label: "Documented MCP · not tested with Oculet", tone: "unknown" },
  proposed: { label: "Proposed · not connected", tone: "unknown" },
};

const R = "2026-11-27";

export const PROVIDERS: ProviderEntry[] = [
  {
    id: "claude-code", product: "Claude Code", accessibleName: "Claude Code (terminal glyph)", kind: "agent",
    glyph: [
      "############",
      "#..........#",
      "#.+........#",
      "#..+.......#",
      "#...+......#",
      "#..+.......#",
      "#.+...####.#",
      "#..........#",
      "#..........#",
      "############",
      "............",
      "............"],
    status: "verified_local",
    statusDetail: "Model-selected MCP calls with durable receipts and three automatic hook observations, in local tests",
    evidence: ["Recorded scoped agent test"],
    brandSource: { url: "https://code.claude.com/docs/en/legal-and-compliance", retrieved: R,
      terms: "Plain-text 'runs Claude Code' is allowed; logo use needs Anthropic's written permission (Trademark Guidelines)." },
    redistribution: "original-oculet-glyph", officialAsset: null, fallback: "glyph-and-name",
    lightDark: "single original glyph rendered in currentColor; works on light and dark",
  },
  {
    id: "codex", product: "Codex", accessibleName: "Codex (braces glyph)", kind: "agent",
    glyph: [
      "............",
      "...##..##...",
      "..#......#..",
      "..#......#..",
      "..#......#..",
      ".#...++...#.",
      "..#......#..",
      "..#......#..",
      "..#......#..",
      "...##..##...",
      "............",
      "............"],
    status: "verified_local",
    statusDetail: "Model-selected MCP calls verified; automatic hook observations verified after owner project trust",
    evidence: ["Integration evidence summary", "Recorded agent hook observations"],
    brandSource: { url: "https://openai.com/brand/", retrieved: R,
      terms: "Logo only as provided, when related to OpenAI services, never implying endorsement; other uses need permission. No Codex icon file located." },
    redistribution: "original-oculet-glyph", officialAsset: null, fallback: "glyph-and-name",
    lightDark: "single original glyph rendered in currentColor; works on light and dark",
  },
  {
    id: "github", product: "GitHub", accessibleName: "GitHub (branch glyph)", kind: "system",
    glyph: [
      "............",
      "..##....##..",
      "..##....##..",
      "...#....#...",
      "...#...#....",
      "...#..#.....",
      "...#+#......",
      "...#........",
      "...#........",
      "..##........",
      "..##........",
      "............"],
    status: "verified_test_account",
    statusDetail: "Test-repository reads verified. The integrated executor made one founder-approved milestone title update, independently read back and reconciled in native Relate (register v12)",
    evidence: ["Integration evidence summary", "Recorded provider readback", "Documented integration scope"],
    brandSource: { url: "https://brand.github.com/foundations/logo", retrieved: R,
      terms: "A permitted, unmodified GitHub logo may show integration; no implied affiliation. Oculet uses an original glyph." },
    redistribution: "original-oculet-glyph", officialAsset: null, fallback: "glyph-and-name",
    lightDark: "single original glyph rendered in currentColor; works on light and dark",
  },
  {
    id: "wispr-flow-notetaker", product: "Wispr Flow Notetaker", accessibleName: "Wispr Flow Notetaker (waveform glyph)", kind: "context",
    glyph: [
      "............",
      "......#.....",
      "....#.#.....",
      "....#.#..#..",
      "..#.#.#..#..",
      "+.#.#.#.##.+",
      "..#.#.#..#..",
      "....#.#..#..",
      "....#.#.....",
      "......#.....",
      "............",
      "............"],
    status: "verified_direct_read",
    statusDetail: "Oculet registered its own OAuth client on a dedicated Free account, read one owner-approved meeting summary over MCP, kept it in native Relate after reopening and matched a manual repeat read. Read-only; no background sync.",
    evidence: ["Integration evidence summary", "Recorded Wispr read and native graph readback"],
    brandSource: { url: "https://wisprflow.ai/media-kit", retrieved: R,
      terms: "Media kit offered; third-party product use not addressed. Not used." },
    redistribution: "original-oculet-glyph", officialAsset: null, fallback: "glyph-and-name",
    lightDark: "single original glyph rendered in currentColor; works on light and dark",
  },
  {
    id: "viktor", product: "Viktor", accessibleName: "Viktor (staff badge glyph)", kind: "agent",
    glyph: [
      ".....++.....",
      "..########..",
      "..#......#..",
      "..#..##..#..",
      "..#..##..#..",
      "..#......#..",
      "..#.####.#..",
      "..#......#..",
      "..#.###..#..",
      "..#......#..",
      "..########..",
      "............"],
    status: "adapter_ready",
    statusDetail: "Oculet's independent adapter passed controlled MCP tests with native Relate persistence. Authenticated access needs an eligible credential; no live Viktor read yet.",
    evidence: ["Integration evidence summary", "Controlled direct MCP tests"],
    brandSource: { url: "https://viktor.com/brand", retrieved: R,
      terms: "Logo packs offered for official materials; third-party use not addressed. Not used." },
    redistribution: "original-oculet-glyph", officialAsset: null, fallback: "glyph-and-name",
    lightDark: "single original glyph rendered in currentColor; works on light and dark",
  },
  {
    id: "grok", product: "Grok Bot", accessibleName: "Grok Bot (chat glyph)", kind: "agent",
    glyph: [
      "............",
      ".##########.",
      ".#........#.",
      ".#.+..+.+.#.",
      ".#........#.",
      ".#........#.",
      ".####.#####.",
      "....#.#.....",
      "....##......",
      "....#.......",
      "............",
      "............"],
    status: "proposed",
    statusDetail: "Proposed; no connection path verified",
    evidence: ["Documented investigation target"],
    brandSource: { url: "https://x.ai/legal/brand-guidelines", retrieved: R,
      terms: "Page returned HTTP 403 to retrieval; terms not established. Not used." },
    redistribution: "original-oculet-glyph", officialAsset: null, fallback: "glyph-and-name",
    lightDark: "single original glyph rendered in currentColor; works on light and dark",
  },
  {
    id: "happenstance", product: "Happenstance", accessibleName: "Happenstance (people search glyph)", kind: "tool",
    glyph: [
      "............",
      "...####.....",
      "..#....#....",
      ".#..##..#...",
      ".#.#++#.#...",
      ".#..##..#...",
      "..#....#....",
      "...####.#...",
      ".........#..",
      "..........#.",
      "...........#",
      "............"],
    status: "documented_untested",
    statusDetail: "Publishes an interface; never connected to Oculet",
    evidence: ["Provider capability documentation"],
    brandSource: { url: "https://happenstance.ai/terms", retrieved: R,
      terms: "Terms forbid use of its marks without prior written consent. Not used." },
    redistribution: "original-oculet-glyph", officialAsset: null, fallback: "glyph-and-name",
    lightDark: "single original glyph rendered in currentColor; works on light and dark",
  },
  {
    id: "gmail", product: "Gmail", accessibleName: "Gmail (envelope glyph)", kind: "system",
    glyph: [
      "............",
      "............",
      "############",
      "##........##",
      "#.#......#.#",
      "#..#....#..#",
      "#...#++#...#",
      "#....##....#",
      "#..........#",
      "############",
      "............",
      "............"],
    status: "verified_test_account",
    statusDetail: "Test-inbox reads verified; one integrated, owner-approved unsent test draft independently read back",
    evidence: ["Integration evidence summary", "Recorded test inbox workflow"],
    brandSource: { url: "https://about.google/brand-resource-center/products-and-services/", retrieved: R,
      terms: "Plain-text 'works with Gmail' preferred; product icons need a Partner Marketing Hub permission request. Not used." },
    redistribution: "original-oculet-glyph", officialAsset: null, fallback: "glyph-and-name",
    lightDark: "single original glyph rendered in currentColor; works on light and dark",
  },
];

export const providerById = (id: string) => PROVIDERS.find((p) => p.id === id);

/** Map a backend runtime identifier (from /v2/integrations principals) to a registry entry. */
export function providerForRuntime(runtime?: string | null) {
  if (!runtime) return undefined;
  if (runtime === "claude-code") return providerById("claude-code");
  if (runtime === "codex") return providerById("codex");
  return undefined;
}
