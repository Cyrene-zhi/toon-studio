// node test/sway.mjs model1.pmx [model2.pmx ...]
// 同一时间轴扣除待机组。按主权重分组，输出相对网格高度的百分比。
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
const files = process.argv.slice(2),
  report = [];
if (!files.length) throw Error("请提供一个或多个 PMX 模型文件路径");
const tmp = fs.mkdtempSync(path.join(tmpdir(), "toon-sway-"));
try {
  const outfile = path.join(tmp, "rig.mjs");
  await build({
    stdin: {
      contents:
        'export * as T from "three";export {readMmd} from "./src/core/mmd.ts"',
      resolveDir: fileURLToPath(new URL("../", import.meta.url)),
    },
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
  });
  const { T, readMmd } = await import(pathToFileURL(outfile).href);
  for (const file of files) {
    const name = path.basename(file),
      buf = fs.readFileSync(file);
    const { model, mmd } = await readMmd(
      buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length),
      "pmx",
      () => undefined,
      new Set(),
    );
    const pivot = new T.Group();
    pivot.add(model);
    const cam = new T.PerspectiveCamera();
    cam.position.set(0, 1, 4);
    cam.updateMatrixWorld();
    const g = model.geometry;
    g.computeBoundingBox();
    const h = g.boundingBox.getSize(new T.Vector3()).y;
    const skin = g.attributes.skinIndex,
      w = g.attributes.skinWeight,
      cat = model.skeleton.bones.map(
        (_, i) => mmd.pickPhysicsBone(i)?.category,
      );
    const picked = { hair: [], hanging: [], cloth: [] };
    for (let i = 0; i < skin.count; i++) {
      let max = 0,
        id;
      for (let j = 0; j < 4; j++)
        if (w.getComponent(i, j) > max) {
          max = w.getComponent(i, j);
          id = skin.getComponent(i, j);
        }
      if (max >= 0.5 && Object.hasOwn(picked, cat[id])) picked[cat[id]].push(i);
    }
    for (const k in picked) {
      const v = picked[k];
      picked[k] = v.filter((_, i) => i % Math.ceil(v.length / 160) === 0);
    }
    const ids = Object.values(picked).flat();
    if (!ids.length) throw new Error(name + " 没有可测的头发、绸带或衣服权重");
    function play(turn) {
      mmd.resetPose();
      mmd.setTime(0);
      mmd.setSpinActive(true);
      const rows = [];
      for (let i = -59; i <= 216; i++) {
        const u = Math.min(1, Math.max(0, i / 96));
        pivot.rotation.y =
          ((turn * Math.PI) / 3) *
          Math.sin(4 * Math.PI * u) *
          Math.sin(Math.PI * u);
        pivot.updateMatrixWorld(true);
        mmd.update(
          1 / 60,
          {
            idle: true,
            strength: 1,
            blink: false,
            standPose: false,
            lookAt: false,
          },
          cam,
          pivot,
        );
        pivot.updateMatrixWorld(true);
        model.skeleton.update();
        if (i >= 0)
          rows.push(
            ids.map((j) => model.getVertexPosition(j, new T.Vector3())),
          );
      }
      return rows;
    }
    const base = play(0),
      spin = play(1);
    let start = 0;
    for (const k in picked) {
      let y = 0,
        xz = 0,
        late = 0;
      const n = picked[k].length;
      if (!n) continue;
      spin.forEach((row, t) => {
        for (let j = start; j < start + n; j++) {
          const v = row[j].sub(base[t][j]).multiplyScalar(100 / h);
          y += v.y * v.y;
          xz += v.x * v.x + v.z * v.z;
          if (t >= 186) late = Math.max(late, v.length());
        }
      });
      assert(Number.isFinite(xz + y + late), "non-finite vertex");
      report.push({
        name,
        group: k,
        vertices: n,
        rmsY: Math.sqrt(y / (n * spin.length)),
        rmsXZ: Math.sqrt(xz / (n * spin.length)),
        lastHalfSecondMax: late,
      });
      start += n;
    }

    mmd.dispose();
  }
  console.log(JSON.stringify(report, null, 2));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
