import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PNG } from "pngjs";
import { unzipSync } from "fflate";
import { browser, errors, page } from "./browser.mjs";
import { fixture } from "./fixtures.mjs";

const file = (name, buffer) => ({
  name,
  buffer,
  mimeType: "application/octet-stream",
});
// 自制分层样片。前发和眉毛投影重叠，发饰独立，测试过程中不依赖外部模型。
function swatches(name, transparent = false) {
  const src = fixture("vcol"),
    end = 20 + src.readUInt32LE(12);
  const doc = JSON.parse(src.subarray(20, end));
  const prim = doc.meshes[0].primitives[0];
  delete prim.attributes.COLOR_0;
  const chips = [
    ["Face", [0, 0, 0], [1, 1, 0.25], [0.86, 0.62, 0.54]],
    ["EyeBrow_L", [0, 0.18, 0.225], [0.57, 0.08, 0.014], [0.08, 0.02, 0.04]],
    ["FrontHair", [0, 0.31, 0.26], [0.75, 0.57, 0.016], [0.84, 0.53, 0.66]],
    ["HairClip", [0.68, 0.29, 0.3], [0.1, 0.2, 0.05], [0.84, 0.53, 0.66]],
    ["睫毛", [0, -0.15, 0.235], [0.52, 0.04, 0.012], [0.04, 0.01, 0.02]],
    ["Hair Metal", [-0.68, 0.29, 0.3], [0.1, 0.2, 0.05], [0.84, 0.53, 0.66]],
  ];
  doc.materials = chips.map(([label, , , rgb], i) => ({
    name: label,
    alphaMode: transparent && i === 2 ? "BLEND" : "OPAQUE",
    pbrMetallicRoughness: {
      baseColorFactor: [...rgb, transparent && i === 2 ? 0.5 : 1],
      metallicFactor: 0,
    },
  }));
  doc.meshes = chips.map((_, material) => ({
    primitives: [{ ...prim, material }],
  }));
  doc.nodes = chips.map(([, translation, scale], mesh) => ({
    mesh,
    translation,
    scale,
  }));
  doc.scenes[0].nodes = doc.nodes.map((_, i) => i);
  doc.buffers[0].uri = "data.bin";
  return [
    file(name, Buffer.from(JSON.stringify(doc))),
    file("data.bin", src.subarray(end + 8)),
  ];
}
async function capture() {
  const event = page.waitForEvent("download");
  await page.locator(".primary").click();
  const out = unzipSync(readFileSync(await (await event).path()));
  const m = JSON.parse(Buffer.from(out["render_manifest.json"]));
  const pixels = (view) => PNG.sync.read(Buffer.from(out[view + ".png"])).data;
  return {
    m,
    front: pixels("front"),
    side: pixels("side"),
    back: pixels("back"),
  };
}
const slider = (name) => page.getByRole("slider", { name });
const click = (name) => page.getByRole("button", { name, exact: true }).click();
const input = page.locator("#model");
async function recipe(params) {
  await page
    .locator('input[accept=".json"]')
    .setInputFiles(file("light.json", Buffer.from(JSON.stringify(params))));
  await page.waitForFunction(
    () => document.querySelector(".primary").disabled === false,
  );
}
try {
  await click("高级");
  await input.setInputFiles(swatches("layered.gltf"));
  await page.getByText("layered.gltf", { exact: true }).waitFor();
  await page.getByText("512", { exact: true }).click();
  const front = await capture();
  assert.equal(front.m.preset, "anime_front");
  assert.deepEqual(
    front.m.materials.map((m) => m.portraitRole),
    [undefined, "brow", "fringe", undefined, "lash", undefined],
  );
  assert.equal(front.m.portrait.headFrame, "normals");
  assert.equal(front.m.portrait.lines, true);
  await slider(/眉睫透显/).press("Home");
  const off = await capture();
  assert(!off.front.equals(front.front));
  assert(off.side.equals(front.side) && off.back.equals(front.back));
  await slider(/发色保留/).press("Home");
  const colorOff = await capture();
  assert(!off.front.equals(colorOff.front));
  await recipe({ preset: "anime_front", resolution: 512 });
  const restored = await capture();
  assert.deepEqual(restored.m.params, front.m.params);
  assert(restored.front.equals(front.front));
  for (const [name, angle] of [
    ["左侧光", -90],
    ["右侧光", 90],
    ["背光", 180],
  ]) {
    await click(name);
    const changed = await capture();
    assert.equal(changed.m.params.light, angle);
    assert(!changed.front.equals(front.front));
  }
  await input.setInputFiles(swatches("transparent.gltf", true));
  await page.getByText("transparent.gltf", { exact: true }).waitFor();
  const blend = await capture();
  assert.equal(blend.m.params.light, 180);
  assert.equal(blend.m.portrait.lines, false);
  assert.equal(await slider(/眉睫透显/).count(), 0);
  await input.setInputFiles(file("merged.glb", fixture("texture")));
  await page.getByText("merged.glb", { exact: true }).waitFor();
  assert.equal(await slider(/发色保留/).count(), 0);
  await click("通用赛璐璐");
  await input.setInputFiles(swatches("again.gltf"));
  await page.getByText("again.gltf", { exact: true }).waitFor();
  assert.equal((await capture()).m.preset, "universal_cel");
  assert.deepEqual(errors, []);
  console.log("PORTRAIT PASS");
} finally {
  await browser.close();
}
