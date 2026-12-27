// node test/characterTurn.mjs file.pmx [...]
// Inspect the skinned sole, not the unweighted control skeleton.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
const b = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("../", import.meta.url)),
    contents: `
export {readMmd} from "./src/core/mmd";
export {normalize} from "./src/core/normalize";
export {CharacterTurn,fitTurnRig} from "./src/core/characterTurn";
export * as T from "three";`,
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "iife",
  globalName: "Test",
});
const { readMmd, normalize, CharacterTurn, fitTurnRig, T } = new Function(
  b.outputFiles[0].text + ";return Test",
)();
assert.equal(fitTurnRig([], [], [], 1, [[], []], new Set()), undefined);
const files = process.argv.slice(2);
assert(files.length, "supply at least one PMX");
for (const f of files) {
  const bytes = readFileSync(f);
  const { model, mmd } = await readMmd(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    "pmx",
    () => undefined,
    new Set(),
  );
  const { pivot } = normalize(model),
    rig = mmd.turnRig;
  assert(rig, basename(f) + " requires a supported leg chain");
  const camera = new T.PerspectiveCamera();
  const bones = model.skeleton.bones,
    { position, skinIndex, skinWeight } = model.geometry.attributes;
  const h = rig.height * model.getWorldScale(new T.Vector3()).x;
  const point = new T.Vector3();
  const world = (i) =>
    model.getVertexPosition(i, point).applyMatrix4(model.matrixWorld);
  const head = bones.find((b) => /^(頭|head)$/i.test(b.name));
  const feet = rig.legs.map((l) => {
    const ids = new Set();
    for (const ankle of [l.ankle, l.joints[2]])
      bones[ankle].traverse((b) => ids.add(bones.indexOf(b)));
    const verts = [];
    let near = Infinity,
      index = -1;
    for (let i = 0; i < position.count; i++) {
      const dist = point.fromBufferAttribute(position, i).distanceTo(l.contact);
      if (
        dist < near &&
        [0, 1, 2, 3].some(
          (k) =>
            ids.has(skinIndex.getComponent(i, k)) &&
            skinWeight.getComponent(i, k) > 0,
        )
      ) {
        index = i;
        near = dist;
      }
      if (
        dist > 0.18 * rig.height ||
        point.y > l.contact.y + 0.018 * rig.height
      )
        continue;
      for (let k = 0; k < 4; k++)
        if (
          ids.has(skinIndex.getComponent(i, k)) &&
          skinWeight.getComponent(i, k) > 0.5
        ) {
          verts.push(i);
          break;
        }
    }
    assert(near < 1e-5 && verts.length);
    const floor = () =>
      verts.reduce((min, i) => Math.min(min, world(i).y), Infinity);
    return { index, floor, base: floor(), count: verts.length };
  });
  const opts = {
    idle: true,
    standPose: true,
    lookAt: false,
    blink: true,
    strength: 0.8,
  };
  const rows = [];
  for (const [fps, tempo, wind] of [
    [60, "normal", 0],
    [30, "quick", 1],
    [120, "slow", 1],
  ]) {
    pivot.rotation.y = 0;
    pivot.position.set(0, 0, 0);
    pivot.updateMatrixWorld(true);
    mmd.resetPose();
    mmd.setTime(0);
    mmd.setWindConfig({
      ...mmd.getWindConfig(),
      space: "world",
      azimuthDeg: 182,
      strength: wind,
    });
    if (fps === 30) mmd.action?.play("fold");
    const dt = 1 / fps;
    for (let i = 0; i < fps; i++) mmd.update(dt, opts, camera, pivot);
    const start = feet.map((x) => world(x.index).clone());
    for (const side of [-1, 1]) {
      const clip = new CharacterTurn(
        pivot.rotation.y,
        side,
        tempo,
        rig,
        model,
        pivot,
      );
      const slip = [0, 0, 0],
        rise = [0, 0],
        anchors = [];
      let min = 0,
        maxGap = 0,
        lead = 0,
        maxStretch = 0,
        legPen = 0,
        paused = false;
      const leadFoot = side === 1 ? 0 : 1;
      for (let i = 0; i < fps * 3; i++) {
        const o = clip.advance(i === 0 ? 0 : dt);
        const t = clip.time / clip.duration;
        if (!paused && t > 0.33) {
          clip.paused = true;
          assert.deepEqual(clip.advance(0.9), o);
          clip.paused = false;
          paused = true;
        }
        pivot.rotation.y = o.yaw;
        pivot.position.copy(o.position);
        pivot.updateMatrixWorld(true);
        mmd.setSpinOmega(o.omega);
        mmd.setSpinActive(Math.abs(o.omega) > 0.05);
        mmd.update(dt, { ...opts, turnPose: o.pose }, camera, pivot);
        if (t < 0.24 && head) {
          const dir = head
            .getWorldDirection(new T.Vector3())
            .applyAxisAngle(new T.Vector3(0, 1, 0), -pivot.rotation.y);
          lead = Math.max(lead, side * Math.atan2(dir.x, dir.z));
        }
        if (t < 1.05) {
          const stage = t < 0.4 ? 0 : t < 0.6 ? 1 : 2;
          const j = stage === 1 ? leadFoot : 1 - leadFoot;
          const p = world(feet[j].index).clone();
          anchors[stage] ??= p;
          const a = anchors[stage];
          slip[stage] = Math.max(
            slip[stage],
            Math.hypot(p.x - a.x, p.z - a.z) / h,
          );
          for (let k = 0; k < 2; k++) {
            const y = (feet[k].floor() - feet[k].base) / h;
            rise[k] = Math.max(rise[k], y);
            min = Math.min(min, y);
            if (k === j) maxGap = Math.max(maxGap, Math.abs(y));
          }
        }
        const stats = mmd.getSpringSummary();
        maxStretch = Math.max(maxStretch, stats.maxStretchErr / h);
        legPen = Math.max(legPen, stats.maxLegPen / h);
        assert.equal(stats.particleResets, 0);
        assert(
          bones.every((b) =>
            Number.isFinite(
              b.matrixWorld.elements[12] +
                b.matrixWorld.elements[13] +
                b.matrixWorld.elements[14],
            ),
          ),
        );
        if (o.finished) break;
      }
      assert(clip.advance(0).finished);
      assert(Math.abs(pivot.rotation.y - clip.start - side * Math.PI) < 1e-8);
      const row = {
        fps,
        tempo,
        wind,
        side,
        slip: Math.max(...slip),
        min,
        rise,
        maxGap,
        lead,
        maxStretch,
        legPen,
      };
      rows.push(row);
      console.log(
        basename(f),
        JSON.stringify(row, (_, v) =>
          typeof v === "number" ? +v.toFixed(5) : v,
        ),
      );
    }
    const residual = Math.max(
      ...feet.map((x, k) => world(x.index).distanceTo(start[k]) / h),
    );
    assert(residual < 0.0001, "drift after return " + residual);
  }
  for (const r of rows) {
    assert(
      r.slip < 0.01 && r.min > -0.006 && r.maxGap < 0.006,
      "plant " + JSON.stringify(r),
    );
    assert(
      Math.min(...r.rise) > 0.005 && Math.max(...r.rise) < 0.08,
      "shoe lift",
    );
    if (head) assert(r.lead > 0.25, "head lead");
    assert(r.maxStretch < 0.005, "stretch");
    assert(r.legPen < 0.005, "garment/leg contact");
  }
  mmd.dispose();
}
console.log("CHARACTER_TURN_PASS");
