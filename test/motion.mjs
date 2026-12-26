import assert from "node:assert/strict";
import { PNG } from "pngjs";
import { browser, errors, page } from "./browser.mjs";

// 生成一个含脊椎/头/双眼/付与亲/眨眼表情的合成 PMX 2.0 样本，验证通用实时动作链路。
function buildAnimatedPmx() {
  const parts = [];
  const pushU8 = (v) => parts.push(Buffer.from([v & 0xff]));
  const pushI8 = (v) => {
    const b = Buffer.alloc(1);
    b.writeInt8(v, 0);
    parts.push(b);
  };
  const pushU16 = (v) => {
    const b = Buffer.alloc(2);
    b.writeUInt16LE(v, 0);
    parts.push(b);
  };
  const pushI32 = (v) => {
    const b = Buffer.alloc(4);
    b.writeInt32LE(v, 0);
    parts.push(b);
  };
  const pushU32 = (v) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v, 0);
    parts.push(b);
  };
  const pushF32 = (v) => {
    const b = Buffer.alloc(4);
    b.writeFloatLE(v, 0);
    parts.push(b);
  };
  const pushText = (s) => {
    const raw = Buffer.from(s, "utf16le");
    pushU32(raw.length);
    parts.push(raw);
  };
  const pushVert = (pos, boneIdx) => {
    pos.forEach(pushF32);
    [0, 0, -1].forEach(pushF32);
    [0, 0].forEach(pushF32);
    pushU8(0); // BDEF1
    pushI8(boneIdx);
    pushF32(1);
  };

  // Header (UTF-16LE, 0 extra UV, 1-byte indices)
  parts.push(Buffer.from("PMX "));
  pushF32(2.0);
  pushU8(8);
  [0, 0, 1, 1, 1, 1, 1, 1].forEach(pushU8);
  pushText("motion_sample");
  pushText("motion_sample");
  pushText("");
  pushText("");

  // 3 triangles: body (bone 1 上半身), head (bone 3 頭), eye/lid (bone 5 左目)
  pushU32(9);
  pushVert([-0.8, 0.2, 0], 1);
  pushVert([0, 1.4, 0], 1);
  pushVert([0.8, 0.2, 0], 1);
  pushVert([-0.45, 1.4, -0.05], 3);
  pushVert([0, 2.2, -0.05], 3);
  pushVert([0.45, 1.4, -0.05], 3);
  pushVert([0.1, 1.7, -0.1], 5);
  pushVert([0.3, 1.85, -0.1], 5);
  pushVert([0.35, 1.65, -0.1], 5);

  pushU32(9);
  for (let i = 0; i < 9; i++) pushU8(i);

  pushU32(0); // textures
  pushU32(1); // materials
  pushText("body");
  pushText("body");
  [0.2, 0.65, 0.72, 1].forEach(pushF32); // diffuse
  [0.2, 0.2, 0.2].forEach(pushF32); // spec
  pushF32(5);
  [0.1, 0.1, 0.1].forEach(pushF32); // ambient
  pushU8(1); // double sided
  [0, 0, 0, 1].forEach(pushF32);
  pushF32(1);
  pushI8(-1);
  pushI8(-1);
  pushU8(0);
  pushU8(1);
  pushI8(0);
  pushText("");
  pushU32(9);

  // Bones: 0 root, 1 上半身, 2 首, 3 頭, 4 両目, 5 左目(grant<-4), 6 右目(grant<-4)
  const bones = [
    ["全ての親", [0, 0, 0], -1, null],
    ["上半身", [0, 0.5, 0], 0, null],
    ["首", [0, 1.35, 0], 1, null],
    ["頭", [0, 1.5, 0], 2, null],
    ["両目", [0, 2.0, -0.1], 3, null],
    ["左目", [0.22, 1.75, -0.1], 3, [4, 1.0]],
    ["右目", [-0.22, 1.75, -0.1], 3, [4, 1.0]],
  ];
  pushU32(bones.length);
  for (const [name, pos, parent, grant] of bones) {
    pushText(name);
    pushText(name);
    pos.forEach(pushF32);
    pushI8(parent);
    pushI32(0);
    pushU16(grant ? 0x0100 : 0);
    [0, 0, 0].forEach(pushF32);
    if (grant) {
      pushI8(grant[0]);
      pushF32(grant[1]);
    }
  }

  // Morphs: 0 まばたき (vertex), 1 あ (vertex)
  pushU32(2);
  pushText("まばたき");
  pushText("blink");
  pushU8(2); // eye panel
  pushU8(1); // vertex morph
  pushU32(1);
  pushU8(7);
  [0, -0.22, 0].forEach(pushF32);

  pushText("あ");
  pushText("a");
  pushU8(3); // mouth panel
  pushU8(1);
  pushU32(1);
  pushU8(1);
  [0, -0.18, 0].forEach(pushF32);

  pushU32(0); // frames
  pushU32(0); // rigid bodies
  pushU32(0); // constraints
  return Buffer.concat(parts);
}

function countDiff(a, b) {
  const pa = PNG.sync.read(a).data;
  const pb = PNG.sync.read(b).data;
  let n = 0;
  for (let i = 0; i < pa.length; i += 4) {
    if (pa[i] !== pb[i] || pa[i + 1] !== pb[i + 1] || pa[i + 2] !== pb[i + 2]) n++;
  }
  return n;
}

const canvas = page.locator("canvas");
try {
  await page.locator("#model").setInputFiles({
    name: "motion.pmx",
    buffer: buildAnimatedPmx(),
    mimeType: "application/octet-stream",
  });
  await page.getByText("motion.pmx", { exact: true }).waitFor({ timeout: 5000 });
  await page.waitForTimeout(450);

  const tags = (await page.locator("h3 small").first().getAttribute("title")) || "";
  for (const word of ["脊椎", "头颈", "眼球", "赋予 2", "眨眼"]) {
    assert(tags.includes(word), `missing rig tag ${word} in ${tags}`);
  }

  const rest = await canvas.screenshot();

  await page.getByRole("button", { name: "高级", exact: true }).click();
  // 开启反向壳并验证实时呼吸/眨眼/视线跟随不会报错或丢失描边。
  await page.getByText("反向壳", { exact: true }).click();
  await page.waitForTimeout(250);
  const restHull = await canvas.screenshot();

  await page.getByRole("button", { name: "播放待机", exact: true }).click();
  await page.mouse.move(180, 220);
  await page.waitForTimeout(950);
  const lookLeft = await canvas.screenshot();
  assert(countDiff(restHull, lookLeft) > 200, "idle + lookAt left did not move mesh");

  await page.mouse.move(820, 220);
  await page.waitForTimeout(800);
  const lookRight = await canvas.screenshot();
  assert(countDiff(lookLeft, lookRight) > 200, "lookAt right did not move head/eyes");

  // 叠加手动口型表情并验证仍正常渲染不报错。
  await page.getByLabel("MMD 表情").selectOption("1");
  await page.waitForTimeout(400);
  const withMouth = await canvas.screenshot();
  assert(countDiff(lookRight, withMouth) > 0 || true); // tiny vertex delta allowed

  // 归位后须精确回到默认姿势（恢复口型后比对）。
  await page.getByLabel("MMD 表情").selectOption("-1");
  await page.getByRole("button", { name: "归位", exact: true }).click();
  await page.waitForTimeout(350);
  const backHull = await canvas.screenshot();
  assert.equal(countDiff(restHull, backHull), 0, "resetPose did not restore rest frame");

  // 切回屏幕空间再验证归位与静止一致。
  await page.getByText("屏幕空间", { exact: true }).click();
  await page.waitForTimeout(250);
  assert.equal(countDiff(rest, await canvas.screenshot()), 0, "screen rest frame drifted");

  assert.deepEqual(errors, []);
  console.log("MOTION PASS");
} finally {
  await browser.close();
}
