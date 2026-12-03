import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, firefox, webkit } from "playwright";

const origin = process.env.PUB ?? "http://127.0.0.1:18951";
const out = process.env.OUT;
if (out) await mkdir(out, { recursive: true });
for (const [engine, type] of Object.entries({ chromium, firefox, webkit })) {
  const browser = await type.launch({ headless: true });
  try {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const lead = p.locator(".jr-txt .jr-lead");
    async function open(stage, fixture) {
      await p.goto(`${origin}/#/demo/budget/${stage}${fixture ? "?case=" + fixture : ""}`);
      await p.locator(".oc-host .label").filter({ hasText: `${stage} of 10` }).waitFor();
      await lead.waitFor();
    }
    async function expectLead(text) {
      await lead.filter({ hasText: text }).waitFor();
      assert.match(await lead.innerText(), text);
    }
    async function apply(amount) {
      if (amount !== undefined) {
        const editor = p.locator(".jr-edit");
        if (await editor.getAttribute("open") === null) await editor.locator("summary").click();
        await p.getByRole("spinbutton", { name: "Reduced amount" }).fill(String(amount));
      }
      const choice = p.getByRole("radio", { name: "Reserve the reduced amount", exact: false });
      await choice.waitFor();
      assert.equal(await p.getByRole("button", { name: "Apply it", exact: true }).isDisabled(), true);
      await choice.click();
      await p.getByRole("button", { name: "Apply it", exact: true }).click();
      await p.waitForURL(/\/budget\/9/);
      await lead.waitFor();
    }
    await open(7);
    assert.match(await p.locator(".jr-txt .note--stale").innerText(), /Another 10 credits.*stale/s);
    if (engine === "chromium" && out) await p.screenshot({ path: out + "/budget-stale-comparison.png" });
    await p.getByRole("button", { name: "Review a decision", exact: true }).click();
    await apply();
    await expectLead(/applied and read back/);
    await p.getByRole("button", { name: "See the result", exact: true }).click();
    await p.waitForURL(/\/budget\/10/);
    await expectLead(/25 credits approved.*95 of 100.*5 credits available.*60-credit request remains blocked/);
    if (engine === "chromium" && out) await p.screenshot({ path: out + "/budget-final.png" });

    await open(8);
    await apply(30);
    await p.getByRole("button", { name: "See the result", exact: true }).click();
    await p.waitForURL(/\/budget\/10/);
    await expectLead(/30 credits approved.*100 of 100.*0 credits available/);
    await open(8);
    await apply(31);
    await expectLead(/refused.*unapplied/);
    await p.getByRole("button", { name: "See the result", exact: true }).click();
    await p.waitForURL(/\/budget\/10/);
    await expectLead(/refused.*70 of 100.*30 credits available/);
    await open(10, "budget-fits");
    await expectLead(/100 of 125.*25 credits available/);
    await open(10, "budget-parameter-change");
    await expectLead(/35 credits approved.*85 of 90.*5 credits available/);
    console.log(`${engine}: stale comparison, explicit choice, default reduced, exact capacity, oversized refusal, fitting and changed budgets PASS`);
  } finally {
    await browser.close();
  }
}
