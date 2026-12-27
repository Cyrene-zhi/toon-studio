// node test/wind.mjs <model.pmx> ...    FPS=30/60/120
import { checkPreview } from "./windPreview.mjs";
import { faceProbe } from "./windFace.mjs";
import { sampleHair } from "./hairSurface.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "toon-wind-"));
const fps = Number(process.env.FPS || 60);
const round = (n) => +n.toFixed(3);
const peak = (a) => Math.max(0, ...a);
try {
  const outfile = path.join(folder, "wind.mjs");
  await build({
    stdin: {
      contents: `export * as T from "three";
        export * from "./src/core/physicsConfig.ts";
        export * from "./src/core/windField.ts";
        export {WindCard} from "./src/WindCard.tsx";
        export {WindVisual} from "./src/core/windVisual.ts";
        export {Pipeline} from "./src/core/outlinePass.ts";
        export {Studio,views} from "./src/core/renderer.ts";
        export {defaults} from "./src/core/presets.ts";
        export {readMmd} from "./src/core/mmd.ts";
        export {normalize} from "./src/core/normalize.ts";
        export {probePath} from "./src/core/motionProbe.ts";`,
      resolveDir: fileURLToPath(new URL("../", import.meta.url)),
    },
    bundle: true,
    platform: "node",
    format: "esm",
    jsx: "automatic",
    outfile,
  });
  const mod = await import(pathToFileURL(outfile).href);
  checkPreview(mod);
  const {
    T,
    Studio,
    readMmd,
    normalize,
    probePath,
    DEFAULT_WIND,
    WIND_PRESETS,
    sanitizeWindConfig,
    sanitizePhysicsConfig,
    resolveFeel,
    windDirection,
    windSpeed,
    gustAt,
  } = mod;
  assert.deepEqual(sanitizeWindConfig({}), DEFAULT_WIND);
  for (const [preset, strength] of Object.entries(WIND_PRESETS))
    assert.equal(sanitizeWindConfig({ preset }).strength, strength);
  const bounded = sanitizeWindConfig({
    strength: 3,
    pitchDeg: -45,
    gustiness: Infinity,
    azimuthDeg: 720,
  });
  assert.deepEqual(
    [bounded.strength, bounded.pitchDeg, bounded.gustiness, bounded.azimuthDeg],
    [1, -25, 0.55, 360],
  );
  const phys = sanitizePhysicsConfig({
    version: 1,
    categories: { hair: { steady: 0.5 } },
    chains: {
      left: { windSens: -5 },
      right: { windSens: 3 },
      mid: { shape: 1 },
    },
  });
  assert.deepEqual(
    ["left", "mid", "right"].map((k) => resolveFeel(phys, "hair", k).windSens),
    [0, 1, 2],
  );
  const rot = new T.Quaternion().setFromAxisAngle(
    new T.Vector3(0, 1, 0),
    Math.PI / 2,
  );
  const dir = (azimuthDeg, space = "world") =>
    windDirection(
      new T.Vector3(),
      { ...DEFAULT_WIND, azimuthDeg, pitchDeg: 0, space },
      rot,
    );
  assert(dir(0).z === -1 && dir(90).x === 1 && dir(0, "model").x < -0.999);
  assert(windSpeed(2, 0.95) === 2 * (1.2 + 5.8 * 0.95) * 0.95);
  assert(gustAt(1, 0) === 1 && gustAt(1, 1) > 1);
  console.log("WIND_CONFIG_PASS");

  for (const file of process.argv.slice(2)) {
    const buf = fs.readFileSync(file);
    const { model, mmd } = await readMmd(
      buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
      "pmx",
      () => undefined,
      new Set(),
    );
    const { pivot, size } = normalize(model);
    const cam = new T.PerspectiveCamera();
    cam.position.set(0, 1, 4);
    cam.updateMatrixWorld();
    const opts = {
      idle: true,
      lookAt: false,
      standPose: true,
      strength: 0,
      blink: false,
    };
    const bones = model.skeleton.bones;
    const chains = mmd
      .getPhysicsParts()
      .chains.map((c) => ({
        ...c,
        line: probePath(model, mmd.getChainBoneIndices(c.key)),
      }))
      .filter((c) => c.line.length);
    if (process.env.RIG_INFO) {
      console.log(
        path.basename(file),
        model.material.map((m) => m.name).join(" "),
      );
      for (const cat of ["cloth", "hair", "bangs", "tail"])
        console.log(
          cat,
          chains
            .filter((c) => c.category === cat)
            .slice(0, 16)
            .map(
              (c) =>
                c.rawName +
                ":" +
                c.line.length +
                "/" +
                mmd.getChainBoneIndices(c.key).length,
            )
            .join(" "),
        );
      console.log(mmd.getSpringSummary().colliders);
      mmd.dispose();
      continue;
    }
    const chest = mmd.getCategoryBoneIndices("chest").map((i) => bones[i]);
    const tips = chains
      .filter((c) => c.category !== "chest")
      .map((c) => c.line.at(-1));
    const pos = (b) =>
      b.getWorldPosition(new T.Vector3()).multiplyScalar(100 / size.y);
    const pose = () => bones.flatMap((b) => b.quaternion.toArray());
    const frame = (yaw = 0, dt = 1 / fps) => {
      mmd.setSpinOmega((yaw - pivot.rotation.y) * fps);
      pivot.rotation.y = yaw;
      pivot.updateMatrixWorld(true);
      mmd.update(dt, opts, cam, pivot);
    };
    function reset() {
      pivot.rotation.y = 0;
      mmd.resetPose();
      mmd.setWindConfig(DEFAULT_WIND);
      for (let f = 0; f < fps; f++) frame();
    }
    assert.deepEqual(mmd.getWindConfig(), DEFAULT_WIND);
    const summary = {
      model: path.basename(file),
      fps,
      chest: chest.length,
      runs: [],
    };
    const hangingChains = chains.filter((c) => c.category === "hanging");
    const hasPairedRibbons = hangingChains.length >= 2;
    const hasBangs = chains.some((c) => c.category === "bangs");
    const hasVeil = chains.some((c) => c.category === "cloth" && /紗|纱|veil/i.test(c.rawName));
    const scenarios = hasPairedRibbons
      ? [90, 180]
      : hasVeil
        ? [90, 0]
        : hasBangs
          ? [0]
          : [90];
    for (const azimuthDeg of scenarios) {
      reset();
      const rest = chains.map((c) => c.line.map(pos));
      const face = azimuthDeg === 0 ? faceProbe(model, size.y) : null;
      const surface = sampleHair(
        model,
        pivot,
        size.y,
        chains.filter((c) => c.category === "hair" && c.line.length >= 4),
        mmd,
        () => new T.Vector3(),
      );
      const tail = chains.find(
        (c) => c.category === "tail" && c.line.length >= 10,
      );
      const base = tail?.line[Math.floor(0.4 * tail.line.length)];
      const baseRest = base && pos(base);
      const skirt = chains
        .filter(
          (c) =>
            c.category === "cloth" &&
            /裙|スカート|[qQ][0-9_]/.test(c.rawName) &&
            c.line.length > 2,
        )
        .map((c) => [c.line[0], c.line.at(-1)])
        .filter(([a, b]) => pos(a).y - pos(b).y > 5);
      const braids = chains
        .filter((c) => c.category === "hair")
        .flatMap((c) => {
          const ids = mmd.getChainBoneIndices(c.key).map((i) => bones[i]);
          return ids.filter(
            (b) =>
              !b.children.some((child) => ids.includes(child)) &&
              ids.length > 50,
          );
        });
      const braidRest = braids.map(pos);
      const spread = () =>
        braids.map((b, i) => pos(b).distanceTo(braidRest[i]));
      let tailBase = 0,
        skirtGap = Infinity;
      const cfg = {
        ...DEFAULT_WIND,
        preset: "strong",
        strength: 0.95,
        azimuthDeg,
        pitchDeg: hasVeil ? 15 : 5,
      };
      const restChest = chest.map((b) => b.quaternion.toArray());
      mmd.setWindConfig(cfg);
      const stats = {
        azimuthDeg,
        peak: {},
        ribbon: [],
        stretch: 0,
        legPen: 0,
        resets: 0,
        step: 0,
      };
      let prev = tips.map(pos);
      const maxStep = new Map();
      const timings = [];
      const traces = chains.map(() => []);
      for (let f = 0; f < 3 * fps; f++) {
        const started = performance.now();
        frame();
        if (f >= fps) timings.push(performance.now() - started);
        if (f % Math.max(1, fps / 10) === 0) {
          surface.record(f, new T.Vector3());
          face?.record();
        }
        if (base) tailBase = Math.max(tailBase, pos(base).distanceTo(baseRest));
        for (const [a, b] of skirt)
          skirtGap = Math.min(skirtGap, pos(a).y - pos(b).y);
        const cur = tips.map(pos);
        cur.forEach((p, i) => {
          const d = p.distanceTo(prev[i]);
          const key = tips[i].name;
          if (d > (maxStep.get(key) || 0)) maxStep.set(key, d);
          stats.step = Math.max(stats.step, d);
        });
        prev = cur;
        const sm = mmd.getSpringSummary();
        stats.stretch = Math.max(stats.stretch, sm.maxStretchErr);
        stats.legPen = Math.max(stats.legPen, (sm.maxLegPen * 100) / size.y);
        assert.equal(sm.particleResets, 0);
        assert(sm.maxStretchErr < 1e-10);
        assert.deepEqual(
          chest.map((b) => b.quaternion.toArray()),
          restChest,
          "wind coupling to chest",
        );
        chains.forEach((c, i) => {
          const tip = pos(c.line.at(-1));
          const delta = tip.distanceTo(rest[i].at(-1));
          stats.peak[c.category] = Math.max(stats.peak[c.category] || 0, delta);
          if (
            c.category === "hanging" &&
            f >= fps &&
            f % Math.max(1, fps / 15) === 0
          )
            traces[i].push(c.line.map(pos));
        });
      }
      assert(Number.isFinite(stats.step));
      if (face) {
        stats.face = face.result();
        assert.equal(stats.face.crossed, 0, "new bangs/face depth crossings");
      }
      stats.hair = surface.result().map((x) => x.peak);
      if (tail) {
        stats.tailBase = round(tailBase);
        assert(stats.tailBase < stats.peak.tail * 0.15);
      }
      if (braids.length) stats.braids = spread().map(round);
      if (skirt.length) {
        stats.skirts = skirt.length;
        stats.skirtGap = round(skirtGap);
        assert(skirtGap > 0, "skirt tip crossed its root");
      }
      assert(peak(Object.values(stats.peak)) > 0.1);
      for (const [k, v] of Object.entries(stats.peak)) stats.peak[k] = round(v);
      for (const [i, c] of chains.entries()) {
        if (!traces[i].length) continue;
        const samples = traces[i];
        const reach = samples.map((a) =>
          a.at(-1).clone().sub(a[0]).dot(dir(azimuthDeg)),
        );
        const lift = samples.map((a) => a.at(-1).y - rest[i].at(-1).y);
        const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
        const waves = samples.filter((a) => {
          const bends = a
            .slice(1, -1)
            .map((p, k) => a[k].y + a[k + 2].y - 2 * p.y);
          return peak(bends) > 0.15 && Math.min(...bends) < -0.15;
        }).length;
        const arc = rest[i]
          .slice(1)
          .reduce((s, p, j) => s + p.distanceTo(rest[i][j]), 0);
        if (/pd_3/.test(c.rawName) && hasPairedRibbons) {
          assert(
            mean(reach) > 0.6 * arc && waves > 0,
            "ribbon did not open or bend",
          );
          assert(stats.legPen < 0.1, "leg penetration");
        }
        stats.ribbon.push({
          name: c.rawName,
          n: c.line.length,
          inflectionPct: round((100 * waves) / samples.length),
          arc: round(arc),
          reach: round(mean(reach)),
          lift: round(mean(lift)),
          rangeY: round(peak(lift) - Math.min(...lift)),
        });
        if (process.env.TRACE_WIND && /pd_3/.test(c.rawName))
          console.log(
            c.rawName,
            samples.at(-1).map((v) => v.toArray().map(round)),
          );
      }
      if (process.env.TIMING)
        console.log(
          [...maxStep.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6),
        );
      stats.step = round(stats.step);
      stats.legPen = round(stats.legPen);
      timings.sort((a, b) => a - b);
      stats.cpuMedian = round(timings[Math.floor(timings.length * 0.5)]);
      stats.cpuP95 = round(timings[Math.floor(timings.length * 0.95)]);
      const hold = pose(),
        t = mmd.simulationTime;
      for (const a of [0, 0.5, 1.8]) {
        pivot.rotation.y = a;
        mmd.update(0.05, { ...opts, idle: false }, cam, pivot);
        assert.deepEqual(pose(), hold);
        assert.equal(mmd.simulationTime, t);
      }
      const studio = Object.assign(Object.create(Studio.prototype), {
        p: { idle: false, standPose: true, frontYaw: 0 },
        data: {
          asset: { mmd },
          pivot,
          meshes: [model],
          m: { setLiveHead() {} },
        },
        headCenter: new T.Vector3(),
        headForward: new T.Vector3(),
      });
      const restore = studio.prepareExportPose();
      assert.equal(pivot.rotation.y, 0);
      assert.deepEqual(pose(), hold);
      restore();
      assert.equal(pivot.rotation.y, 1.8);
      assert.deepEqual(pose(), hold);
      frame(1.8);
      const resume = peak(
        tips.map((b, i) =>
          pos(b)
            .applyAxisAngle(new T.Vector3(0, 1, 0), -1.8)
            .distanceTo(prev[i]),
        ),
      );
      stats.resume = round(resume);
      for (let f = 1; f <= fps; f++) frame(1.8 + (Math.PI * f) / fps);
      frame(pivot.rotation.y, 2);
      const spin = mmd.getSpringSummary();
      assert.equal(spin.particleResets, 0);
      assert(spin.maxStretchErr < 1e-10 && pose().every(Number.isFinite));
      assert(
        stats.resume < (6 * 60) / fps && stats.step < (6 * 60) / fps,
        "large step",
      );
      summary.runs.push(stats);
    }
    if (hasPairedRibbons) {
      const ribbons = hangingChains.filter((c) => c.line.length >= 5);
      if (ribbons.length >= 2) {
        const cfg = mmd.getPhysicsConfig();
        function response() {
          mmd.setPhysicsConfig(cfg);
          reset();
          const origin = ribbons.map((c) => pos(c.line.at(-1)));
          mmd.setWindConfig({
            ...DEFAULT_WIND,
            strength: 0.95,
            azimuthDeg: 90,
            space: "model",
          });
          for (let i = 0; i < fps; i++) frame();
          return ribbons.map((c, i) => pos(c.line.at(-1)).distanceTo(origin[i]));
        }
        // 先保留完整场景，检查逐链开关不会同时关闭另一侧。
        const active = response();
        cfg.chains[ribbons[0].key] = { windSens: 0 };
        const coupled = response();
        assert(coupled[0] < active[0] && coupled[1] > 10, "coupled ribbon response");
        summary.coupled = coupled.map(round);
        // 头纱可能被其他受风链推开。单测直接风力时隔离这两种输入，
        // 保留解析碰撞、裙摆接触、重力以及原有的绝对位移阈值。
        cfg.categories.hair.windSens = 0;
        cfg.categories.tail.windSens = 0;
        const shifts = response();
        assert(
          shifts[0] < 0.5 && shifts[1] > 10,
          "single chain sensitivity did not isolate response",
        );
        summary.isolated = shifts.map(round);
        const wind = mmd.getWindConfig();
        mmd.resetPose();
        assert.deepEqual(mmd.getWindConfig(), wind);
      }
    }
    console.log(JSON.stringify(summary));
    mmd.dispose();
  }
  if (process.argv.length > 2)
    console.log("WIND_PASS", process.argv.length - 2);
  else console.log("未指定 PMX，跳过模型测试。");
} finally {
  fs.rmSync(folder, { recursive: true, force: true });
}
