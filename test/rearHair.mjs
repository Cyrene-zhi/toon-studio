// node test/rearHair.mjs <model.pmx> ...  [FPS=60 ANGLES=182 POWERS=0.5,1 STRIDE=1 IDLE=0 STRICT=1]
// SHOULDER=1 reports absolute intersections even at rest, with live idle motion.
// TURN=180 or 360 uses the workbench turn profile, SPEED=180 (degrees/s).
// Intersections of skinned hair edges with arm/hand triangles, independent
// of camera and solver proxies. Counts include bind contacts separately.
import { build } from "esbuild";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

assert(process.argv.length > 2, "Pass at least one PMX model path");
const shoulders = process.env.SHOULDER === "1";
const turns = (process.env.TURN || "0").split(",").map(Number);
const speed = Number(process.env.SPEED || 180);
const seconds = Number(process.env.SECONDS || (shoulders ? 6 : 2.5));
const strict = process.env.STRICT === "1";
assert(
  turns.every(Number.isFinite) &&
    seconds > 0 &&
    Number.isFinite(seconds) &&
    speed > 0 &&
    Number.isFinite(speed),
);
const folder = mkdtempSync(join(tmpdir(), "toon-contact-"));
const fps = Number(process.env.FPS || 60);
const directions = (process.env.ANGLES || "182").split(",").map(Number);
const root = fileURLToPath(new URL("../", import.meta.url));
const outfile = join(folder, "bundle.mjs");
try {
  await build({
    stdin: {
      resolveDir: root,
      contents: `export * as T from "three";
      export {readMmd} from "./src/core/mmd.ts";
      export {normalize} from "./src/core/normalize.ts";
      export {TurnTest} from "./src/core/turnTest.ts";
      export {DEFAULT_WIND} from "./src/core/physicsConfig.ts";`,
    },
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
  });
  const { T, readMmd, normalize, DEFAULT_WIND, TurnTest } = await import(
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
    const { pivot } = normalize(model);
    const camera = new T.PerspectiveCamera();
    const opts = {
      idle: true,
      standPose: true,
      strength: Number(process.env.IDLE ?? (shoulders ? 1 : 0)),
      lookAt: false,
      blink: false,
    };
    const step = (a = 0, omega = 0) => {
      mmd.setSpinOmega(omega);
      mmd.setSpinActive(Math.abs(omega) > 0.05);
      pivot.rotation.y = a;
      pivot.updateMatrixWorld(true);
      mmd.update(1 / fps, opts, camera, pivot);
    };
    const hair = new Set(mmd.getCategoryBoneIndices("hair"));
    const report = {
      file: basename(file),
      fps,
      idle: opts.strength,
      bones: hair.size,
    };
    if (!hair.size) {
      report.skipped = "no dynamic hair";
      if (strict) process.exitCode = 1;
      mmd.setWindConfig({ ...DEFAULT_WIND, strength: 0.95 });
      step();
      step(0.02);
      assert(
        model.skeleton.bones.every((b) =>
          b.matrixWorld.elements.every(Number.isFinite),
        ),
      );
      console.log(JSON.stringify(report));
      mmd.dispose();
      continue;
    }
    const { skinIndex, skinWeight } = model.geometry.attributes;
    const point = new T.Vector3(),
      index = model.geometry.index;
    const vertices = new Map(),
      segments = [],
      tris = [];
    const ids = new Set();
    const boneOf = (vi) => {
      let best = 0,
        bi = -1;
      for (let i = 0; i < 4; i++) {
        const weight = skinWeight.getComponent(vi, i),
          bone = skinIndex.getComponent(vi, i);
        if (hair.has(bone) && weight > best) {
          bi = bone;
          best = weight;
        }
      }
      return best >= 0.05 ? bi : -1;
    };
    function vertex(i) {
      if (!vertices.has(i)) vertices.set(i, new T.Vector3());
      return vertices.get(i);
    }
    for (const g of model.geometry.groups) {
      const mat = model.material[g.materialIndex].name;
      const isHair =
        /髪|髮|发|hair|辫/i.test(mat) && !/[饰飾带帶纱紗]/.test(mat);
      for (let f = g.start; f < g.start + g.count; f += 3) {
        const a = index.getX(f),
          b = index.getX(f + 1),
          c = index.getX(f + 2);
        if (isHair) {
          for (const [i, j] of [
            [a, b],
            [b, c],
            [c, a],
          ]) {
            const id = Math.min(i, j) * skinIndex.count + Math.max(i, j);
            if (ids.has(id)) continue;
            ids.add(id);
            let bone = boneOf(i);
            if (bone < 0) bone = boneOf(j);
            if (bone >= 0) segments.push({ a: vertex(i), b: vertex(j), bone });
          }
        } else if (boneOf(a) < 0 && boneOf(b) < 0 && boneOf(c) < 0) {
          const weights = new Map();
          for (const id of [a, b, c])
            for (let j = 0; j < 4; j++) {
              const bone = skinIndex.getComponent(id, j);
              weights.set(
                bone,
                (weights.get(bone) || 0) + skinWeight.getComponent(id, j),
              );
            }
          const target =
            model.skeleton.bones[[...weights].sort((a, b) => b[1] - a[1])[0][0]]
              .name;
          const label = target
            .normalize("NFKC")
            .toLowerCase()
            .replace(/[\s_.-]/g, "");
          if (
            shoulders
              ? !/(?:肩|clavicle|shoulder|upperarm|^[左右]腕$)/.test(label)
              : !/^(?:左|右)(?:肩|腕|肘|ひじ|手首|手捩|手指|親指|人指|中指|薬指|小指|食指|拇指)|^(?:left|right)?(?:shoulder|upperarm|arm|elbow|lowerarm|forearm|wrist|hand|thumb|index|middle|pinky|ring)/.test(
                  label,
                )
          )
            continue;
          tris.push({ a: vertex(a), b: vertex(b), c: vertex(c), mat, target });
        }
      }
    }
    report.edges = segments.length;
    report.triangles = tris.length;
    assert(
      segments.length && tris.length,
      report.file + " unrecognized material",
    );
    function skin() {
      for (const [i, v] of vertices) model.getVertexPosition(i, v);
    }
    // Refit triangle bounds after skinning. An edge must actually cross a triangle;
    // overlap in the camera projection alone does not count.
    function tree(list) {
      const node = { box: new T.Box3() };
      if (list.length <= 10) node.list = list;
      else {
        const bounds = new T.Box3();
        for (const t of list) bounds.expandByPoint(t.a);
        const s = bounds.getSize(new T.Vector3());
        const k = s.x > s.y && s.x > s.z ? "x" : s.z > s.y ? "z" : "y";
        list.sort((a, b) => a.a[k] - b.a[k]);
        const mid = list.length >> 1;
        node.l = tree(list.slice(0, mid));
        node.r = tree(list.slice(mid));
      }
      return node;
    }
    function update(node) {
      const box = node.box.makeEmpty();
      if (node.list)
        for (const t of node.list)
          box.expandByPoint(t.a).expandByPoint(t.b).expandByPoint(t.c);
      else box.union(update(node.l)).union(update(node.r));
      return box;
    }
    const ray = new T.Ray(),
      box = new T.Box3();
    function hit(node, length) {
      if (!node.box.intersectsBox(box)) return;
      if (!node.list) return hit(node.l, length) || hit(node.r, length);
      for (const tri of node.list) {
        if (ray.intersectTriangle(tri.a, tri.b, tri.c, false, point)) {
          const d = point.distanceTo(ray.origin);
          if (d > 1e-6 && d < length - 1e-6) return tri;
        }
      }
    }
    function reset() {
      mmd.resetPose();
      mmd.setWindConfig(DEFAULT_WIND);
      for (let f = 0; f < fps; f++) step();
    }
    reset();
    skin();
    const bvh = tree(tris);
    function record() {
      skin();
      update(bvh);
      const contacts = new Map();
      for (let i = 0; i < segments.length; i++) {
        const { a, b, bone } = segments[i];
        box.makeEmpty().expandByPoint(a).expandByPoint(b);
        ray.origin.copy(a);
        ray.direction.subVectors(b, a);
        const len = ray.direction.length();
        if (len < 1e-7) continue;
        ray.direction.divideScalar(len);
        const tri = hit(bvh, len);
        if (tri)
          contacts.set(
            i,
            model.skeleton.bones[bone].name +
              " / " +
              tri.target +
              " / " +
              tri.mat,
          );
      }
      return contacts;
    }
    // Guard the neutral wrist relative to its own forearm, independent of
    // camera angle, arm spread, character scale and the finger curl.
    if (shoulders) {
      report.wrists = {};
      for (const side of ["左", "右"]) {
        const lookup = (re) =>
          model.skeleton.bones.find(
            (b) =>
              b.name.startsWith(side) &&
              re.test(b.name.slice(1).normalize("NFKC")),
          );
        const [elbow, wrist, middle, index, little] = [
          /^(?:ひじ|肘)$/,
          /^手首$/,
          /^中指1$/,
          /^(?:人指|人差し?指|食指)1$/,
          /^小指1$/,
        ].map(lookup);
        if (!elbow || !wrist || !middle || !index || !little) continue;
        const joint = wrist.getWorldPosition(new T.Vector3());
        const aim = middle.getWorldPosition(new T.Vector3()).sub(joint);
        const lower = joint.sub(elbow.getWorldPosition(new T.Vector3()));
        const degrees = T.MathUtils.radToDeg(lower.angleTo(aim));
        report.wrists[side] = +degrees.toFixed(2);
        if (strict)
          assert(
            degrees < 10,
            report.file + " unexpected wrist bend " + side + " " + degrees,
          );
      }
    }
    const rest = record();
    report.shoulders = shoulders;
    report.initial = [...new Set(rest.values())].slice(0, 6);
    report.rest = rest.size;
    report.runs = [];
    const stride = Number(process.env.STRIDE || 1);
    assert(Number.isInteger(stride) && stride > 0 && fps > 0);
    for (const turn of turns)
      for (const angle of directions)
        for (const strength of (process.env.POWERS || "0.5,1")
          .split(",")
          .map(Number)) {
          assert(Number.isFinite(angle) && strength >= 0 && strength <= 1);
          reset();
          mmd.setWindConfig({
            ...DEFAULT_WIND,
            preset: "strong",
            strength,
            azimuthDeg: angle,
            pitchDeg: Number(process.env.PITCH || 5),
          });
          const run = {
            angle,
            turn,
            speed,
            strength,
            frames: 0,
            affected: 0,
            peak: 0,
            edges: 0,
            first: null,
          };
          const counts = new Map();
          const motion = turn
            ? new TurnTest(0, (turn * Math.PI) / 180, (speed * Math.PI) / 180)
            : null;
          for (let f = 1; f <= fps * seconds; f++) {
            const pose = motion?.advance(1 / fps);
            step(pose?.yaw, pose?.omega);
            if (f % stride) continue;
            run.frames++;
            let n = 0;
            for (const [i, key] of record()) {
              if (!shoulders && rest.get(i) === key) continue;
              counts.set(key, (counts.get(key) || 0) + 1);
              n++;
            }
            if (n) {
              run.affected++;
              run.first ??= f;
            }
            run.peak = Math.max(run.peak, n);
            run.edges += n;
          }
          assert(run.frames > 0, "No frames tested");
          run.top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 5);
          report.runs.push(run);
          assert.equal(mmd.getSpringSummary().particleResets, 0);
        }
    assert(
      model.skeleton.bones.every((b) =>
        b.matrixWorld.elements.every(Number.isFinite),
      ),
    );
    console.log(JSON.stringify(report));
    if (
      strict &&
      ((shoulders && report.rest) || report.runs.some((run) => run.affected))
    )
      process.exitCode = 1;
    mmd.dispose();
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
