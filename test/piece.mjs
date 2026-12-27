// node test/piece.mjs [model.pmx ...]  无需浏览器，沿真实蒙皮面投射相机射线。
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "toon-piece-"));
try {
  const outfile = path.join(dir, "picker.mjs");
  await build({
    stdin: {
      contents: `export * as T from "three";
      export * from "./src/core/pieceSelection.ts";
      export { readMmd } from "./src/core/mmd.ts";
      export { Studio } from "./src/core/renderer.ts";
      export { normalize } from "./src/core/normalize.ts";
      export { materials } from "./src/core/toonMaterial.ts";
      export { defaults } from "./src/core/presets.ts";`,
      resolveDir: fileURLToPath(new URL("../", import.meta.url)),
    },
    platform: "node",
    format: "esm",
    bundle: true,
    outfile,
  });
  const {
    T,
    pieceAt,
    selectPiece,
    PiecePreview,
    normalize,
    Studio,
    readMmd,
    materials,
    defaults,
  } = await import(pathToFileURL(outfile).href);

  // 首两面 UV 断开但共边，第三面只共一个点，第四面与第二面共边但不同材质。
  const geo = new T.BufferGeometry();
  geo.setAttribute(
    "position",
    new T.Float32BufferAttribute(
      [
        0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 1, 1, 0, 2, 1, 0,
        1, 2, 0, 1, 0, 0, 2, 0, 0, 1, 1, 0,
      ],
      3,
    ),
  );
  geo.addGroup(0, 9, 0);
  geo.addGroup(9, 3, 1);
  const mesh = new T.Mesh(geo, [
    new T.MeshStandardMaterial(),
    new T.MeshStandardMaterial(),
  ]);
  const at = (faceIndex) => pieceAt({ object: mesh, faceIndex });
  assert.deepEqual(at(0).faces, [0, 1]);
  assert.equal(at(0), at(1));
  assert.equal(at(2).number, 2);
  assert.equal(at(2).total, 2);
  assert.deepEqual(at(2).faces, [2]);
  assert.deepEqual(at(3).faces, [3]);
  assert.deepEqual(selectPiece([at(0)], at(2), false), [at(2)]);
  const two = selectPiece([at(0)], at(2), true);
  assert.deepEqual(selectPiece(two, at(1), true), [at(2)]);
  assert.equal(two.length, 2);
  assert.equal(at(4), undefined);
  console.log(
    "UV seams, corner contact, material boundary and multi-select OK",
  );

  function verifyPreview(mesh, a, b) {
    const g = mesh.geometry,
      before = g.groups,
      mats = mesh.material;
    const index = g.index,
      offset = mats.length;
    const preview = new PiecePreview([a], false);
    mesh.material = mats.slice();
    preview.begin();
    const selected = g.groups.filter((group) => group.materialIndex >= offset);
    assert.equal(
      selected.reduce((n, g) => n + g.count, 0),
      a.faces.length * 3,
    );
    assert.equal(
      g.groups.reduce((n, g) => n + g.count, 0),
      before.reduce((n, g) => n + g.count, 0),
    );
    assert(
      !selected.some(
        (g) => g.start <= b.faces[0] * 3 && b.faces[0] * 3 < g.start + g.count,
      ),
    );
    const shader = { ...T.ShaderLib.standard, uniforms: {} };
    mesh.material[offset + a.slot].onBeforeCompile(shader, {});
    assert(shader.fragmentShader.includes("vec3(.015,1.,.74)"));
    preview.afterColor();
    assert.equal(g.groups, before);
    mesh.material = mats;
    preview.isolated = true;
    preview.begin();
    assert.equal(
      g.groups.reduce((n, g) => n + g.count, 0),
      a.faces.length * 3,
    );
    assert(preview.includes({ object: mesh, faceIndex: a.faces[0] }));
    assert(!preview.includes({ object: mesh, faceIndex: b.faces[0] }));
    preview.afterColor();
    preview.restore();
    preview.dispose();
    assert.equal(g.groups, before);
    assert.equal(g.index, index);
    assert.equal(mesh.material, mats);
  }
  verifyPreview(mesh, at(0), at(2));

  for (const file of process.argv.slice(2)) {
    const buf = fs.readFileSync(file);
    const { model, mmd } = await readMmd(
      buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length),
      "pmx",
      () => undefined,
      new Set(),
    );
    const { pivot, meshes } = normalize(model);
    const m = materials(meshes, [], false);
    m.update(defaults);
    const camera = new T.PerspectiveCamera(28, 1, 0.01, 100);
    const studio = Object.assign(Object.create(Studio.prototype), {
      camera,
      data: { asset: { mmd }, meshes },
      canvas: {
        getBoundingClientRect: () => ({
          width: 100,
          height: 100,
          left: 0,
          top: 0,
        }),
      },
    });
    pivot.rotation.y = 0.22;
    pivot.updateMatrixWorld(true);
    mmd.update(
      1 / 60,
      { idle: true, standPose: true, lookAt: false, strength: 0, blink: false },
      camera,
      pivot,
    );
    pivot.updateMatrixWorld(true);
    const geo = model.geometry;
    let passed = 0;
    for (const g of geo.groups) {
      const slot = g.materialIndex;
      const name = m.reports[slot].name;
      if (!/^(头饰|裙饰|发饰叶|髮饰|裙链|环饰|小飘带|挂饰|带)$/.test(name)) continue;
      const pieces = new Set();
      for (
        let faceIndex = g.start / 3;
        faceIndex < (g.start + g.count) / 3;
        faceIndex++
      )
        pieces.add(pieceAt({ object: model, faceIndex }));
      const visible = [];
      let cycled = 0;
      for (const part of [...pieces].sort(
        (a, b) => b.faces.length - a.faces.length,
      )) {
        const f = part.faces[Math.floor(part.faces.length / 2)];
        const point = new T.Vector3();
        for (let i = 0; i < 3; i++)
          point.add(
            model.localToWorld(
              model.getVertexPosition(
                geo.index.getX(f * 3 + i),
                new T.Vector3(),
              ),
            ),
          );
        point.divideScalar(3);
        for (const yaw of [0, Math.PI, Math.PI / 2, -Math.PI / 2]) {
          camera.position
            .set(4 * Math.sin(yaw), 0.1, 4 * Math.cos(yaw))
            .add(point);
          camera.lookAt(point);
          camera.updateMatrixWorld();
          const first = studio.pickPiece(50, 50);
          let found = first;
          for (let step = 0; found && found !== part && step < 6; step++) {
            found = studio.pickPiece(50, 50, found);
            if (found === first) break;
          }
          if (found === part) {
            if (found !== first) cycled++;
            visible.push(found);
            break;
          }
        }
        if (visible.length === 2) break;
      }
      if (visible.length === 2) {
        verifyPreview(model, ...visible);
        passed++;
      }
      console.log(
        path.basename(file),
        name,
        pieces.size,
        "islands; ray hits",
        visible.map((p) => p.faces.length),
        "/",
        g.count / 3,
        "cycled",
        cycled,
      );
    }
    assert(passed > 0, "未找到能从外部独立点中的同材质饰件");
    m.dispose();
    mmd.dispose();
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
