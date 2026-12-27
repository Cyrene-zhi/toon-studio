// node test/orbit.mjs <model.pmx> ...  (FPS=60 by default)
// SURFACE=1 增加实际蒙皮顶点在根、中、梢的位移、展开与抬升统计。
import { sampleHair } from "./hairSurface.mjs";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "toon-orbit-")),
  outfile = path.join(folder, "rig.mjs");
// 记录相对脊柱的有向角；以反向拖尾为正，超过静息方向的回摆另计。
// 距离以模型高度的百分比表示。只采样长链，避开过于靠近转轴的末端。
const fps = Number(process.env.FPS || 60),
  results = [];
try {
  assert(process.argv.length > 2 && [30, 60, 120].includes(fps));
  await build({
    stdin: {
      contents:
        'export * as T from "three";export {defaultPhysicsConfig} from "./src/core/physicsConfig.ts";export {readMmd} from "./src/core/mmd.ts";export {normalize} from "./src/core/normalize.ts";export {probePath} from "./src/core/motionProbe.ts"',
      resolveDir: fileURLToPath(new URL("../", import.meta.url)),
    },
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
  });
  const { T, readMmd, normalize, probePath, defaultPhysicsConfig } =
    await import(pathToFileURL(outfile).href);
  for (const file of process.argv.slice(2)) {
    const buf = fs.readFileSync(file);
    const { model, mmd } = await readMmd(
      buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length),
      "pmx",
      () => undefined,
      new Set(),
    );
    const { pivot, size } = normalize(model),
      H = size.y;
    const bones = model.skeleton.bones;
    const cam = new T.PerspectiveCamera();
    cam.position.set(0, 1, 4);
    cam.updateMatrixWorld();
    const chains = mmd
      .getPhysicsParts()
      .chains.map((c) => ({
        ...c,
        line: probePath(model, mmd.getChainBoneIndices(c.key)),
      }))
      .filter((c) => c.line.length);
    const pos = (b) =>
      pivot
        .worldToLocal(b.getWorldPosition(new T.Vector3()))
        .multiplyScalar(100 / H);
    const bone = (n) => bones.find((b) => b.name === n);
    const opt = {
      idle: true,
      lookAt: false,
      standPose: true,
      strength: 0,
      blink: false,
    };
    const summary = { model: path.basename(file), fps, turns: [] };
    results.push(summary);
    const round = (v) => +v.toFixed(3);
    const avg = (arr) =>
      arr.length ? round(arr.reduce((a, b) => a + b, 0) / arr.length) : null;
    function frame(yaw) {
      mmd.setSpinOmega((yaw - pivot.rotation.y) * fps);
      pivot.rotation.y = yaw;
      pivot.updateMatrixWorld(true);
      mmd.update(1 / fps, opt, cam, pivot);
      pivot.updateMatrixWorld(true);
    }
    function reset() {
      pivot.rotation.y = 0;
      pivot.updateMatrixWorld(true);
      mmd.resetPose();
      mmd.setTime(0);
      mmd.setSpinActive(true);
      for (let i = 0; i < fps; i++) frame(0);
    }
    const vec = (b) => pos(b).toArray().map(round);
    reset();
    const legs = ["左", "右"]
      .map((side) => [bone(side + "足"), bone(side + "ひざ")])
      .filter((pair) => pair.every(Boolean))
      .map((pair) => pair.map(pos));
    summary.legs = legs.map((line) => line.map((p) => p.toArray().map(round)));
    const ribbons = chains.filter((c) => c.category === "hanging");
    function ribbonReport(c) {
      const points = c.line.map(pos);
      const axis = legs
        .slice()
        .sort(
          (a, b) => a[0].distanceTo(points[0]) - b[0].distanceTo(points[0]),
        )[0];
      const gap = [];
      if (axis) {
        const [a, b] = axis;
        for (const p of points)
          if (p.y <= a.y && p.y >= b.y)
            gap.push(
              p.distanceTo(a.clone().lerp(b, (p.y - a.y) / (b.y - a.y))),
            );
      }
      return {
        key: c.key,
        anchor: c.line[0].parent.name,
        root: vec(c.line[0]),
        mid: vec(c.line[Math.floor(c.line.length / 2)]),
        end: vec(c.line.at(-1)),
        axisDistance: avg(gap),
      };
    }
    summary.ribbons = ribbons.map(ribbonReport);
    if (process.env.STATIC) {
      mmd.dispose();
      continue;
    }
    const center = () =>
      bone("上半身") ? pos(bone("上半身")) : new T.Vector3();
    const hair = chains.filter(
      (c) =>
        c.category === "hair" &&
        c.line.length >= 4 &&
        pos(c.line[0]).distanceTo(pos(c.line.at(-1))) > 12,
    );
    // COMPARE_HAIR=1 时仅跑同向快转，每轮只改一个头发参数。
    if (process.env.FAN_OUT !== undefined)
      assert(
        Number(process.env.FAN_OUT) >= 0 && Number(process.env.FAN_OUT) <= 1,
        "FAN_OUT must be in [0, 1]",
      );
    const trials =
      process.env.FAN_OUT !== undefined
        ? [1, 0.3, -0.3].map((seconds) => ({
            seconds,
            hair: { fanOut: Number(process.env.FAN_OUT) },
          }))
        : process.env.COMPARE_HAIR
          ? [
              {},
              { verticalDamping: 0.25 },
              { orbit: 1.5 },
              { shape: 0.5 },
              { swing: 1.5 },
            ].map((hair) => ({ seconds: 0.3, hair }))
          : [1, 0.3, -0.3].map((seconds) => ({ seconds }));
    for (const { seconds, hair: override } of trials) {
      if (override) {
        const cfg = defaultPhysicsConfig();
        Object.assign(cfg.categories.hair, override);
        mmd.setPhysicsConfig(cfg);
      }
      reset();
      const tracked = hair
        .map((c) => {
          const tip = c.line.at(-1),
            v = pos(tip).sub(center());
          return { key: c.key, tip, v, lag: 0, reach: 0, over: 0, late: 0 };
        })
        .filter((c) => Math.hypot(c.v.x, c.v.z) > 3);
      const surface = process.env.SURFACE
        ? sampleHair(model, pivot, H, hair, mmd, center)
        : undefined;
      let drapePen = 0,
        legPen = 0;
      const frames = Math.round(fps * Math.abs(seconds));
      for (let i = 1; i <= frames + fps * 1.5; i++) {
        const t = Math.min(1, i / frames);
        frame(((Math.sign(seconds) * Math.PI) / 2) * t * t * (3 - 2 * t));
        const ref = center();
        surface?.record(i, ref);
        for (const c of tracked) {
          const v = pos(c.tip).sub(ref),
            a = c.v;
          const deg =
            (Math.sign(seconds) *
              Math.atan2(a.x * v.z - a.z * v.x, a.x * v.x + a.z * v.z) *
              180) /
            Math.PI;
          assert(Number.isFinite(deg));
          c.lag = Math.max(c.lag, deg);
          c.reach = Math.max(
            c.reach,
            Math.hypot(v.x, v.z) - Math.hypot(a.x, a.z),
          );
          if (i > frames) c.over = Math.max(c.over, -deg);
          if (i >= frames + fps * 1.25)
            c.late = Math.max(c.late, v.distanceTo(a));
        }
        const stats = mmd.getSpringSummary();
        assert(stats.maxStretchErr < 1e-6);
        drapePen = Math.max(drapePen, stats.maxDrapePen);
        legPen = Math.max(legPen, stats.maxLegPen);
      }
      summary.turns.push({
        seconds,
        override,
        drapePen: round((drapePen * 100) / H),
        legPen: round((legPen * 100) / H),
        surface: surface?.result(),
        count: tracked.length,
        lagDeg: avg(tracked.map((c) => c.lag)),
        radialGain: avg(tracked.map((c) => c.reach)),
        overshootDeg: avg(tracked.map((c) => c.over)),
        residual: avg(tracked.map((c) => c.late)),
      });
    }
    mmd.dispose();
  }
  console.log(JSON.stringify(results, null, 2));
} finally {
  fs.rmSync(folder, { recursive: true, force: true });
}
