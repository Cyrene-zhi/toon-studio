import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
mkdirSync("results", { recursive: true });
export const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--enable-gpu", "--use-angle=d3d11"],
});
export const page = await browser.newPage({
  viewport: { width: 1330, height: 840 },
});
export const errors = [];
page.on("pageerror", (e) => {
  errors.push(e.message);
  console.error(String(e));
});
page.on("console", (m) => {
  if (m.type() === "error") {
    errors.push(m.text());
    console.error(m.text().slice(0, 800));
  }
});
await page.goto(process.env.TOON_URL || "http://127.0.0.1:4180");
await page.waitForTimeout(1100);
console.log(
  await page.locator(".gpu").getAttribute("title"),
  await page.locator(".alert").allTextContents(),
);
export async function shot(id) {
  await page.waitForTimeout(400);
  await page.screenshot({ path: "results/" + id + ".png" });
}
if (process.argv[1].endsWith("browser.mjs")) {
  await shot("desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("phone");
  await browser.close();
}
