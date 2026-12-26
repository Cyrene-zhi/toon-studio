import { page, browser, errors, shot } from "./browser.mjs";
import { dirname, basename } from "node:path";
import { unzipSync } from "fflate";
import { PNG } from "pngjs";
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
const source = process.env.MMD_MODEL;
const canvas = page.locator("canvas");
const wait = () => page.waitForTimeout(450);
async function check() {
  await wait();
  const pic = PNG.sync.read(await canvas.screenshot());
  const tones = new Set();
  for (let i = 0; i < pic.data.length; i += 128)
    tones.add(pic.data.readUInt32BE(i));
  assert(tones.size > 80);
  return pic.data;
}
try {
  // 构建有一根骨骼、一个三角形的 PMD 1.0 样本。
  const pmd = Buffer.alloc(2048);
  pmd.write("Pmd");
  pmd.writeFloatLE(1, 3);
  pmd.write("sample", 7);
  let off = 283;
  const u32 = (v) => {
    pmd.writeUInt32LE(v, off);
    off += 4;
  };
  const f32 = (v) => {
    pmd.writeFloatLE(v, off);
    off += 4;
  };
  u32(3);
  for (const v of [
    [-1, -1, 0],
    [0, 1, 0],
    [1, -1, 0],
  ]) {
    [...v, 0, 0, -1, 0, 0].forEach(f32);
    off += 4;
    pmd[off++] = 100;
    off++;
  }
  u32(3);
  for (const i of [0, 1, 2]) {
    pmd.writeUInt16LE(i, off);
    off += 2;
  }
  u32(1);
  [0.03, 0.64, 0.16, 1, 1, 0, 0, 0, 0, 0, 0].forEach(f32);
  pmd[off] = 255;
  off += 2;
  u32(3);
  off += 20;
  pmd.writeUInt16LE(1, off);
  off += 2;
  pmd.write("root", off);
  pmd.writeInt16LE(-1, off + 20);
  await page
    .locator("#model")
    .setInputFiles({
      name: "sample.pmd",
      buffer: pmd,
      mimeType: "application/octet-stream",
    });
  await page
    .getByText("sample.pmd", { exact: true })
    .waitFor({ timeout: 4000 });
  await wait();
  const triangle = PNG.sync.read(await canvas.screenshot());
  assert(
    triangle.data.some((v, i) => i % 4 === 0 && triangle.data[i + 1] > v + 40),
  );
  console.log("PMD PASS");
  if (source) {
    await page.locator("input[webkitdirectory]").setInputFiles(dirname(source));
    const choice = page.getByRole("dialog");
    if (await choice.count())
      await choice
        .locator("button")
        .filter({ hasText: basename(source) })
        .click();
    await page.waitForTimeout(1600);
    console.log(
      await page.locator(".meta").innerText(),
      await page.locator(".alert").allTextContents(),
    );
    await shot("mmd");
    assert(
      (await page.locator(".meta").innerText()).includes(basename(source)),
    );
    const original = await check();
    await page.getByRole("button", { name: "高级", exact: true }).click();
    const select = page.getByLabel("MMD 表情");
    const options = await select.locator("option").allTextContents();
    console.log(options.slice(0, 16));
    if (options.length > 1) {
      await select.selectOption("0");
      await wait();
      const variant = await check();
      console.log(
        "expression pixel diff",
        original.filter((v, i) => v !== variant[i]).length,
      );
      assert(!original.equals(variant));
      await select.selectOption("-1");
    }
    const download = page.waitForEvent("download", { timeout: 25000 });
    await page.locator(".primary").click();
    const dl = await download;
    await dl.saveAs("results/mmd.zip");
    const files = unzipSync(readFileSync("results/mmd.zip"));
    const manifest = JSON.parse(Buffer.from(files["render_manifest.json"]));
    assert.equal(Object.keys(manifest.views).length, 6);
    assert.equal(manifest.input, basename(source));
    console.log(
      manifest.warnings,
      manifest.materialCounts,
      Object.keys(manifest.files).length,
    );
    for (const name of ["front", "closeup_face", "contact_sheet"])
      writeFileSync("results/mmd-" + name + ".png", files[name + ".png"]);
    await page.setViewportSize({ width: 390, height: 844 });
    await wait();
    await shot("mmd-mobile");
    const front = await check();
    await page.getByText("侧面", { exact: true }).click();
    const side = await check();
    assert(front.filter((v, i) => v !== side[i]).length > 1200);
    await page.locator("#model").setInputFiles(source);
    await wait();
    console.log("missing", await page.locator(".alert").allTextContents());
    assert.match(await page.locator(".alert").innerText(), /缺少贴图/);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
