import * as T from "three";
import type { SceneTransform } from "./types";

export const DEFAULT_SCENE_TRANSFORM: Readonly<SceneTransform> = {
  visible: true,
  scale: 1,
  x: 0,
  y: 0,
  z: 0,
  yawDeg: 0,
};

export function sanitizeSceneTransform(
  raw: Partial<SceneTransform> | undefined,
  fallback: SceneTransform = DEFAULT_SCENE_TRANSFORM,
): SceneTransform {
  const num = (v: unknown, def: number, lo: number, hi: number) =>
    typeof v === "number" && Number.isFinite(v)
      ? Math.max(lo, Math.min(hi, v))
      : def;
  return {
    visible: typeof raw?.visible === "boolean" ? raw.visible : fallback.visible,
    scale: num(raw?.scale, fallback.scale, 0.1, 5),
    x: num(raw?.x, fallback.x, -5, 5),
    y: num(raw?.y, fallback.y, -3, 3),
    z: num(raw?.z, fallback.z, -5, 5),
    yawDeg: num(raw?.yawDeg, fallback.yawDeg, -180, 180),
  };
}

/**
 * 归一化背景 3D 场景模型：隐藏内嵌灯光/线/点、按可见三角面计算包围盒、
 * 水平居中并将底部贴齐 y=0；仅在原始尺寸极小或极大时做安全缩放，
 * 确保不会影响人物相机取景或转台旋转中心。
 */
export function normalizeStage(model: T.Object3D) {
  const pivot = new T.Group();
  const inner = new T.Group();
  pivot.add(inner);
  inner.add(model);
  pivot.updateMatrixWorld(true);

  const bounds = new T.Box3();
  const meshes: T.Mesh[] = [];
  let faces = 0;
  let bad = 0;
  const a = new T.Vector3();
  const b = new T.Vector3();
  const c = new T.Vector3();
  const ab = new T.Vector3();
  const ac = new T.Vector3();
  const matrix = new T.Matrix4();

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
    const index = geo.index;
    const start = geo.drawRange.start;
    const end = Math.min(
      index?.count ?? geo.attributes.position.count,
      start + geo.drawRange.count,
    );
    const vertex = (i: number, v: T.Vector3) => {
      o.getVertexPosition(index ? index.getX(i) : i, v);
      v.applyMatrix4(matrix);
    };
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
      for (const r of ranges) {
        for (
          let i = Math.max(start, r.start);
          i + 2 < Math.min(end, r.start + r.count);
          i += 3
        ) {
          vertex(i, a);
          vertex(i + 1, b);
          vertex(i + 2, c);
          const area = ab.subVectors(b, a).cross(ac.subVectors(c, a)).lengthSq();
          if (!Number.isFinite(area) || area <= 0) {
            bad++;
            continue;
          }
          bounds.expandByPoint(a).expandByPoint(b).expandByPoint(c);
          faces++;
        }
      }
    }
  });

  if (!faces) throw Error("场景模型没有可见的有效三角面");
  const size = bounds.getSize(new T.Vector3());
  const center = bounds.getCenter(new T.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z);
  const baseScale = maxDim < 0.5 || maxDim > 30 ? 6.0 / maxDim : 1;
  inner.scale.setScalar(baseScale);
  inner.position.set(
    -center.x * baseScale,
    -bounds.min.y * baseScale,
    -center.z * baseScale,
  );
  pivot.updateMatrixWorld(true);
  return {
    pivot,
    inner,
    meshes,
    size: size.multiplyScalar(baseScale),
    baseScale,
    faces,
    bad,
  };
}
