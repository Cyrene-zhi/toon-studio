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

// 等距排列同色球体，覆盖 face / skin / mixed / standard 与非硬编码排除名。
function spheres() {
  const glb = fixture("vcol");
  const end = 20 + glb.readUInt32LE(12);
  const doc = JSON.parse(glb.subarray(20, end));
  const geometry = doc.meshes[0].primitives[0];
  delete geometry.attributes.COLOR_0;
  const names = [
    "Face",
    "BodySkin",
    "胸口",
    "Face_Eyelids",
    "Hair",
    "ClockFace",
  ];
  doc.materials = names.map((name) => ({
    name,
    pbrMetallicRoughness: {
      baseColorFactor: [0.84, 0.55, 0.43, 1],
      metallicFactor: 0,
    },
  }));
  doc.meshes = names.map((_, material) => ({
    primitives: [{ ...geometry, material }],
  }));
  doc.nodes = names.map((_, mesh) => ({ mesh, translation: [mesh * 2, 0, 0] }));
  doc.scenes[0].nodes = names.map((_, i) => i);
  doc.buffers[0].uri = "data.bin";
  return [
    file("swatches.gltf", Buffer.from(JSON.stringify(doc))),
    file("data.bin", glb.subarray(end + 8)),
  ];
}

// 单网格合并图集场景：使用纯色贴图检查 merged=true 走颜色门控，肤色生效且品红布料不受误伤。
function mergedAtlas(rgba) {
  const glb = fixture("texture");
  const end = 20 + glb.readUInt32LE(12);
  const doc = JSON.parse(glb.subarray(20, end));
  const tex = new PNG({ width: 2, height: 2 });
  for (let i = 0; i < 4; i++) tex.data.set(rgba, i * 4);
  doc.images = [{ uri: "atlas.png" }];
  doc.materials[0].name = "AvatarMesh";
  doc.buffers[0].uri = "merged.bin";
  return [
    file("merged.gltf", Buffer.from(JSON.stringify(doc))),
    file("merged.bin", glb.subarray(end + 8)),
    { name: "atlas.png", buffer: PNG.sync.write(tex), mimeType: "image/png" },
  ];
}

async function capture() {
  const event = page.waitForEvent("download");
  await page.locator(".primary").click();
  const data = unzipSync(readFileSync(await (await event).path()));
  return {
    manifest: JSON.parse(Buffer.from(data["render_manifest.json"])),
    pixels: PNG.sync.read(Buffer.from(data["front.png"])).data,
  };
}

try {
  await page.getByRole("button", { name: "高级", exact: true }).click();
  const input = page.locator("#model");
  await input.setInputFiles(spheres());
  await page.getByText("swatches.gltf", { exact: true }).waitFor();
  await page.getByText("512", { exact: true }).click();
  const slider = page.getByRole("slider", { name: /皮肤柔光/ });
  const on = await capture();
  assert.deepEqual(
    on.manifest.materials.map((m) => m.surface),
    ["face", "skin", "mixed", "standard", "standard", "standard"],
  );
  await slider.press("Home");
  const off = await capture();
  assert.equal(off.manifest.params.skinSoftness, 0);
  const changes = Array(6).fill(0);
  const view = on.manifest.views.front;
  const spacing = (512 * view.projection[0]) / view.position[2];
  for (let i = 0; i < on.pixels.length; i += 4) {
    const x = (i / 4) % 512;
    if (Math.abs(on.pixels[i + 1] - off.pixels[i + 1]) > 3) {
      const j = Math.round((x - 256) / spacing + 2.5);
      if (j >= 0 && j < 6) changes[j]++;
    }
  }
  assert(
    changes.slice(0, 3).every((n) => n > 100),
    JSON.stringify(changes),
  );
  assert.deepEqual(changes.slice(3), [0, 0, 0]);
  await input.setInputFiles(
    file("render_manifest.json", Buffer.from(JSON.stringify(on.manifest))),
  );
  await page.waitForFunction(
    () => document.querySelector(".primary").disabled === false,
  );
  const restored = await capture();
  assert.equal(restored.manifest.params.skinSoftness, 1);
  assert(on.pixels.equals(restored.pixels));

  // 验证单网格合并图集下，品红布料不触发柔光，而典型肤色正常触发柔光。
  await input.setInputFiles(mergedAtlas([240, 185, 195, 255]));
  await page.getByText("merged.gltf", { exact: true }).waitFor();
  const pinkOn = await capture();
  assert.equal(pinkOn.manifest.materials[0].surface, "mixed");
  await slider.press("Home");
  const pinkOff = await capture();
  let pinkDiff = 0;
  for (let i = 0; i < pinkOn.pixels.length; i += 4)
    if (Math.abs(pinkOn.pixels[i + 1] - pinkOff.pixels[i + 1]) > 3) pinkDiff++;
  assert.equal(pinkDiff, 0, `pink cloth unexpectedly softened: ${pinkDiff}`);

  await input.setInputFiles(mergedAtlas([242, 200, 180, 255]));
  await page.getByText("merged.gltf", { exact: true }).waitFor();
  await slider.press("End");
  const skinMergedOn = await capture();
  assert.equal(skinMergedOn.manifest.materials[0].surface, "mixed");
  await slider.press("Home");
  const skinMergedOff = await capture();
  let skinMergedDiff = 0;
  for (let i = 0; i < skinMergedOn.pixels.length; i += 4)
    if (Math.abs(skinMergedOn.pixels[i + 1] - skinMergedOff.pixels[i + 1]) > 3)
      skinMergedDiff++;
  assert(
    skinMergedDiff > 100,
    `merged skin atlas should soften: ${skinMergedDiff}`,
  );

  assert.deepEqual(errors, []);
  console.log("SKIN PASS", changes);
} finally {
  await browser.close();
}
