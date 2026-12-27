// node test/actions.mjs model.pmx [...]. Uses the real loader, solver and skin.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

const bundle = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("../", import.meta.url)),
    contents: `
 export {readMmd} from "./src/core/mmd";
 export {normalize} from "./src/core/normalize";
 export {TurnTest} from "./src/core/turnTest";
 export {ActionController} from "./src/core/actionController";
 export * as T from "three";`,
  },
  platform: "node",
  bundle: true,
  write: false,
  format: "iife",
  globalName: "Test",
});
const { T, normalize, readMmd, ActionController, TurnTest } = new Function(
  bundle.outputFiles[0].text + ";return Test",
)();

const clock = new ActionController();
for (const k of ["wave", "think", "fold", "wave", "neutral"]) {
  const start = structuredClone(clock.frame);
  clock.play(k);
  clock.seek(0);
  assert.deepEqual(clock.frame, start);
  clock.seeking = false;
  for (let i = 0; i < 40; i++) clock.advance(1 / 60);
}
clock.reset();
clock.play("fold");
clock.seek(0.7);
const at70 = structuredClone(clock.frame);
clock.seek(0.05);
clock.seek(0.7);
assert.deepEqual(clock.frame, at70);
console.log("ACTION_INTERRUPTION_PASS");
for (const path of process.argv.slice(2)) {
  const bytes = readFileSync(path);
  const { model, mmd } = await readMmd(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    "pmx",
    () => undefined,
    new Set(),
  );
  if (process.env.CONTACTS === "1") {
    const { checkActionContacts } = await import("./actionContacts.mjs");
    const result = checkActionContacts(T, model, mmd);
    console.log(JSON.stringify({ model: basename(path), ...result }));
    mmd.dispose();
    continue;
  }
  const { pivot } = normalize(model);
  const camera = new T.PerspectiveCamera(),
    a = mmd.action;
  assert(a, basename(path) + " unsupported arms");
  const bones = model.skeleton.bones;
  const upper = bones.filter((b) =>
    /^[左右](腕$|手捩|腕捩|手首$|ひじ$|肘$|人指|中指|親指)/.test(b.name),
  );
  const wrists = ["左手首", "右手首"].map((k) =>
    bones.find((b) => b.name === k),
  );
  const pos = (b) => b.getWorldPosition(new T.Vector3());
  const shoulder = bones.find((b) => b.name === "右腕");
  const opts = {
    idle: true,
    standPose: true,
    strength: 1,
    blink: true,
    lookAt: true,
  };
  const summary = { model: basename(path), runs: [] };
  for (const fps of [30, 60, 120]) {
    mmd.resetPose();
    const strength = fps === 60 ? 0 : 1;
    mmd.setWindConfig({
      ...mmd.getWindConfig(),
      space: "world",
      azimuthDeg: 182,
      strength,
    });
    const turn = fps === 120 ? new TurnTest(0, 2 * Math.PI, Math.PI) : null;
    const dt = 1 / fps;
    function step(delta = dt) {
      const rot = turn?.advance(delta);
      pivot.rotation.y = rot?.yaw ?? 0;
      pivot.updateMatrixWorld(true);
      mmd.setSpinOmega(rot?.omega ?? 0);
      mmd.setSpinActive(!!rot?.omega);
      mmd.update(delta, opts, camera, pivot);
    }
    step();
    const previous = upper.map((b) => b.quaternion.clone());
    a.demo();
    let count = 0,
      maxDelta = 0;
    const visited = [];
    while (a.running && count++ < fps * 11) {
      step();
      if (a.progress === 1 && !visited.includes(a.id)) {
        visited.push(a.id);
        if (shoulder && wrists.every(Boolean)) {
          const [l, r] = wrists.map(pos),
            s = pos(shoulder);
          if (a.id === "wave") assert(r.y > s.y && l.y < s.y);
          if (a.id === "think") assert(r.y > l.y && r.y > s.y - 0.08);
          if (a.id === "fold") assert(r.x > l.x && r.y > l.y);
          if (a.id === "neutral") assert(l.y < s.y && r.y < s.y);
        }
      }
      for (let i = 0; i < upper.length; i++) {
        maxDelta = Math.max(maxDelta, upper[i].quaternion.angleTo(previous[i]));
        previous[i].copy(upper[i].quaternion);
      }
    }
    assert.deepEqual(visited, ["wave", "think", "fold", "neutral"]);
    assert(maxDelta * fps < 15, "unbounded angular speed " + maxDelta * fps);
    a.play("think");
    for (let i = 0; i < fps / 2; i++) step();
    const before = upper.map((b) => b.quaternion.clone());
    a.play("fold");
    step(0);
    assert(
      upper.every((b, i) => b.quaternion.angleTo(before[i]) < 0.0001),
      "jump on interrupt",
    );
    const time = mmd.simulationTime;
    for (const u of [0.98, 0.01, 0.8, 0.02, 0.95, 0, 0.7]) {
      a.seek(u);
      mmd.update(0, { ...opts, idle: false }, camera, pivot);
      assert.equal(mmd.simulationTime, time);
      assert(bones.every((b) => b.matrixWorld.elements.every(Number.isFinite)));
    }
    const hold = bones.map((b) => b.quaternion.clone());
    mmd.update(dt, { ...opts, idle: false }, camera, pivot);
    assert(
      bones.every((b, i) => b.quaternion.angleTo(hold[i]) < 1e-5),
      "freeze drift",
    );
    let maxVelocity = 0;
    for (let i = 0; i < fps; i++) {
      step();
      const stats = mmd.getSpringSummary();
      maxVelocity = Math.max(maxVelocity, stats.maxVel);
      assert.equal(stats.particleResets, 0);
    }
    assert(
      Number.isFinite(maxVelocity) && maxVelocity < 16,
      "unstable seek " + maxVelocity,
    );
    assert.equal(mmd.getWindConfig().azimuthDeg, 182);
    summary.runs.push({
      fps,
      strength,
      turn: !!turn,
      frames: count,
      maxAngularSpeed: +(maxDelta * fps).toFixed(2),
      maxVelocity: +maxVelocity.toFixed(2),
    });
  }
  console.log(JSON.stringify(summary));
  mmd.dispose();
}
console.log("ACTIONS_PASS", process.argv.length - 2);
