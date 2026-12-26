import { page, browser, errors, shot } from "./browser.mjs";
import { fixture } from "./fixtures.mjs";
import { unzipSync } from "fflate";
import { readFileSync, writeFileSync } from "node:fs";
import { PNG } from "pngjs";
import assert from "node:assert/strict";
const click = (text) =>
  page.getByRole("button", { name: text, exact: true }).click();
async function upload(name, buffer) {
  await page
    .locator("#model")
    .setInputFiles({ name, buffer, mimeType: "application/octet-stream" });
  await page.waitForFunction(
    () => !document.querySelector(".primary").disabled,
  );
  await page.waitForTimeout(250);
  const err = await page.locator(".alert").allTextContents();
  if (err.length) console.log(name, err);
}
async function capture(res, tier) {
  await click(String(res));
  const wait = page.waitForEvent("download", { timeout: 90000 });
  await click("导出六视图");
  const dl = await wait;
  const label = "results/" + tier + res;
  await dl.saveAs(label + ".zip");
  const data = unzipSync(readFileSync(label + ".zip"));
  assert.equal(Object.keys(data).length, 8);
  const m = JSON.parse(Buffer.from(data["render_manifest.json"]));
  assert.equal(m.params.resolution, res);
  for (const [k, v] of Object.entries(m.views)) {
    assert(v.variance > 0);
    assert.deepEqual(v.corners, [0, 0, 0, 0]);
    const png = PNG.sync.read(Buffer.from(data[k + ".png"]));
    assert.equal(png.width, res);
    assert.equal(png.height, res);
    for (const i of [0, res - 1, res * (res - 1), res * res - 1])
      assert.equal(png.data[i * 4 + 3], 0);
  }
  writeFileSync(label + ".json", data["render_manifest.json"]);
  console.log(label, m.tier, Object.keys(m.views).length, m.warnings);
  return { m, data };
}
try {
  await shot("desktop");
  await click("高级");
  await click("透明");
  const a = await capture(1024, "lite");
  await capture(2048, "lite");
  await page.locator("select").selectOption("high");
  const b = await capture(1024, "high");
  assert.deepEqual(a.m.views.front.position, b.m.views.front.position);
  const x = PNG.sync.read(Buffer.from(a.data["front.png"])).data,
    y = PNG.sync.read(Buffer.from(b.data["front.png"])).data;
  let delta = 0;
  for (let i = 0; i < x.length; i++) delta += Math.abs(x[i] - y[i]);
  const mae = delta / x.length;
  console.log("RGBA MAE", mae);
  assert(mae < 8, `unexpected lite vs high RGBA MAE: ${mae}`);
  await click("暖调手办");
  await upload(
    "render_manifest.json",
    Buffer.from(a.data["render_manifest.json"]),
  );
  const wait = page.waitForEvent("download");
  await click("保存配方");
  const recipe = await wait;
  assert.deepEqual(
    JSON.parse(readFileSync(await recipe.path())).params,
    a.m.params,
  );
  console.log("REPLAY PASS");
  const counts = [];
  for (let i = 0; i < 12; i++) {
    const kind = ["texture", "vcol", "dirty", "alpha", "skin", "mask"][i % 6];
    await upload(kind + ".glb", fixture(kind));
    assert((await page.locator(".meta").innerText()).includes(kind));
    const modes = JSON.parse(
      await page.locator("canvas").getAttribute("data-modes"),
    );
    assert.equal(
      modes[0],
      ["alpha", "mask"].includes(kind) ? "mask" : "opaque",
    );
    counts.push(await page.locator("canvas").getAttribute("data-resources"));
    if (i < 6) await shot(kind);
  }
  console.log("RESOURCE COUNTS", counts);
  assert.deepEqual(counts.slice(0, 6), counts.slice(6));
  await click("反向壳");
  await shot("hull");
  await click("屏幕空间");
  if (process.env.TOON_MODEL) {
    await page.locator("#model").setInputFiles(process.env.TOON_MODEL);
    await page.waitForTimeout(2200);
    await shot("local");
    console.log(await page.locator(".meta").innerText());
  }
  await upload(
    "lost.gltf",
    Buffer.from(
      JSON.stringify({
        asset: { version: "2.0" },
        buffers: [{ uri: "lost.bin" }],
        images: [{ uri: "eyes.png" }],
      }),
    ),
  );
  assert.match(await page.locator(".alert").innerText(), /lost.bin.*eyes.png/);
  assert.deepEqual(errors, []);
  console.log("PASS");
} finally {
  await browser.close();
}
