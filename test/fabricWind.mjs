// node test/fabricWind.mjs <model.pmx> ...  [FPS=60 ANGLES=90,182]
// Compare actual bone positions to the same standing pose without wind.
// Each measurement is a percentage of the normalized model height.
import { build } from "esbuild";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const folder = mkdtempSync(join(tmpdir(), "toon-contact-"));
const fps = Number(process.env.FPS || 60);
const directions = (process.env.ANGLES || "90,182").split(",").map(Number);
const root = fileURLToPath(new URL("../", import.meta.url));
const outfile = join(folder, "bundle.mjs");
try {
  await build({
    stdin: {
      resolveDir: root,
      contents: `export * as T from "three";
      export {readMmd} from "./src/core/mmd.ts";
      export {normalize} from "./src/core/normalize.ts";
      export {DEFAULT_WIND} from "./src/core/physicsConfig.ts";`,
    },
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
  });
  const { T, readMmd, normalize, DEFAULT_WIND } = await import(
    pathToFileURL(outfile).href
  );
  for (const file of process.argv.slice(2)) {
    const bytes = readFileSync(file);
    const { model, mmd } = await readMmd(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
      "pmx",
      () => undefined,
      new Set(),
    );
    const { pivot, size } = normalize(model);
    const camera = new T.PerspectiveCamera();
    const opts = {
      idle: true,
      standPose: true,
      strength: 0,
      lookAt: false,
      blink: false,
    };
    const step = (a = 0) => {
      pivot.rotation.y = a;
      pivot.updateMatrixWorld(true);
      mmd.update(1 / fps, opts, camera, pivot);
    };

    const bones = model.skeleton.bones,
      groups = { skirt: [], ribbon: [] };
    for (const c of mmd.getPhysicsParts().chains) {
      const list =
        c.category === "hanging"
          ? groups.ribbon
          : c.category === "cloth" &&
              /裙|skirt|スカート|hem|[qQ]_?\d/i.test(c.rawName)
            ? groups.skirt
            : null;
      if (!list) continue;
      const chain = new Set(
        mmd.getChainBoneIndices(c.key).map((i) => bones[i]),
      );
      let longest = [];
      for (const bone of chain) {
        const path = [];
        for (let b = bone; chain.has(b); b = b.parent) path.unshift(b);
        if (path.length > longest.length) longest = path;
      }
      if (longest.length >= 4)
        list.push([longest[0], longest[1], longest.at(-1)]);
    }
    const pos = (b) =>
      b.getWorldPosition(new T.Vector3()).multiplyScalar(100 / size.y);
    const stats = { file: basename(file), fps, runs: [] };
    const rnd = (v) => +v.toFixed(3);
    for (const angle of directions) {
      mmd.resetPose();
      mmd.setWindConfig(DEFAULT_WIND);
      for (let i = 0; i < fps * 2; i++) step();
      const keys = Object.keys(groups).filter((k) => groups[k].length);
      const tracks = keys.map((k) =>
        groups[k].map(([base, near, tip]) => ({
          base,
          near,
          tip,
          a: pos(base),
          b: pos(near),
          c: pos(tip),
          prev: pos(tip),
        })),
      );
      const run = { angle };
      for (const k of keys)
        run[k] = {
          n: groups[k].length,
          root: 0,
          near: 0,
          lift: 0,
          tip: 0,
          stopStep: 0,
          series: [],
        };
      mmd.setWindConfig({ ...DEFAULT_WIND, strength: 1, azimuthDeg: angle });
      for (let i = -2 * fps; i <= fps * 3; i++) {
        if (i === 0) {
          mmd.setWindConfig(DEFAULT_WIND);
          assert(mmd.windReleasing && mmd.getWindConfig().strength === 0);
          const t = mmd.simulationTime,
            before = bones.map((b) => b.quaternion.clone());
          mmd.update(1 / fps, { ...opts, idle: false }, camera, pivot);
          assert.equal(mmd.simulationTime, t);
          assert(bones.every((b, j) => b.quaternion.angleTo(before[j]) < 1e-6));
        }
        step();
        const sm = mmd.getSpringSummary();
        assert(sm.maxStretchErr < 1e-9 && !sm.particleResets);
        keys.forEach((k, j) => {
          const r = run[k];
          let motion = 0;
          for (const p of tracks[j]) {
            const v = pos(p.tip);
            motion += v.distanceTo(p.c) / r.n;
            if (i < 0) {
              r.root = Math.max(r.root, pos(p.base).distanceTo(p.a));
              r.near = Math.max(r.near, pos(p.near).distanceTo(p.b));
              r.lift = Math.max(r.lift, v.y - p.c.y);
              r.tip = Math.max(r.tip, v.distanceTo(p.c));
            } else {
              if ((v.distanceTo(p.prev) * fps) / 60 > r.stopStep)
                r.worst = [p.tip.name, rnd(i / fps)];
              r.stopStep = Math.max(
                r.stopStep,
                (v.distanceTo(p.prev) * fps) / 60,
              );
            }
            p.prev.copy(v);
          }
          if (i === -1 || (i >= 0 && i % Math.round(fps / 5) === 0))
            r.series.push(rnd(motion));
        });
      }
      for (const k of keys) {
        const r = run[k];
        for (const field of ["root", "near", "lift", "tip", "stopStep"])
          r[field] = rnd(r[field]);
        assert(r.root < 0.01 && Number.isFinite(r.stopStep));
        assert(r.stopStep < 6, k + " snapped on release");
        if (r.tip > 1 && k === "skirt")
          assert(r.near < r.tip * 0.5, "waist moved with hem");
        if (r.series[0] > 1) {
          assert(
            r.series[2] > r.series[0] * 0.4,
            k + " lost pressure instantly",
          );
          assert(
            r.series.at(-1) < Math.max(0.6, r.series[0] * 0.1),
            k + " failed to settle",
          );
        }
      }
      assert(!mmd.windReleasing, "pressure remained after settling");
      stats.runs.push(run);
    }
    mmd.setWindConfig({ ...DEFAULT_WIND, strength: 0.5 });
    step();
    mmd.setWindConfig(DEFAULT_WIND);
    mmd.resetPose();
    assert(!mmd.windReleasing);
    console.log(JSON.stringify(stats));
    mmd.dispose();
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
