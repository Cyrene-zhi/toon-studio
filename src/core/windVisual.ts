import * as T from "three";
import {
  gustAt,
  gustPhase,
  windDirection,
  windSpeed,
  WIND_EPS,
} from "./windField";
import type { WindConfig } from "./types";

const count = 20;
const steps = 6;
const teal = new T.Color("#119eaa");

// 预览物件只在主颜色通道临时入场，线段共用一份动态顶点缓冲。
export class WindVisual extends T.Group {
  private positions = new T.BufferAttribute(
    new Float32Array(count * steps * 6),
    3,
  ).setUsage(T.DynamicDrawUsage);
  private lines = new T.LineSegments(
    new T.BufferGeometry(),
    new T.LineBasicMaterial({
      transparent: true,
      vertexColors: true,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  private arrow: T.Mesh<T.ExtrudeGeometry, T.MeshBasicMaterial>;
  private direction = new T.Vector3();
  private side = new T.Vector3();
  private root = new T.Quaternion();
  private point = new T.Vector3();
  private time = 0;
  private travel = new Float32Array(count);
  constructor() {
    super();
    this.name = "WindVisual";
    const shape = new T.Shape();
    shape.moveTo(-0.044, 0);
    shape.lineTo(0.044, 0);
    shape.lineTo(0.044, 0.65);
    shape.lineTo(0.16, 0.58);
    shape.lineTo(0, 1);
    shape.lineTo(-0.16, 0.58);
    shape.lineTo(-0.044, 0.65);
    shape.closePath();
    this.arrow = new T.Mesh(
      new T.ExtrudeGeometry(shape, {
        depth: 0.022,
        bevelEnabled: false,
      }).rotateX(-Math.PI / 2),
      new T.MeshBasicMaterial({
        color: teal,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    const colors = new T.BufferAttribute(
      new Float32Array(count * steps * 8),
      4,
    );
    for (let i = 0; i < count; i++) {
      this.travel[i] = (i * 0.618034) % 1;
      for (let j = 0; j < steps * 2; j++) {
        const u = Math.ceil(j / 2) / steps;
        colors.setXYZW(
          i * steps * 2 + j,
          teal.r,
          teal.g,
          teal.b,
          Math.sin(Math.PI * u) * u * 1.3,
        );
      }
    }
    this.lines.geometry.setAttribute("position", this.positions);
    this.lines.geometry.setAttribute("color", colors);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = this.arrow.renderOrder = 10;
    this.add(this.lines, this.arrow);
  }

  update(
    cfg: WindConfig,
    pivot: T.Object3D,
    h: number,
    height: number,
    time: number,
  ) {
    this.visible = cfg.showVisual && cfg.strength > WIND_EPS;
    if (!this.visible) return;
    const dt = T.MathUtils.clamp(time - this.time, 0, 0.05);
    this.time = time;
    const d = windDirection(
      this.direction,
      cfg,
      pivot.getWorldQuaternion(this.root),
    );
    this.side.set(-d.z, 0, d.x).normalize();
    const w = cfg.strength;
    const length = height * (0.12 + 0.13 * w);
    this.arrow.scale.setScalar(length);
    this.arrow.rotation.y = Math.atan2(-d.x, -d.z);
    // 箭头从来风侧指向脚底圆周，保留脚边的空隙。
    this.arrow.position.set(-d.x, 0, -d.z).setLength(height * 0.14 + length);
    this.arrow.position.y = 0.008 * height;
    this.arrow.material.opacity = 0.38 + 0.52 * w;
    this.lines.material.opacity = 0.28 + 0.46 * w;
    const speed = windSpeed(h, w);
    const span = height * 1.45;
    for (let i = 0; i < count; i++) {
      const y = height * (0.08 + ((i * 0.3723) % 1) * 0.86);
      const x = height * (((i * 0.75487) % 1) - 0.5) * 0.93;
      const z = (this.travel[i] - 0.5) * span;
      const advect = gustAt(
        gustPhase(z + y * d.y, h, time - dt, w),
        cfg.gustiness,
      );
      this.travel[i] = (this.travel[i] + (dt * speed * advect) / span) % 1;
      const run = (this.travel[i] - 0.5) * span;
      const phase = gustPhase(run + y * d.y, h, time, w);
      const gust = gustAt(phase, cfg.gustiness);
      const trail = height * (0.07 + w * 0.14) * gust;
      for (let j = 0; j < steps * 2; j++) {
        const u = Math.ceil(j / 2) / steps;
        const wave =
          Math.sin(phase * 2.18 + i + u * 2.5) * cfg.gustiness * h * 0.006;
        const p = this.point
          .copy(d)
          .multiplyScalar(run + (u - 1) * trail)
          .addScaledVector(this.side, x + wave);
        this.positions.setXYZ(i * steps * 2 + j, p.x, p.y + y, p.z);
      }
    }
    this.positions.needsUpdate = true;
  }

  dispose() {
    this.removeFromParent();
    this.arrow.geometry.dispose();
    this.arrow.material.dispose();
    this.lines.geometry.dispose();
    this.lines.material.dispose();
  }
}
