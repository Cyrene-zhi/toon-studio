import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, mkdtempSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const MODEL_ROOT = process.env.MMD_ROOT;
const PROJECT = fileURLToPath(new URL("../", import.meta.url));

function collectPmxModels(root) {
  if (!root || !existsSync(root)) return [];
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 3) return;
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (/^(?:Shader练习模型库|开源测试模型|可发布成果|repair_output)/.test(ent.name)) continue;
      const p = join(dir, ent.name);
      if (ent.isDirectory()) walk(p, depth + 1);
      else if (/\.pmx$/i.test(ent.name)) out.push({ name: basename(ent.name, ".pmx"), path: p });
    }
  };
  walk(root, 0);
  return out;
}

const MODELS = process.env.MMD_MODELS
  ? process.env.MMD_MODELS.split(";")
      .filter(Boolean)
      .map((p) => ({ name: basename(p, ".pmx"), path: p }))
  : collectPmxModels(MODEL_ROOT);

function parsePmx(buf, MMDParser, DataViewEx) {
  const bytes = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  if (new DataView(bytes).getUint8(9) !== 1) return MMDParser.parsePmx(bytes, true);
  const original = DataViewEx.prototype.getTextBuffer;
  const decoder = new TextDecoder("utf-8");
  DataViewEx.prototype.getTextBuffer = function () {
    const size = this.getUint32();
    return decoder.decode(Uint8Array.from(this.getUint8Array(size)));
  };
  try {
    return MMDParser.parsePmx(bytes, true);
  } finally {
    DataViewEx.prototype.getTextBuffer = original;
  }
}

function buildRig(d, T, createMmdMotion, createMorphController) {
  const n = d.vertices.length;
  const pos = new Float32Array(n * 3);
  const joints = new Uint16Array(n * 4);
  const weights = new Float32Array(n * 4);
  let minY = Infinity;
  let maxY = -Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = d.vertices[i];
    pos.set(v.position, i * 3);
    minX = Math.min(minX, v.position[0]);
    maxX = Math.max(maxX, v.position[0]);
    minY = Math.min(minY, v.position[1]);
    maxY = Math.max(maxY, v.position[1]);
    minZ = Math.min(minZ, v.position[2]);
    maxZ = Math.max(maxZ, v.position[2]);
    for (let k = 0; k < 4; k++) {
      const j = v.skinIndices[k];
      if (j >= 0 && j < d.bones.length) {
        joints[4 * i + k] = j;
        weights[4 * i + k] = v.skinWeights[k] ?? 0;
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.BufferAttribute(pos, 3));
  g.setAttribute("skinIndex", new T.BufferAttribute(joints, 4));
  g.setAttribute("skinWeight", new T.BufferAttribute(weights, 4));

  const bones = d.bones.map((info) => {
    const b = new T.Bone();
    b.name = info.name;
    b.position.fromArray(info.position);
    return b;
  });
  d.bones.forEach((info, i) => {
    if (info.parentIndex >= 0 && info.parentIndex < bones.length) {
      const p = d.bones[info.parentIndex];
      bones[i].position.set(
        info.position[0] - p.position[0],
        info.position[1] - p.position[1],
        info.position[2] - p.position[2],
      );
      bones[info.parentIndex].add(bones[i]);
    }
  });
  const mesh = new T.SkinnedMesh(g, new T.MeshBasicMaterial());
  const skel = new T.Skeleton(bones);
  for (const b of bones) if (!b.parent) mesh.add(b);
  mesh.bind(skel);
  mesh.updateMatrixWorld(true);
  skel.update();

  // 与真实加载流程一致：先在原始尺度创建 mmdMotion，再由 normalize() 包裹 inner.scale。
  const morphs = createMorphController(d, g, []);
  const mmd = createMmdMotion(d, bones, morphs);

  const pivot = new T.Group();
  const inner = new T.Group();
  pivot.add(inner);
  inner.add(mesh);
  const sy = Math.max(1e-3, maxY - minY);
  const scale = 1.8 / sy;
  inner.scale.setScalar(scale);
  inner.position.set(
    -((minX + maxX) * 0.5) * scale,
    -minY * scale,
    -((minZ + maxZ) * 0.5) * scale,
  );
  pivot.updateMatrixWorld(true);
  skel.update();
  return { pivot, bones, skel, mmd };
}

const tmpDir = mkdtempSync(join(tmpdir(), "toon-phys-spin-"));
try {
  const bundlePath = join(tmpDir, "bundle.mjs");
  await build({
    stdin: {
      contents: `
        export * from "./src/core/mmdMotion.ts";
        export * from "./src/core/physicsConfig.ts";
        export * as T from "three";
        export { MMDParser } from "@noname0310/mmd-parser";
        export { DataViewEx } from "@noname0310/mmd-parser/dist/DataViewEx";
      `,
      resolveDir: PROJECT,
      loader: "ts",
    },
    bundle: true,
    format: "esm",
    platform: "node",
    outfile: bundlePath,
  });
  const mod = await import(pathToFileURL(bundlePath).href);
  const {
    createMmdMotion,
    createMorphController,
    DEFAULT_CATEGORY_FEEL,
    sanitizePhysicsConfig,
    T,
    MMDParser,
    DataViewEx,
  } = mod;

  // 1) 配置默认值与旧存档兼容断言
  assert.equal(DEFAULT_CATEGORY_FEEL.hair.steady, 0.8, "hair.steady default must be 0.8");
  assert.equal(DEFAULT_CATEGORY_FEEL.hair.breeze, 0.45, "hair.breeze default must be 0.45");
  const legacyCfg = sanitizePhysicsConfig({
    version: 1,
    categories: { cloth: { steady: 0.72 } },
    chains: { "cloth:後紗": { swing: 1.1 } },
  });
  assert.equal(legacyCfg.categories.cloth.steady, 0.72);
  assert.equal(legacyCfg.categories.hair.steady, 0.8);
  assert.equal(legacyCfg.chains["cloth:後紗"].swing, 1.1);
  assert.equal(legacyCfg.categories.hair.fanOut, 0);
  const fan = sanitizePhysicsConfig({
    categories: { hair: { fanOut: 0.65 } },
    chains: { "hair:outer": { fanOut: 2 }, "hair:inner": { tipLag: 1.3 } },
  });
  assert.equal(fan.categories.hair.fanOut, 0.65);
  assert.equal(fan.chains["hair:outer"].fanOut, 1);
  assert.equal(fan.chains["hair:inner"].fanOut, undefined);
  console.log("CONFIG_COMPAT_PASS");
  if (!MODEL_ROOT) {
    console.log("PHYSICS_SPIN 可选实机样本未运行，请设置 MMD_ROOT。");
  }

  const cam = new T.PerspectiveCamera(25, 16 / 9, 0.01, 20);
  cam.position.set(0, 1.0, 4.2);
  cam.lookAt(0, 1.0, 0);
  cam.updateMatrixWorld(true);
  const dt = 1 / 60;
  const segs = [
    { frames: 21, omega: 4.2 },
    { frames: 21, omega: -4.2 },
    { frames: 21, omega: 4.2 },
    { frames: 21, omega: -4.2 },
  ];
  const results = [];

  for (const m of MODEL_ROOT || process.env.MMD_MODELS ? MODELS : []) {
    const modelPath = m.path;
    if (!existsSync(modelPath)) {
      console.log(`SKIP ${m.name}: ${modelPath}`);
      continue;
    }
    const data = parsePmx(readFileSync(modelPath), MMDParser, DataViewEx);
    if (data.bones.length < 40) continue;

    // --- 子测试 A：纯物理（lookAt=false）验证头发无果冻上下波浪、零拉伸、裙摆螺旋曲折与 S 形急停回甩 ---
    const rigA = buildRig(data, T, createMmdMotion, createMorphController);
    const { pivot, bones, skel, mmd } = rigA;
    const hairBones = [];
    const clothBones = [];
    const chainRootPos = new Map();
    const wp = new T.Vector3();
    const wr = new T.Vector3();
    for (let bi = 0; bi < bones.length; bi++) {
      const picked = mmd.pickPhysicsBone(bi);
      if (!picked) continue;
      if (picked.category === "hair" || picked.category === "bangs") {
        if (!chainRootPos.has(picked.rawName)) {
          const ri = bones.findIndex((b) => b.name === picked.rawName);
          if (ri >= 0) {
            bones[ri].getWorldPosition(wr);
            chainRootPos.set(picked.rawName, wr.clone());
          }
        }
        bones[bi].getWorldPosition(wp);
        const rp = chainRootPos.get(picked.rawName) ?? wp;
        const dx = wp.x - rp.x;
        const dy = wp.y - rp.y;
        const dz = wp.z - rp.z;
        const dist = Math.hypot(dx, dy, dz);
        const horizTilt = dist > 0.04 ? Math.hypot(dx, dz) / dist : 0;
        hairBones.push({ bi, name: bones[bi].name, cat: picked.category, horizTilt });
      }
      if (picked.category === "cloth") clothBones.push(bi);
    }

    const optsNoLook = { idle: true, standPose: true, lookAt: false, blink: false, strength: 1 };
    for (let i = 0; i < 30; i++) {
      pivot.updateMatrixWorld(true);
      mmd.update(dt, optsNoLook, cam, pivot);
      skel.update();
    }
    const restHairY = new Map();
    const restClothLocal = new Map();
    const prevHairY = new Map();
    const prevHairSign = new Map();
    const hairYMin = new Map();
    const hairYMax = new Map();
    const hairYRev = new Map();
    for (const h of hairBones) {
      bones[h.bi].getWorldPosition(wp);
      restHairY.set(h.bi, wp.y);
      prevHairY.set(h.bi, wp.y);
      hairYMin.set(h.bi, Infinity);
      hairYMax.set(h.bi, -Infinity);
      hairYRev.set(h.bi, 0);
    }
    for (const bi of clothBones) {
      bones[bi].getWorldPosition(wp);
      pivot.worldToLocal(wp);
      restClothLocal.set(bi, wp.clone());
    }

    let maxStretch = 0;
    let maxLegPen = 0;
    let maxClothDisp = 0;
    let maxStopClothDisp = 0;
    let sawNaN = false;
    for (const seg of segs) {
      for (let f = 0; f < seg.frames; f++) {
        pivot.rotation.y += seg.omega * dt;
        pivot.updateMatrixWorld(true);
        mmd.setSpinOmega(seg.omega);
        mmd.setSpinActive(true);
        mmd.update(dt, optsNoLook, cam, pivot);
        skel.update();
        const sum = mmd.getSpringSummary();
        if (!Number.isFinite(sum.maxVel) || !Number.isFinite(sum.maxStretchErr)) sawNaN = true;
        if (sum.maxStretchErr > maxStretch) maxStretch = sum.maxStretchErr;
        if (sum.maxLegPen > maxLegPen) maxLegPen = sum.maxLegPen;
        for (const h of hairBones) {
          bones[h.bi].getWorldPosition(wp);
          const dy = wp.y - restHairY.get(h.bi);
          if (dy < hairYMin.get(h.bi)) hairYMin.set(h.bi, dy);
          if (dy > hairYMax.get(h.bi)) hairYMax.set(h.bi, dy);
          const vel = wp.y - prevHairY.get(h.bi);
          if (Math.abs(vel) > 0.001) {
            const s = vel > 0 ? 1 : -1;
            const prevS = prevHairSign.get(h.bi) ?? 0;
            if (prevS !== 0 && prevS !== s) hairYRev.set(h.bi, hairYRev.get(h.bi) + 1);
            prevHairSign.set(h.bi, s);
          }
          prevHairY.set(h.bi, wp.y);
        }
        for (const bi of clothBones) {
          bones[bi].getWorldPosition(wp);
          pivot.worldToLocal(wp);
          const disp = wp.distanceTo(restClothLocal.get(bi));
          if (disp > maxClothDisp) maxClothDisp = disp;
        }
      }
    }

    const lateMin = new Map();
    const lateMax = new Map();
    for (const h of hairBones) {
      lateMin.set(h.bi, Infinity);
      lateMax.set(h.bi, -Infinity);
    }
    for (let f = 0; f < 42; f++) {
      pivot.updateMatrixWorld(true);
      mmd.setSpinOmega(0);
      mmd.setSpinActive(false);
      mmd.update(dt, optsNoLook, cam, pivot);
      skel.update();
      const sum = mmd.getSpringSummary();
      if (sum.maxStretchErr > maxStretch) maxStretch = sum.maxStretchErr;
      if (sum.maxLegPen > maxLegPen) maxLegPen = sum.maxLegPen;
      if (f <= 20) {
        for (const bi of clothBones) {
          bones[bi].getWorldPosition(wp);
          pivot.worldToLocal(wp);
          const disp = wp.distanceTo(restClothLocal.get(bi));
          if (disp > maxStopClothDisp) maxStopClothDisp = disp;
        }
      }
      if (f >= 18) {
        for (const h of hairBones) {
          bones[h.bi].getWorldPosition(wp);
          const dy = wp.y - restHairY.get(h.bi);
          if (dy < lateMin.get(h.bi)) lateMin.set(h.bi, dy);
          if (dy > lateMax.get(h.bi)) lateMax.set(h.bi, dy);
        }
      }
    }

    let maxVertHairAmpPctH = 0;
    let maxSlantedHairAmpPctH = 0;
    let avgHairAmpPctH = 0;
    let maxHairStopLatePctH = 0;
    let maxHairRev = 0;
    for (const h of hairBones) {
      const ampPct = ((hairYMax.get(h.bi) - hairYMin.get(h.bi)) / 1.8) * 100;
      const latePct = ((lateMax.get(h.bi) - lateMin.get(h.bi)) / 1.8) * 100;
      avgHairAmpPctH += ampPct;
      if (h.horizTilt > 0.45) {
        if (ampPct > maxSlantedHairAmpPctH) maxSlantedHairAmpPctH = ampPct;
      } else if (ampPct > maxVertHairAmpPctH) {
        maxVertHairAmpPctH = ampPct;
      }
      if (latePct > maxHairStopLatePctH) maxHairStopLatePctH = latePct;
      if (hairYRev.get(h.bi) > maxHairRev) maxHairRev = hairYRev.get(h.bi);
    }
    if (hairBones.length) avgHairAmpPctH /= hairBones.length;

    // 超大 dt=2.0s 防炸模与 resetSecondary 归位清零
    mmd.update(2.0, optsNoLook, cam, pivot);
    const spikeSum = mmd.getSpringSummary();
    if (!Number.isFinite(spikeSum.maxVel) || spikeSum.maxStretchErr > 1e-4) sawNaN = true;
    pivot.rotation.y = 0;
    pivot.updateMatrixWorld(true);
    mmd.resetSecondary();
    mmd.update(0, optsNoLook, cam, pivot);
    const resetErr = mmd.getSpringSummary().maxStretchErr;
    mmd.dispose();

    // --- 子测试 B：lookAt=true 且 ptrY=0.85 冻结，验证拖动旋转期间自动点头被平滑压制 ---
    const rigB = buildRig(data, T, createMmdMotion, createMorphController);
    const headIdx = rigB.bones.findIndex((b) => /^(?:頭|head)$/i.test(b.name));
    const qH = new T.Quaternion();
    const qInv = new T.Quaternion();
    const qLoc = new T.Quaternion();
    const vF = new T.Vector3();
    const readPitch = () => {
      if (headIdx < 0) return 0;
      rigB.bones[headIdx].getWorldQuaternion(qH);
      rigB.pivot.getWorldQuaternion(qInv).invert();
      qLoc.copy(qInv).multiply(qH);
      vF.set(0, 0, 1).applyQuaternion(qLoc);
      return (Math.asin(T.MathUtils.clamp(vF.y, -1, 1)) * 180) / Math.PI;
    };
    const optsLook = { idle: true, standPose: true, lookAt: true, blink: false, strength: 1 };
    rigB.mmd.setPointer(0.25, 0.85, true);
    for (let i = 0; i < 30; i++) {
      rigB.pivot.updateMatrixWorld(true);
      rigB.mmd.update(dt, optsLook, cam, rigB.pivot);
      rigB.skel.update();
    }
    const headPitchStart = readPitch();
    let minHP = Infinity;
    let maxHP = -Infinity;
    let headPitchMidEnd = 0;
    let fIdx = 0;
    for (const seg of segs) {
      for (let f = 0; f < seg.frames; f++, fIdx++) {
        rigB.pivot.rotation.y += seg.omega * dt;
        rigB.pivot.updateMatrixWorld(true);
        rigB.mmd.setSpinOmega(seg.omega);
        rigB.mmd.setSpinActive(true);
        rigB.mmd.update(dt, optsLook, cam, rigB.pivot);
        rigB.skel.update();
        if (fIdx >= 20) {
          const hp = readPitch();
          if (hp < minHP) minHP = hp;
          if (hp > maxHP) maxHP = hp;
          headPitchMidEnd = hp;
        }
      }
    }
    rigB.mmd.dispose();

    results.push({
      name: m.name,
      hairBones: hairBones.length,
      clothBones: clothBones.length,
      avgHairAmpPctH: +avgHairAmpPctH.toFixed(2),
      maxVertHairAmpPctH: +maxVertHairAmpPctH.toFixed(2),
      maxSlantedHairAmpPctH: +maxSlantedHairAmpPctH.toFixed(2),
      maxHairStopLatePctH: +maxHairStopLatePctH.toFixed(2),
      maxHairRev,
      maxStretchErr: +maxStretch.toExponential(2),
      maxLegPen: +maxLegPen.toFixed(4),
      maxClothDisp: +maxClothDisp.toFixed(4),
      maxStopClothDisp: +maxStopClothDisp.toFixed(4),
      headPitchStart: +headPitchStart.toFixed(2),
      headPitchMidEnd: +headPitchMidEnd.toFixed(2),
      headPitchSwingDeg: +(maxHP - minHP).toFixed(2),
      resetErr: +resetErr.toExponential(2),
      sawNaN,
    });
  }

  console.log(JSON.stringify(results, null, 2));
  for (const r of results) {
    assert.equal(r.sawNaN, false, `${r.name}: NaN or dt=2.0 spike detected`);
    assert(r.maxStretchErr < 1e-12, `${r.name}: stretch error too high: ${r.maxStretchErr}`);
    assert(r.avgHairAmpPctH < 2.0, `${r.name}: avg hair Y amplitude too high: ${r.avgHairAmpPctH}%`);
    assert(r.maxVertHairAmpPctH < 4.5, `${r.name}: vertical hair Y amplitude too high: ${r.maxVertHairAmpPctH}%`);
    assert(r.maxSlantedHairAmpPctH < 7.5, `${r.name}: slanted ear/ribbon Y amplitude too high: ${r.maxSlantedHairAmpPctH}%`);
    assert(r.maxHairStopLatePctH < 1.2, `${r.name}: hair still bobbing after stop: ${r.maxHairStopLatePctH}%`);
    assert(r.headPitchStart > 5.0, `${r.name}: expected initial lookAt pitch > 5°`);
    assert(Math.abs(r.headPitchMidEnd) < 1.5, `${r.name}: head pitch did not decay during spin: ${r.headPitchMidEnd}°`);
    assert(r.headPitchSwingDeg < 2.8, `${r.name}: auto-nod swing too high during spin: ${r.headPitchSwingDeg}°`);
    if (r.clothBones > 0) {
      assert(r.maxClothDisp > 0.1, `${r.name}: cloth barely moved during spin: ${r.maxClothDisp}`);
      assert(r.maxStopClothDisp > 0.08, `${r.name}: cloth lost stop-whip response: ${r.maxStopClothDisp}`);
    }
    assert(r.resetErr < 1e-12, `${r.name}: resetErr too high: ${r.resetErr}`);
  }
  if (results.length) console.log(`PHYSICS_SPIN_PASS ${results.length}/${MODELS.length}`);
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}
