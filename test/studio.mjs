import { page, browser, errors, shot } from "./browser.mjs";
import { fixture } from "./fixtures.mjs";
import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { PNG } from "pngjs";
import assert from "node:assert/strict";
const click = (name) => page.getByRole("button", { name, exact: true }).click();
const file = (name, buffer) => ({
  name,
  buffer,
  mimeType: "application/octet-stream",
});
const slider = (name) => page.getByRole("slider", { name });
const canvas = page.locator("canvas");
async function upload(files) {
  await page.locator("#model").setInputFiles(files);
  await page.waitForFunction(
    () => !document.querySelector(".primary").disabled,
  );
  await page.waitForTimeout(200);
  assert.deepEqual(await page.locator(".alert").allTextContents(), []);
}
async function render() {
  const wait = page.waitForEvent("download", { timeout: 45000 });
  await click("导出六视图");
  const zip = unzipSync(readFileSync(await (await wait).path()));
  const m = JSON.parse(Buffer.from(zip["render_manifest.json"]));
  const read = (name) => PNG.sync.read(Buffer.from(zip[name + ".png"]));
  assert.equal(Object.keys(m.views).length, 6);
  for (const [name, v] of Object.entries(m.views)) {
    const png = read(name);
    assert.equal(png.width, m.params.resolution);
    assert.equal(png.height, png.width);
    assert(v.variance > 0);
    if (m.params.background === "transparent")
      assert.deepEqual(v.corners, [0, 0, 0, 0]);
  }
  return {
    m,
    data: read("front").data,
    recipe: Buffer.from(zip["render_manifest.json"]),
  };
}
function changes(a, b) {
  assert.equal(a.length, b.length);
  let n = 0;
  for (let i = 0; i < a.length; i += 4)
    if (
      Math.abs(a[i] - b[i]) +
        Math.abs(a[i + 1] - b[i + 1]) +
        Math.abs(a[i + 2] - b[i + 2]) >
      6
    )
      n++;
  return n;
}
async function frame() {
  await page.waitForTimeout(200);
  return PNG.sync.read(await canvas.screenshot()).data;
}
try {
  await click("高级");
  await click("512");
  await click("暖调手办");
  const anime = await render();
  await click("写实");
  const product = await render();
  assert.equal(product.m.preset, "studio_product");
  assert.equal(product.m.effectiveOutline, "off");
  assert.equal(product.m.views.closeup_face.focus, "detail");
  assert(changes(product.data, anime.data) > 5000);
  await slider(/投影强度/).press("Home");
  const unshadowed = await render();
  assert(changes(product.data, unshadowed.data) > 500);
  await slider(/曝光/).press("End");
  const bright = await render();
  assert(changes(unshadowed.data, bright.data) > 5000);
  assert.deepEqual(unshadowed.data.subarray(0, 4), bright.data.subarray(0, 4));
  await click("动漫");
  const back = await render();
  assert.deepEqual(back.m.params, anime.m.params);
  assert.equal(changes(anime.data, back.data), 0);
  await click("写实");
  assert.equal(await slider(/曝光/).inputValue(), "3");
  await click("人像柔光");
  await click("透明");
  const portrait = await render();
  assert.equal(portrait.m.preset, "studio_portrait");
  assert.equal(portrait.m.params.selfShadow, 0.48);
  await click("动漫");
  await upload(file("render_manifest.json", portrait.recipe));
  const replay = await render();
  assert.deepEqual(replay.m.params, portrait.m.params);
  assert.equal(changes(replay.data, portrait.data), 0);
  await click("渐变");
  for (const width of [390, 1330]) {
    await page.setViewportSize({ width, height: 840 });
    await click("正面");
    const a = await frame();
    await shot("studio-" + width);
    await click("侧面");
    assert(changes(a, await frame()) > 500);
    assert(
      await page.evaluate(
        () =>
          document.body.scrollWidth <= innerWidth &&
          document.querySelector("aside").scrollWidth <=
            document.querySelector("aside").clientWidth,
      ),
    );
  }
  // 用相同几何分别加载金属、粗糙金属、非金属和半透明材质。
  async function sphere(metallicFactor, roughnessFactor, alpha = 1) {
    const glb = fixture("vcol"),
      end = 20 + glb.readUInt32LE(12);
    const doc = JSON.parse(glb.subarray(20, end));
    doc.buffers[0].uri =
      "data:application/octet-stream;base64," +
      glb.subarray(end + 8).toString("base64");
    doc.meshes[0].primitives[0].material = 0;
    doc.materials = [
      {
        alphaMode: alpha === 1 ? "OPAQUE" : "BLEND",
        pbrMetallicRoughness: {
          metallicFactor,
          roughnessFactor,
          baseColorFactor: [1, 1, 1, alpha],
        },
      },
    ];
    await upload(file("sphere.gltf", Buffer.from(JSON.stringify(doc))));
    return (await render()).data;
  }
  await click("透明");
  await click("道具棚拍");
  const metal = await sphere(1, 0.12);
  assert(changes(metal, await sphere(1, 0.8)) > 1000);
  assert(changes(metal, await sphere(0, 0.12)) > 1000);
  const translucent = await sphere(0, 0.6, 0.5);
  assert(Math.abs(translucent[(256 * 512 + 256) * 4 + 3] - 128) <= 2);
  const resources = [];
  for (let i = 0; i < 2; i++)
    for (const kind of ["vcol", "mask", "dirty", "skin"]) {
      await upload(file(kind + ".glb", fixture(kind)));
      resources.push(await canvas.getAttribute("data-resources"));
    }
  assert.deepEqual(resources.slice(0, 4), resources.slice(4));
  assert.deepEqual(errors, []);
  console.log(
    "STUDIO PASS",
    product.m.lighting,
    "shadow pixels",
    changes(product.data, unshadowed.data),
  );
} finally {
  await browser.close();
}
