// node test/scene_stage.mjs (requires TOON_URL serving dist/, default http://127.0.0.1:4191)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { unzipSync } from "fflate";
import { PNG } from "pngjs";

const url = process.env.TOON_URL || "http://127.0.0.1:4191";

/** 生成最小合法二进制 GLB（带法线的彩色立方体房间地板 + 背墙） */
function buildStageGlb(color = [0.22, 0.56, 0.78]) {
  const pos = new Float32Array([
    // 地板 y=0
    -4, 0, -4,  4, 0, -4,  4, 0, 4,
    -4, 0, -4,  4, 0,  4, -4, 0, 4,
    // 背墙 z=-3.2
    -4, 0, -3.2,  4, 0, -3.2,  4, 4, -3.2,
    -4, 0, -3.2,  4, 4, -3.2, -4, 4, -3.2,
  ]);
  const nrm = new Float32Array([
    0, 1, 0,  0, 1, 0,  0, 1, 0,
    0, 1, 0,  0, 1, 0,  0, 1, 0,
    0, 0, 1,  0, 0, 1,  0, 0, 1,
    0, 0, 1,  0, 0, 1,  0, 0, 1,
  ]);
  const bin = Buffer.concat([Buffer.from(pos.buffer), Buffer.from(nrm.buffer)]);
  const json = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [...color, 1], metallicFactor: 0, roughnessFactor: 0.9 } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, material: 0 }] }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: pos.byteLength },
      { buffer: 0, byteOffset: pos.byteLength, byteLength: nrm.byteLength },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 12, type: "VEC3", min: [-4, 0, -4], max: [4, 4, 4] },
      { bufferView: 1, componentType: 5126, count: 12, type: "VEC3" },
    ],
  };
  let jBuf = Buffer.from(JSON.stringify(json), "utf8");
  const jPad = (4 - (jBuf.length % 4)) % 4;
  if (jPad) jBuf = Buffer.concat([jBuf, Buffer.alloc(jPad, 0x20)]);
  const bPad = (4 - (bin.length % 4)) % 4;
  const bBuf = bPad ? Buffer.concat([bin, Buffer.alloc(bPad, 0)]) : bin;
  const total = 12 + 8 + jBuf.length + 8 + bBuf.length;
  const hdr = Buffer.alloc(12);
  hdr.writeUInt32LE(0x46546c67, 0);
  hdr.writeUInt32LE(2, 4);
  hdr.writeUInt32LE(total, 8);
  const c0 = Buffer.alloc(8);
  c0.writeUInt32LE(jBuf.length, 0);
  c0.writeUInt32LE(0x4e4f534a, 4);
  const c1 = Buffer.alloc(8);
  c1.writeUInt32LE(bBuf.length, 0);
  c1.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([hdr, c0, jBuf, c1, bBuf]);
}

function diffRatio(aPng, bPng) {
  const a = PNG.sync.read(aPng);
  const b = PNG.sync.read(bPng);
  let diff = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (
      Math.abs(a.data[i] - b.data[i]) +
        Math.abs(a.data[i + 1] - b.data[i + 1]) +
        Math.abs(a.data[i + 2] - b.data[i + 2]) >
      12
    )
      diff++;
  }
  return diff / (a.width * a.height);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "toon-stage-"));
const stageA = path.join(tmp, "stage_blue.glb");
const stageB = path.join(tmp, "stage_red.glb");
fs.writeFileSync(stageA, buildStageGlb([0.18, 0.52, 0.85]));
fs.writeFileSync(stageB, buildStageGlb([0.85, 0.25, 0.22]));

const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--enable-gpu", "--use-angle=d3d11"],
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForSelector("canvas");
  await page.waitForTimeout(800);

  const canvas = page.locator("canvas").first();
  const basePng = await canvas.screenshot();
  const memBefore = JSON.parse((await canvas.getAttribute("data-resources")) || "{}");

  const sceneCard = page.locator(".scene-card");
  await sceneCard.waitFor();
  const sceneInput = page.locator('input[type="file"][accept*=".glb,.gltf,.fbx,.obj"]');
  await sceneInput.setInputFiles(stageA);
  await page.waitForTimeout(700);
  assert.match(await sceneCard.innerText(), /stage_blue\.glb/);
  const withStagePng = await canvas.screenshot();
  const changed = diffRatio(basePng, withStagePng);
  console.log("STAGE_VISIBLE_DIFF", changed.toFixed(4));
  assert.ok(changed > 0.15, `场景导入后画面变化过小: ${changed}`);

  // 隐藏场景后应恢复接近无场景画面
  await sceneCard.getByRole("button", { name: "隐藏场景" }).click();
  await page.waitForTimeout(400);
  const hiddenPng = await canvas.screenshot();
  const hiddenDiff = diffRatio(basePng, hiddenPng);
  console.log("STAGE_HIDDEN_DIFF", hiddenDiff.toFixed(4));
  assert.ok(hiddenDiff < 0.01, `隐藏场景后仍有残留像素: ${hiddenDiff}`);

  // 重新显示并修改变换
  await sceneCard.getByRole("button", { name: "显示场景" }).click();
  await page.waitForTimeout(300);
  await sceneCard.locator('input[type="range"]').nth(4).fill("35");
  await page.waitForTimeout(400);
  const rotPng = await canvas.screenshot();
  assert.ok(diffRatio(withStagePng, rotPng) > 0.01, "旋转场景未影响画面");

  // 导出 ZIP 应包含 environmentScene 且不污染主人物材质列表
  const [dl] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "导出六视图" }).click(),
  ]);
  const dlPath = path.join(tmp, "out.zip");
  await dl.saveAs(dlPath);
  const zip = unzipSync(fs.readFileSync(dlPath));
  const manifest = JSON.parse(new TextDecoder().decode(zip["render_manifest.json"]));
  assert.equal(manifest.environmentScene?.name, "stage_blue.glb");
  assert.equal(manifest.environmentScene?.transform?.yawDeg, 35);
  assert.ok(manifest.environmentScene?.sha256?.length === 64);
  console.log("MANIFEST_SCENE_OK", manifest.environmentScene.transform);

  // 反复切换与清空 6 次检查资源释放
  const memCounts = [];
  for (let i = 0; i < 6; i++) {
    await sceneInput.setInputFiles(i % 2 === 0 ? stageB : stageA);
    await page.waitForTimeout(250);
    await sceneCard.getByRole("button", { name: "清空场景" }).click();
    await page.waitForTimeout(250);
    memCounts.push(JSON.parse((await canvas.getAttribute("data-resources")) || "{}"));
  }
  console.log("MEM_BEFORE", memBefore, "MEM_AFTER_6", memCounts);
  assert.ok(
    memCounts.at(-1).geometries <= memBefore.geometries + 2,
    `场景反复切换疑似几何泄漏: before=${memBefore.geometries} after=${memCounts.at(-1).geometries}`,
  );
  assert.equal(errors.length, 0, `页面报错: ${errors.join(" | ")}`);
  console.log("SCENE_STAGE_PASS");
} finally {
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
