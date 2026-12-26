import { page, browser, errors } from "./browser.mjs";
import { fixture } from "./fixtures.mjs";
import { PNG } from "pngjs";
import assert from "node:assert/strict";
const file = (name, bytes) => ({
  name,
  buffer: Buffer.from(bytes),
  mimeType: name.endsWith("png") ? "image/png" : "application/octet-stream",
});
async function load(files) {
  await page.locator("#model").setInputFiles(files);
  await page.waitForTimeout(900);
  const notes = await page.locator(".alert").allTextContents();
  const title = await page.locator(".meta").innerText();
  console.log(title, notes);
  assert(!notes.length && !title.includes("示例"));
}
try {
  const glb = fixture("texture"),
    n = 20 + glb.readUInt32LE(12),
    json = JSON.parse(glb.subarray(20, n));
  json.buffers[0].uri = "model.bin";
  await load([
    file("sample.gltf", JSON.stringify(json)),
    file("model.bin", glb.subarray(n + 8)),
  ]);
  const png = new PNG({ width: 4, height: 4 });
  png.data.fill(255);
  await load([
    file(
      "sample.obj",
      "mtllib mat.mtl\no Part\nv 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl sky\nf 1 2 3\n",
    ),
    file("mat.mtl", "newmtl sky\nKd 0.3 0.6 1\nmap_Kd blue.png\n"),
    file("blue.png", PNG.sync.write(png)),
  ]);
  if (process.env.TOON_FBX) await load(process.env.TOON_FBX);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
