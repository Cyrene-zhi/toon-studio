import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const tmp = mkdtempSync(join(tmpdir(), "toon-drape-"));
try {
  const compiled = join(tmp, "rig.mjs");
  await build({
    stdin: {
      contents: 'export { MotionProbe, probePath } from "./src/core/motionProbe.ts"; export { createMmdMotion } from "./src/core/mmdMotion.ts"; export * as T from "three";',
      resolveDir: fileURLToPath(new URL("../", import.meta.url)),
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: compiled,
  });
  const { T, createMmdMotion, MotionProbe, probePath } = await import(pathToFileURL(compiled).href);

  const root = new T.Group();
  const bones = [], info = [], vertices = [], faces = [], materials = [], rigidBodies = [];
  function addBone(name, position, parentIndex, dynamic = false) {
    const bone = new T.Bone();
    bone.name = name;
    bone.position.fromArray(position);
    if (parentIndex < 0) root.add(bone);
    else {
      bone.position.sub(new T.Vector3().fromArray(info[parentIndex].position));
      bones[parentIndex].add(bone);
    }
    const id = bones.length;
    bones.push(bone);
    info.push({ name, position, parentIndex });
    if (dynamic) rigidBodies.push({ boneIndex: id, type: 1, rotationDamping: 0.5 });
    return id;
  }
  function sample(index, position, radius) {
    for (let i = 0; i < 9; i++) {
      const angle = i * Math.PI * 2 / 9;
      const [x, y, z] = position;
      vertices.push({
        position: [x + Math.cos(angle) * radius, y, z + Math.sin(angle) * radius],
        skinIndices: [index],
        skinWeights: [1],
      });
    }
    const start = vertices.length - 9;
    for (let i = 0; i < 9; i += 3) faces.push({ indices: [start + i, start + i + 1, start + i + 2] });
  }

  const base = addBone("root", [0, 0, 0], -1);
  const upper = addBone("上半身", [0, 1.1, 0], base);
  const head = addBone("頭", [0, 1.64, 0], upper);
  const a = faces.length;
  sample(base, [0, 0, 0], 0.09);
  sample(upper, [0, 1.02, 0], 0.12);
  sample(head, [0, 1.80, 0], 0.09);
  materials.push({ name: "Body", faceCount: faces.length - a });

  function chain(prefix, material, size, origin, delta, radius) {
    const start = faces.length;
    let parent = head;
    const ids = [];
    for (let i = 0; i < size; i++) {
      const pos = origin.map((v, axis) => v + delta[axis] * i);
      parent = addBone(prefix + "_" + i, pos, parent, true);
      ids.push(parent);
      sample(parent, pos, radius);
    }
    materials.push({ name: material, faceCount: faces.length - start });
    return ids;
  }
  const hair = chain("strand", "Hair", 10, [0.10, 1.62, -0.13], [0.012, -0.057, -0.055], 0.033);
  const trim = chain("band", "头饰", 11, [0.12, 1.63, -0.18], [0.010, -0.054, -0.062], 0.012);
  const pin = chain("metal_pin", "头饰", 4, [-0.05, 1.7, -0.1], [-0.018, -0.012, -0.005], 0.010);
  const bangs = chain("刘海", "Hair", 6, [0.06, 1.74, 0.12], [0.003, -0.035, 0.001], 0.018);

  const motion = createMmdMotion({
    metadata: { format: "pmx" }, bones: info, vertices, materials, faces, rigidBodies, constraints: [],
  }, bones, { expressions: [], panels: [], hasBlink: false, setAutoBlink() {}, apply() {}, dispose() {} });
  const camera = new T.PerspectiveCamera();
  camera.position.set(0, 1, 4);
  const still = { idle: false, standPose: false, lookAt: false, blink: false, strength: 1 };
  const position = (i) => bones[i].getWorldPosition(new T.Vector3());
  const pose = () => bones.map((_, i) => position(i).toArray());
  const tip = (ids) => position(ids.at(-1));
  const startHair = tip(hair), startTrim = tip(trim);
  const startPin = tip(pin), startBangs = tip(bangs);

  motion.update(0, still, camera, root);
  const staticPose = pose();
  assert.equal(motion.getSpringSummary().drapeHair, 1);
  assert.equal(motion.getSpringSummary().drapeTrim, 1);
  assert.equal(motion.pickPhysicsBone(trim[0]).category, "hanging");
  assert(tip(hair).y < startHair.y - 0.025, "long hair should hang lower when paused");
  assert(tip(trim).y < startTrim.y - 0.04, "the flexible strip should hang lower when paused");
  assert(tip(pin).distanceTo(startPin) < 1e-10, "rigid short ornament moved");
  assert(tip(bangs).distanceTo(startBangs) < 1e-10, "bangs moved in the static pose");
  assert(position(hair[0]).distanceTo(new T.Vector3(...info[hair[0]].position)) < 1e-10);
  assert(motion.getSpringSummary().maxDrapePen < 0.035, "rest contact exceeds fitted tolerance");
  for (let i = 0; i < 120; i++) {
    if (i < 40) root.rotation.y += 4.2 / 60;
    motion.setSpinActive(i < 40);
    motion.setSpinOmega(i < 40 ? 4.2 : 0);
    motion.update(1 / 60, { ...still, idle: true }, camera, root);
    const summary = motion.getSpringSummary();
    assert(Number.isFinite(summary.maxVel));
    assert(summary.maxStretchErr < 1e-8);
  }
  root.rotation.y = 0;
  motion.update(0, still, camera, root);
  assert.deepEqual(pose(), staticPose, "static pose must be independent of previous motion");
  // 同一输入在不同显示帧率下必须重放相同的物理轨迹。
  const mesh = new T.SkinnedMesh();
  mesh.skeleton = new T.Skeleton(bones);
  const path = probePath(mesh, [...hair, ...bangs]);
  assert.deepEqual(path.map(b => b.name), hair.map(i => bones[i].name));
  const replay = (kind, fps) => {
    const probe = new MotionProbe(root, motion, kind, 1.8, path, "hair");
    let result;
    for (let i = 0; !result && i < fps * 6; i++)
      result = probe.advance(1 / fps, camera, false);
    assert(result);
    assert(result.samples.flat().every(Number.isFinite));
    assert(Math.max(...result.samples.map(row => row[2])) > 1, "tip should move with idle suppressed");
    assert(Math.max(...result.samples.map(row => row[0])) < 1e-5, "root drifted");
    probe.restore();
    assert.equal(root.rotation.y, 0);
    return result;
  };
  const fast = replay("快转", 60);
  for (const rate of [30, 120]) assert.deepEqual(replay("快转", rate), fast);
  for (const kind of ["慢转", "左右"]) replay(kind, 60);
  const cfg = motion.getPhysicsConfig();
  const key = motion.pickPhysicsBone(hair[0]).chainKey;
  cfg.chains[key] = {orbit: 0};
  motion.setPhysicsConfig(cfg);
  const peak = result => Math.max(...result.samples.map(row => row[2]));
  assert(peak(fast) > peak(replay("快转", 60)), "orbit gain should increase tip sweep");
  cfg.chains[key] = {tipLag: 0};
  motion.setPhysicsConfig(cfg);
  assert.notDeepEqual(replay("快转", 60).samples, fast.samples, "lag override has no effect");
  assert.deepEqual(motion.getPhysicsConfig().chains[key], {tipLag: 0});
  motion.dispose();
  console.log("DRAPE PASS");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

