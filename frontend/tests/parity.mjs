
// production stepwise engine (src/adapter/public/engine.ts), in Chromium, WebKit and Firefox, on Relate WASM 1.2.0,
// compared with the recorded native outputs in the frozen contract. Writes tests/results/parity.json.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { chromium, webkit, firefox } from "playwright";
const require = createRequire(import.meta.url);
const root = new URL("../node_modules/@relate/relate-wasm/", import.meta.url);
const glue = await readFile(new URL("relate.js", root), "utf8");
const snippet = glue.match(/from '\.\/(snippets\/[^']+)'/)[1];
const engine = (await build({ entryPoints: [new URL("../src/adapter/public/engine.ts", import.meta.url).pathname], bundle: true, format: "esm", write: false, platform: "browser" })).outputFiles[0].text;
const fixture = JSON.parse(await readFile(new URL("../src/adapter/public/frozen/browser-inputs.v1.json", import.meta.url), "utf8"));
const assets = new Map([
  ["/", ["text/html", "<!doctype html><title>Oculet parity</title>"]],
  ["/relate.js", ["text/javascript", glue]],
  ["/relate_bg.wasm", ["application/wasm", await readFile(new URL("relate_bg.wasm", root))]],
  [`/${snippet}`, ["text/javascript", await readFile(new URL(snippet, root))]],
  ["/workflow.mjs", ["text/javascript", await readFile(new URL("../src/adapter/public/frozen/workflow.mjs", import.meta.url), "utf8")]],
  ["/engine.mjs", ["text/javascript", engine]],
]);
const expectedCats = (c) => fixture.evidence_categories.filter((k) => (k !== "hypothetical_change" || c.native.branch_count > 0) && (k !== "synthetic_provider_effect" || c.native.external !== "none")).sort();
import { isDeepStrictEqual } from "node:util";
const same = (a, b) => isDeepStrictEqual(a, b);
const result = { date: new Date().toISOString(), relate_wasm: JSON.parse(await readFile(new URL("package.json", root), "utf8")).version, playwright: require("playwright/package.json").version,
  scope: "11 declared portable variants; frozen runCase and the production stepwise engine vs recorded native outputs", browsers: [] };
for (const [name, type] of [["Chromium", chromium], ["WebKit", webkit], ["Firefox", firefox]]) {
  let browser;
  try {
    browser = await type.launch({ headless: true });
    const page = await browser.newPage();
    await page.route("**/*", (route) => { const u = new URL(route.request().url()); const a = u.origin === "http://oculet.invalid" && assets.get(u.pathname); return a ? route.fulfill({ contentType: a[0], body: a[1] }) : route.abort(); });
    await page.goto("http://oculet.invalid/");
    const t0 = Date.now();
    const obs = await page.evaluate(async (input) => {
      const t = performance.now();
      const { default: init, RelateDb } = await import("/relate.js");
      await init();
      const initMs = performance.now() - t;
      const { runCase } = await import("/workflow.mjs");
      const { PortableScenario, runStepwise } = await import("/engine.mjs");
      const budget = input.cases.find((c) => c.id === "budget-competing-and-stale");
      const scenario = new PortableScenario(RelateDb, budget, input);
      const budgetChecks = {};
      try {
        scenario.seed();
        scenario.trigger();
        scenario.compare();
        budgetChecks.interveningMakesStale = scenario.intervene() === "stale" && scenario.get().balance === 30;
        for (const quantity of [0, -1, 1.5, 31]) {
          const id = "refused-" + quantity;
          scenario.simulate(id, { type: "reserve", quantity });
          budgetChecks[id] = scenario.proposeAndApprove(id) === "blocked" && scenario.get().balance === 30;
        }
        scenario.compareAgain();
        const first = scenario.proposeAndApprove("selected");
        const revision = scenario.get().version;
        const replay = scenario.proposeAndApprove("selected");
        budgetChecks.completedReplay = first === "completed" && replay === "completed" &&
          scenario.get().balance === 5 && scenario.get().version === revision && scenario.violation() === true;
      } finally { scenario.free(); }
      return { initMs, budgetChecks, cases: input.cases.map((c) => { const s = performance.now(); const frozen = runCase(RelateDb, c, input); const m = performance.now(); const stepwise = runStepwise(RelateDb, c, input); return { id: c.id, frozen, stepwise, frozen_ms: m - s, stepwise_ms: performance.now() - m }; }) };
    }, fixture);
    const cases = obs.cases.map((o, i) => {
      const c = fixture.cases[i];
      const frozenMatch = same(o.frozen.output, c.native) && same(o.frozen.evidence_categories, expectedCats(c));
      const stepMatch = same(o.stepwise.output, c.native) && same(o.stepwise.evidence_categories, expectedCats(c));
      return { id: o.id, scenario: c.scenario, frozen_match: frozenMatch, stepwise_match: stepMatch, stepwise_equals_frozen: same(o.stepwise, o.frozen),
        frozen_ms: +o.frozen_ms.toFixed(2), stepwise_ms: +o.stepwise_ms.toFixed(2), ...(stepMatch ? {} : { expected: c.native, got: o.stepwise.output }) };
    });
    result.browsers.push({ name, version: browser.version(), wasm_init_ms: +obs.initMs.toFixed(1), wall_ms: Date.now() - t0,
      status: cases.every((c) => c.frozen_match && c.stepwise_match && c.stepwise_equals_frozen) &&
        Object.values(obs.budgetChecks).every(Boolean) ? "PASS" : "FAIL", cases, budget_checks: obs.budgetChecks });
  } catch (e) { result.browsers.push({ name, status: browser ? "FAIL" : "BLOCKED", error: String(e.message).split("\n")[0].slice(0, 200) }); }
  finally { await browser?.close(); }
}
await mkdir(new URL("./results/", import.meta.url), { recursive: true });
await writeFile(new URL("./results/parity.json", import.meta.url), JSON.stringify(result, null, 2) + "\n");
for (const b of result.browsers) console.log(b.name, b.version ?? "", b.status, b.wasm_init_ms ? `init ${b.wasm_init_ms} ms` : b.error, b.cases ? `${b.cases.filter((c) => c.stepwise_match).length}/${b.cases.length} stepwise · ${b.cases.filter((c) => c.frozen_match).length}/${b.cases.length} frozen` : "");
if (result.browsers.some((b) => b.status !== "PASS")) process.exitCode = 1;
