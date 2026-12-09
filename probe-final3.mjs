import { chromium } from "@playwright/test";
const b = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const page = await b.newPage({ viewport: { width: 1440, height: 900 } });
const chunks = new Set();
page.on("response", (r) => { if (/WorldGlobe|world-hubs|countries-1|countries-5/i.test(r.url())) chunks.add(r.url().split("/").pop()?.split("?")[0]); });
await page.goto("http://127.0.0.1:4175/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(4000);
const dlg = page.locator('[role="dialog"]');
if (await dlg.count()) await dlg.getByRole("button", { name: "Закрыть" }).click({ timeout: 4000 }).catch(() => {});
await page.evaluate(async () => {
  const { saveStation } = await import("/src/lib/db.ts");
  await saveStation({ name: "Глобус-тест", url: "https://example.test/g.mp3", kind: "http", genre: "Test" });
});
const card = page.getByRole("button", { name: /Открыть глобус эфира/i }).first();
await card.waitFor({ state: "visible", timeout: 20000 });
console.log("card appeared (livequery, без reload)");
await card.click({ timeout: 15000 });
await page.waitForTimeout(7000);
const hud = await page.evaluate(() => {
  const overlay = document.querySelector('[aria-label="Глобус эфира"]');
  return {
    text: (overlay?.innerText || "").replace(/\n+/g, " | ").slice(0, 300),
    buttons: overlay ? [...overlay.querySelectorAll("button")].map((b) => (b.textContent || "").trim().slice(0, 22)).filter(Boolean).slice(0, 10) : [],
  };
});
console.log("chunks:", [...chunks].join(", "));
console.log("HUD:", JSON.stringify(hud, null, 1));
await page.evaluate(() => document.querySelector("button[aria-label='Закрыть глобус']")?.click());
await page.waitForTimeout(600);
console.log("closed:", await page.evaluate(() => !document.querySelector('[aria-label="Глобус эфира"]')));
await b.close();
