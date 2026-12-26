import * as T from "three";
export function normalize(model: T.Object3D) {
  const pivot = new T.Group(),
    inner = new T.Group();
  pivot.add(inner);
  inner.add(model);
  pivot.updateMatrixWorld(true);
  const bounds = new T.Box3(),
    meshes: T.Mesh[] = [];
  let faces = 0,
    bad = 0;
  const a = new T.Vector3(),
    b = a.clone(),
    c = a.clone(),
    ab = a.clone(),
    ac = a.clone(),
    matrix = new T.Matrix4();
  model.traverseVisible((o) => {
    if (
      (o as T.Light).isLight ||
      (o as T.Line).isLine ||
      (o as T.Points).isPoints
    ) {
      o.visible = false;
      return;
    }
    if (!(o instanceof T.Mesh)) return;
    const geo = o.geometry;
    if (!geo.attributes.position) return;
    if (!geo.attributes.normal) geo.computeVertexNormals();
    if (o instanceof T.SkinnedMesh) o.skeleton.update();
    o.frustumCulled = false;
    meshes.push(o);
    // 只将可见三角面实际引用的顶点计入范围，避免孤立边拉偏构图。
    const index = geo.index,
      start = geo.drawRange.start,
      end = Math.min(
        index?.count ?? geo.attributes.position.count,
        start + geo.drawRange.count,
      );
    function vertex(i: number, v: T.Vector3) {
      (o as T.Mesh).getVertexPosition(index ? index.getX(i) : i, v);
      v.applyMatrix4(matrix);
    }
    const ranges = Array.isArray(o.material)
      ? geo.groups.filter(
          (g: T.GeometryGroup) => o.material[g.materialIndex ?? 0]?.visible,
        )
      : o.material.visible
        ? [{ start, count: end - start }]
        : [];
    for (let j = 0; j < (o instanceof T.InstancedMesh ? o.count : 1); j++) {
      if (o instanceof T.InstancedMesh) {
        o.getMatrixAt(j, matrix);
        matrix.premultiply(o.matrixWorld);
      } else matrix.copy(o.matrixWorld);
      for (const r of ranges)
        for (
          let i = Math.max(start, r.start);
          i + 2 < Math.min(end, r.start + r.count);
          i += 3
        ) {
          vertex(i, a);
          vertex(i + 1, b);
          vertex(i + 2, c);
          const area = ab
            .subVectors(b, a)
            .cross(ac.subVectors(c, a))
            .lengthSq();
          if (!Number.isFinite(area) || area <= 0) {
            bad++;
            continue;
          }
          bounds.expandByPoint(a).expandByPoint(b).expandByPoint(c);
          faces++;
        }
    }
  });
  if (!faces) throw Error("没有可见的有效三角面");
  const size = bounds.getSize(new T.Vector3()),
    center = bounds.getCenter(new T.Vector3());
  const scale = 1.8 / (size.y || Math.max(size.x, size.z));
  inner.scale.setScalar(scale);
  inner.position.set(
    -center.x * scale,
    -bounds.min.y * scale,
    -center.z * scale,
  );
  pivot.updateMatrixWorld(true);
  return { pivot, meshes, size: size.multiplyScalar(scale), faces, bad };
}
