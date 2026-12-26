import { page, browser, errors, shot } from "./browser.mjs";
import { unzipSync } from "fflate";
import { readFileSync, writeFileSync } from "node:fs";
import { PNG } from "pngjs";
import assert from "node:assert/strict";
try {
  await page.locator("#model").setInputFiles(process.env.TOON_MODEL);
  await page.waitForFunction(
    () => !document.querySelector(".primary").disabled,
  );
  await page.waitForTimeout(800);
  await shot("local");
  await page.getByTitle("点击模型锁定特写焦点").click();
  await page.mouse.click(527, 306);
  await page.getByTitle("清除特写焦点").waitFor({ timeout: 3000 });
  if (process.env.CLEAN)
    await page.getByText("无描边", { exact: true }).click();
  const label = process.env.CLEAN ? "clean" : "local";
  const wait = page.waitForEvent("download", { timeout: 25000 });
  await page.locator(".primary").click();
  const dl = await wait;
  await dl.saveAs("results/" + label + ".zip");
  const zip = unzipSync(readFileSync("results/" + label + ".zip"));
  const m = JSON.parse(Buffer.from(zip["render_manifest.json"]));
  assert.equal(m.views.closeup_face.focus, "picked");
  writeFileSync("results/" + label + ".json", zip["render_manifest.json"]);
  writeFileSync("results/" + label + "-face.png", zip["closeup_face.png"]);
  console.log(
    m.input,
    m.materialCounts,
    m.warnings,
    m.views.closeup_face.focus,
  );
  const big = PNG.sync.read(Buffer.from(zip["contact_sheet.png"]));
  const small = new PNG({ width: 768, height: 1152 });
  for (let y = 0; y < 1152; y++)
    for (let x = 0; x < 768; x++) {
      const i =
        4 *
        (Math.floor((y * big.height) / 1152) * big.width +
          Math.floor((x * big.width) / 768));
      small.data.set(big.data.subarray(i, i + 4), 4 * (y * 768 + x));
    }
  writeFileSync("results/" + label + "-sheet.png", PNG.sync.write(small));
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
