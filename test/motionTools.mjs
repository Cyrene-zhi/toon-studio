// node test/motionTools.mjs [path/to/model.pmx ...]
// The browser fixture runs the project's real WebGL passes without a server.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright";
import { basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const opts = {
  bundle: true,
  write: false,
  format: "iife",
  globalName: "Test",
  platform: "browser",
};
const compile = async (contents) =>
  (await build({ ...opts, stdin: { resolveDir: root, contents } }))
    .outputFiles[0].text;
const motion = await compile('export {TurnTest} from "./src/core/turnTest"');
const { TurnTest } = new Function(motion + ";return Test")();
for (const fps of [30, 60, 120])
  for (const angle of [Math.PI, -2 * Math.PI]) {
    const t = new TurnTest(0.3, angle, Math.PI);
    for (let i = 0; i < fps / 2; i++) t.advance(1 / fps);
    t.paused = true;
    const a = t.advance(0);
    assert.deepEqual(t.advance(2), a);
    t.paused = false;
    assert.equal(Math.abs(a.omega), Math.PI);
    const end = t.advance(3);
    assert.equal(end.yaw, 0.3 + angle);
    assert.equal(end.omega, 0);
    assert(t.advance(3).finished);
  }
console.log("TURN_TIMING_PASS");
const files = process.argv.slice(2);
if (files.length) {
  const code = await compile(
    'export {Studio,views} from "./src/core/renderer"; export {load} from "./src/core/loader"; export {style} from "./src/core/presets"; export * as T from "three"',
  );
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--enable-gpu", "--use-angle=d3d11"],
  });
  try {
    for (const file of files) {
      const page = await browser.newPage();
      await page.route("**/*", (r) =>
        r.fulfill({
          contentType: "text/html",
          body: '<canvas style="width:480px;height:576px"></canvas><input type=file webkitdirectory hidden>',
        }),
      );
      await page.goto("https://toon-fixture.test/");
      await page.addScriptTag({ content: code });
      await page
        .locator("input")
        .setInputFiles(dirname(file), { timeout: 60000 });
      const stats = await page.evaluate(async (name) => {
        const files = Array.from(document.querySelector("input").files).filter(
          (f) =>
            f.name === name ||
            !/\.(pmx|pmd|obj|fbx|vrm|glb|gltf)$/i.test(f.name),
        );
        const { T, Studio, style, views, load } = window.Test;
        const asset = await load(files);
        const s = new Studio(document.querySelector("canvas"), console.warn);
        s.setAsset(asset);
        s.apply({
          ...style(s.p, "anime_front"),
          standPose: true,
          lookAt: false,
          blink: false,
          idle: false,
        });
        const { pivot, m } = s.data,
          rig = asset.mmd;
        const check = (pass, label) => {
          if (!pass) throw Error(label);
        };
        const points = () =>
          asset.model.skeleton.bones.map((b) => b.position.clone());
        const rot = () =>
          asset.model.skeleton.bones.map((b) => b.quaternion.clone());
        const diff = (a) => Math.max(...rot().map((q, i) => q.angleTo(a[i])));
        const eyeStats = [];
        if (rig.rigSummary.eyes) {
          const rest = rot(),
            pos = points();
          for (const [yaw, pitch] of [
            [0.8, 0],
            [-0.8, 0],
            [0, 0.8],
            [0, -0.8],
          ]) {
            s.setManualEyeGaze(yaw, pitch);
            for (let i = 0; i < 45; i++) rig.stepPausedGaze(1 / 60, pivot);
            check(!rig.gazePending, "gaze convergence");
            const angle = diff(rest);
            check(angle > 0.05 && angle <= 0.221, "eye limit " + angle);
            check(
              points().every((p, i) => p.distanceTo(pos[i]) < 1e-8),
              "eye translated",
            );
            eyeStats.push(+angle.toFixed(3));
          }
          const last = rot();
          s.clearManualEyeGaze();
          rig.stepPausedGaze(1 / 60, pivot);
          check(diff(last) < 0.07, "gaze jumped");
          for (let i = 0; i < 35; i++) rig.stepPausedGaze(1 / 60, pivot);
          check(diff(rest) < 1e-5, "gaze did not recover");
          const l = new T.Vector3(),
            r = l.clone();
          if (rig.getEyePositions(l, r)) {
            const b = s.canvas.getBoundingClientRect();
            l.project(s.camera);
            check(
              s.pickEyes(
                b.left + ((1 + l.x) * b.width) / 2,
                b.top + ((1 - l.y) * b.height) / 2,
              ),
              "eye pick",
            );
          }
        }
        const camera = s.camera.matrixWorld.clone();
        let time = 100;
        const frame = () => {
          cancelAnimationFrame(s.raf);
          s.tick((time += 1000 / 60));
        };
        const draw = s.draw;
        // Advance real physics and the preview clock without submitting redundant draws.
        s.draw = () => {};
        for (const strength of [0, 1]) {
          s.setWindConfig({
            ...rig.getWindConfig(),
            strength,
            azimuthDeg: 182,
            space: "world",
          });
          s.startTurn(180, strength ? -1 : 1, 180);
          for (let i = 0; i < 32; i++) frame();
          s.pauseTurn();
          const frozen = rot(),
            start = pivot.rotation.y,
            elapsed = rig.simulationTime;
          frame();
          frame();
          check(
            start === pivot.rotation.y &&
              elapsed === rig.simulationTime &&
              diff(frozen) < 1e-5,
            "pause drift",
          );
          s.pauseTurn();
          for (let i = 0; i < 52; i++) frame();
          check(
            Math.abs(pivot.rotation.y - (strength ? 0 : Math.PI)) < 1e-6,
            "turn endpoint",
          );
          const end = rot();
          for (let i = 0; i < 18; i++) frame();
          check(diff(end) > 1e-5, "missing secondary follow-through");
          for (let i = 0; i < 170; i++) frame();
          check(
            !s.turn &&
              s.camera.matrixWorld.equals(camera) &&
              rig.getWindConfig().azimuthDeg === 182,
            "camera/wind drift",
          );
          check(rig.getSpringSummary().particleResets === 0, "particle reset");
        }
        let restore, held;
        if (rig.turnRig) {
          // Real studio clock, idle off. Check both direction changes and
          // the camera / pose on either side of a six-view export.
          const startPosition = pivot.position.clone();
          for (const side of [-1, 1]) {
            s.setWindConfig({
              ...rig.getWindConfig(),
              strength: side === 1 ? 1 : 0,
            });
            s.startCharacterTurn(side, "normal");
            for (let i = 0; i < 25; i++) frame();
            s.pauseTurn();
            const frozen = rot(),
              world = pivot.matrixWorld.clone(),
              elapsed = rig.simulationTime;
            frame();
            frame();
            check(
              diff(frozen) < 1e-5 &&
                pivot.matrixWorld.equals(world) &&
                rig.simulationTime === elapsed,
              "step drift on pause",
            );
            const resume = s.prepareExportPose();
            check(diff(frozen) < 1e-5 && !!resume, "export lost mid-step pose");
            resume();
            check(
              pivot.matrixWorld.equals(world),
              "export changed step position",
            );
            s.pauseTurn();
            for (let i = 0; i < 42; i++) frame();
            const settled = rot();
            for (let i = 0; i < 18; i++) frame();
            check(diff(settled) > 1e-5, "turn follow-through");
            for (let i = 0; i < 75; i++) frame();
            check(
              !s.turn &&
                Math.abs(pivot.rotation.y - (side < 0 ? -Math.PI : 0)) < 1e-6,
              "character endpoint",
            );
            check(
              s.camera.matrixWorld.equals(camera) &&
                rig.getWindConfig().azimuthDeg === 182,
              "step moved camera/wind",
            );
          }
          check(pivot.position.distanceTo(startPosition) < 1e-6, "turn drift");
          s.startCharacterTurn(-1, "quick");
          for (let i = 0; i < 16; i++) frame();
          s.pauseTurn();
          s.resetSpin();
          check(
            !s.turn &&
              pivot.position.lengthSq() === 0 &&
              pivot.rotation.y === 0,
            "reset left a step",
          );
          check(
            rig.turnRig.legs.every((l) =>
              l.joints.every(
                (i) => asset.model.skeleton.bones[i].quaternion.w > 0.99999,
              ),
            ),
            "knee not released",
          );
          s.startCharacterTurn(1, "slow");
          for (let i = 0; i < 26; i++) frame();
          s.pauseTurn();
          held = pivot.matrixWorld.clone();
          restore = s.prepareExportPose();
        }
        s.draw = draw;
        s.setCollisionDebug(true);
        s.setPickedPart("cat:hair");
        s.draw();
        const helper = s.collisionVisual;
        check(
          helper.children[0].geometry.drawRange.count > 0 && !helper.parent,
          "wireframe missing/leaked",
        );
        const hashes = [];
        for (const view of Object.keys(views)) {
          const { camera } = s.pose(view);
          const pass = (debug) => {
            s.setPickedPart(debug ? "cat:hair" : null);
            s.setPickedSlot(debug ? 0 : null);
            s.pipeline.render(
              s.scene,
              camera,
              m,
              s.p,
              256,
              256,
              0,
              true,
              undefined,
              debug ? s.windVisual : undefined,
              debug ? helper : undefined,
            );
            const data = new Uint8Array(256 * 256 * 4);
            s.gl.readRenderTargetPixels(
              s.pipeline.output,
              0,
              0,
              256,
              256,
              data,
            );
            return data;
          };
          const before = pass(false),
            after = pass(true);
          check(
            before.some((x) => x > 0) && before.every((x, i) => x === after[i]),
            "export overlay " + view,
          );
          hashes.push(view);
        }
        if (restore) {
          restore();
          check(
            held.equals(pivot.matrixWorld) && s.turn.paused,
            "six-view restore",
          );
        }
        s.destroy();
        return { eyeStats, cleanViews: hashes.length, characterStep: !!held };
      }, basename(file));
      console.log(basename(file), stats);
      await page.close();
    }
  } finally {
    await browser.close();
  }
  console.log("MOTION_TOOLS_PASS", files.length);
}
