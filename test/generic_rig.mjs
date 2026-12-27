// node test/generic_rig.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "toon-rig-adapter-"));
try {
  const outfile = path.join(tmp, "bundle.mjs");
  await build({
    stdin: {
      contents: `
        export * as T from "three";
        export { buildGenericRig } from "./src/core/rigAdapter.ts";
        export { DEFAULT_WIND } from "./src/core/physicsConfig.ts";
      `,
      resolveDir: fileURLToPath(new URL("../", import.meta.url)),
    },
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
  });
  const { T, buildGenericRig, DEFAULT_WIND } = await import(pathToFileURL(outfile).href);

  /** 构建合成带骨骼人形角色（含 6 节后发链 + 6 节裙摆链 + 可选 morph） */
  function makeHumanoid(nameFn) {
    const bones = [];
    const makeBone = (raw, pos, parent) => {
      const b = new T.Bone();
      b.name = raw;
      b.position.set(...pos);
      if (parent) parent.add(b);
      bones.push(b);
      return b;
    };
    const hips = makeBone(nameFn("hips"), [0, 1.0, 0]);
    const spine = makeBone(nameFn("spine"), [0, 0.15, 0], hips);
    const chest = makeBone(nameFn("chest"), [0, 0.2, 0], spine);
    const neck = makeBone(nameFn("neck"), [0, 0.18, 0], chest);
    const head = makeBone(nameFn("head"), [0, 0.12, 0], neck);
    const lArm = makeBone(nameFn("leftUpperArm"), [0.16, 0.14, 0], chest);
    const lElbow = makeBone(nameFn("leftLowerArm"), [0.22, -0.1, 0], lArm);
    const lHand = makeBone(nameFn("leftHand"), [0.22, -0.05, 0], lElbow);
    const rArm = makeBone(nameFn("rightUpperArm"), [-0.16, 0.14, 0], chest);
    const rElbow = makeBone(nameFn("rightLowerArm"), [-0.22, -0.1, 0], rArm);
    const rHand = makeBone(nameFn("rightHand"), [-0.22, -0.05, 0], rElbow);
    const lLeg = makeBone(nameFn("leftUpperLeg"), [0.09, -0.05, 0], hips);
    const lKnee = makeBone(nameFn("leftLowerLeg"), [0, -0.44, 0], lLeg);
    const lFoot = makeBone(nameFn("leftFoot"), [0, -0.44, 0], lKnee);
    const rLeg = makeBone(nameFn("rightUpperLeg"), [-0.09, -0.05, 0], hips);
    const rKnee = makeBone(nameFn("rightLowerLeg"), [0, -0.44, 0], rLeg);
    const rFoot = makeBone(nameFn("rightFoot"), [0, -0.44, 0], rKnee);

    // 6 节后发骨链
    const hair = [];
    let hp = head;
    for (let i = 0; i < 6; i++) {
      hp = makeBone(`Hair_Back_0${i + 1}`, [0, i === 0 ? 0.08 : -0.11, i === 0 ? -0.1 : -0.01], hp);
      hair.push(hp);
    }
    // 6 节裙摆骨链
    const skirt = [];
    let sp = hips;
    for (let i = 0; i < 6; i++) {
      sp = makeBone(`Skirt_F_0${i + 1}`, [0, i === 0 ? -0.05 : -0.1, i === 0 ? 0.12 : 0.02], sp);
      skirt.push(sp);
    }

    // 为每根骨骼构造小三角面蒙皮几何，保证 normalize 与胶囊体采样有真实顶点
    const pos = [];
    const nrm = [];
    const si = [];
    const sw = [];
    const root = new T.Group();
    root.add(hips);
    root.updateMatrixWorld(true);
    const v = new T.Vector3();
    bones.forEach((b, bi) => {
      b.getWorldPosition(v);
      const pts = [
        [v.x, v.y, v.z],
        [v.x + 0.04, v.y - 0.02, v.z],
        [v.x, v.y - 0.04, v.z + 0.03],
      ];
      for (const p of pts) {
        pos.push(...p);
        nrm.push(0, 0, 1);
        si.push(bi, 0, 0, 0);
        sw.push(1, 0, 0, 0);
      }
    });
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    geo.setAttribute("normal", new T.Float32BufferAttribute(nrm, 3));
    geo.setAttribute("skinIndex", new T.Uint16BufferAttribute(si, 4));
    geo.setAttribute("skinWeight", new T.Float32BufferAttribute(sw, 4));
    geo.morphAttributes.position = [new T.Float32BufferAttribute(pos.slice(), 3)];
    const mesh = new T.SkinnedMesh(geo, new T.MeshStandardMaterial({ name: "Body" }));
    mesh.morphTargetDictionary = { Blink: 0 };
    mesh.morphTargetInfluences = [0];
    root.add(mesh);
    root.updateMatrixWorld(true);
    mesh.bind(new T.Skeleton(bones));
    void lHand; void rHand; void lFoot; void rFoot;
    return { root, mesh, bones, hairTip: hair.at(-1), skirtTip: skirt.at(-1), map: { hips, spine, chest, neck, head, leftUpperArm: lArm, rightUpperArm: rArm, leftLowerArm: lElbow, rightLowerArm: rElbow, leftHand: lHand, rightHand: rHand, leftUpperLeg: lLeg, rightUpperLeg: rLeg, leftLowerLeg: lKnee, rightLowerLeg: rKnee, leftFoot: lFoot, rightFoot: rFoot } };
  }

  // Case 1: Mixamo 命名 GLB/FBX 模型
  const mixamoNames = {
    hips: "mixamorig:Hips", spine: "mixamorig:Spine", chest: "mixamorig:Spine1",
    neck: "mixamorig:Neck", head: "mixamorig:Head",
    leftUpperArm: "mixamorig:LeftArm", rightUpperArm: "mixamorig:RightArm",
    leftLowerArm: "mixamorig:LeftForeArm", rightLowerArm: "mixamorig:RightForeArm",
    leftHand: "mixamorig:LeftHand", rightHand: "mixamorig:RightHand",
    leftUpperLeg: "mixamorig:LeftUpLeg", rightUpperLeg: "mixamorig:RightUpLeg",
    leftLowerLeg: "mixamorig:LeftLeg", rightLowerLeg: "mixamorig:RightLeg",
    leftFoot: "mixamorig:LeftFoot", rightFoot: "mixamorig:RightFoot",
  };
  const m1 = makeHumanoid((r) => mixamoNames[r]);
  const origNames1 = m1.bones.map((b) => b.name);
  const adapted1 = buildGenericRig(m1.root);
  assert.ok(adapted1, "Mixamo 骨架应成功适配");
  assert.equal(adapted1.summary.source, "skinned");
  assert.ok(adapted1.summary.mappedHumanoid >= 15, `人形骨映射不足: ${adapted1.summary.mappedHumanoid}`);
  assert.ok(adapted1.summary.dynamicBoneCount >= 12, `动态链识别不足: ${adapted1.summary.dynamicBoneCount}`);
  assert.equal(adapted1.summary.morphCount, 1);
  // 确认未篡改原始 Three.js Bone.name
  assert.deepEqual(m1.bones.map((b) => b.name), origNames1, "不应篡改原始 Bone.name");

  // 吹风 + 超大 dt 稳定性 + 归位清零
  const pivot1 = new T.Group();
  pivot1.add(m1.root);
  const cam = new T.PerspectiveCamera();
  cam.position.set(0, 1.2, 4);
  cam.updateMatrixWorld();
  const restTip = m1.hairTip.getWorldPosition(new T.Vector3());
  adapted1.mmd.setWindConfig({ ...DEFAULT_WIND, preset: "strong", strength: 0.95, azimuthDeg: 90 });
  for (let f = 0; f < 40; f++) {
    pivot1.updateMatrixWorld(true);
    adapted1.mmd.update(f === 20 ? 2.0 : 1 / 60, { idle: true, strength: 1, blink: true, standPose: true, lookAt: false }, cam, pivot1);
  }
  pivot1.updateMatrixWorld(true);
  const blownTip = m1.hairTip.getWorldPosition(new T.Vector3());
  assert.ok(Number.isFinite(blownTip.x + blownTip.y + blownTip.z), "风场与超大 dt 不应产生 NaN");
  const disp = blownTip.distanceTo(restTip);
  console.log("MIXAMO_SUMMARY", adapted1.summary, "HAIR_WIND_DISP", disp.toFixed(4));
  assert.ok(disp > 0.02, `吹风后发梢应产生明显位移: ${disp}`);
  adapted1.mmd.resetPose();
  pivot1.updateMatrixWorld(true);
  assert.ok(m1.hairTip.getWorldPosition(new T.Vector3()).distanceTo(restTip) < 1e-4, "归位后应回到初始位");

  // Case 2: 乱码骨名 VRM 模型（完全依赖 vrm.humanoid 映射）
  let counter = 0;
  const m2 = makeHumanoid(() => `B_${String(++counter).padStart(3, "0")}`);
  const fakeVrm = { humanoid: { getRawBoneNode: (role) => m2.map[role] ?? null } };
  const adapted2 = buildGenericRig(m2.root, fakeVrm);
  assert.ok(adapted2, "乱码骨名 VRM 应通过 humanoid 映射成功适配");
  assert.equal(adapted2.summary.source, "vrm");
  assert.equal(adapted2.summary.mappedHumanoid, 17);
  assert.ok(adapted2.summary.dynamicBoneCount >= 12);
  console.log("VRM_SUMMARY", adapted2.summary);

  // Case 3: 无骨骼刚性网格应返回 null
  const staticRoot = new T.Group();
  staticRoot.add(new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial()));
  assert.equal(buildGenericRig(staticRoot), null);

  console.log("GENERIC_RIG_PASS");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
