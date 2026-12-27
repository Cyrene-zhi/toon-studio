import * as T from "three";
import { windDirection } from "./windField";
import type { MmdMotionController } from "./mmdMotion";
import type { WindConfig } from "./types";

// One dynamic line buffer, never attached to the model or any export camera.
export class CollisionVisual extends T.Group {
  private points = new T.BufferAttribute(
    new Float32Array(4096 * 3),
    3,
  ).setUsage(T.DynamicDrawUsage);
  private colors = new T.BufferAttribute(
    new Float32Array(4096 * 3),
    3,
  ).setUsage(T.DynamicDrawUsage);
  private geometry = new T.BufferGeometry()
    .setAttribute("position", this.points)
    .setAttribute("color", this.colors);
  private material = new T.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.82,
    depthTest: false,
    depthWrite: false,
  });
  private cursor = 0;
  private q = new T.Quaternion();
  private axis = new T.Vector3();
  private color = new T.Color();
  private a = new T.Vector3();
  private b = new T.Vector3();
  private c = new T.Vector3();
  private d = new T.Vector3();
  constructor() {
    super();
    const lines = new T.LineSegments(this.geometry, this.material);
    lines.frustumCulled = false;
    lines.renderOrder = 10000;
    this.add(lines);
  }
  private line(a: T.Vector3, b: T.Vector3) {
    this.points.setXYZ(this.cursor, a.x, a.y, a.z);
    this.points.setXYZ(this.cursor + 1, b.x, b.y, b.z);
    this.colors.setXYZ(this.cursor++, this.color.r, this.color.g, this.color.b);
    this.colors.setXYZ(this.cursor++, this.color.r, this.color.g, this.color.b);
  }
  capsule(a: T.Vector3, b: T.Vector3, r: number) {
    this.color.setHex(0x13dbf8);
    this.axis.subVectors(b, a);
    if (this.axis.lengthSq() > 1e-12)
      this.q.setFromUnitVectors(this.up, this.axis.normalize());
    else this.q.identity();
    for (let j = 0; j < 3; j++) {
      for (let i = 0; i <= 24; i++) {
        const t = (i * Math.PI) / 12,
          x = r * Math.cos(t),
          z = r * Math.sin(t);
        const p = this.a;
        if (j === 0) p.set(x, 0, z);
        else if (j === 1) p.set(x, z, 0);
        else p.set(0, z, x);
        p.applyQuaternion(this.q);
        this.c.copy(p).add(a);
        this.d.copy(p).add(b);
        if (j === 0) {
          if (i > 0) {
            this.line(this.b, this.c);
            this.line(this.axis, this.d);
          }
          if (i % 6 === 0) this.line(this.c, this.d);
        } else if (i > 0)
          this.line(i <= 12 ? this.axis : this.b, i <= 12 ? this.d : this.c);
        this.b.copy(this.c);
        this.axis.copy(this.d);
      }
    }
  }
  ring(x: number, y: number, z: number, r: number) {
    this.color.setHex(0xffac38);
    for (let i = 0; i <= 48; i++) {
      const t = (i * Math.PI) / 24;
      this.a.set(x + r * Math.cos(t), y, z + r * Math.sin(t));
      if (i) this.line(this.a, this.b);
      this.b.copy(this.a);
    }
  }
  update(
    mmd: MmdMotionController,
    root: T.Object3D,
    cfg: WindConfig,
    h: number,
  ) {
    this.cursor = 0;
    mmd.visitCollisionShapes(this);
    if (cfg.strength > 0) {
      this.color.setHex(0x2cec86);
      windDirection(this.axis, cfg, root.getWorldQuaternion(this.q));
      this.a.set(0, h * 0.8, 0).addScaledVector(this.axis, -h * 0.46);
      this.b.copy(this.a).addScaledVector(this.axis, h * 0.22);
      this.line(this.a, this.b);
      for (const sign of [-1, 1])
        this.line(
          this.b,
          this.c
            .copy(this.b)
            .addScaledVector(this.axis, -h * 0.045)
            .addScaledVector(this.up, h * sign * 0.022),
        );
    }
    this.geometry.setDrawRange(0, this.cursor);
    this.points.needsUpdate = this.colors.needsUpdate = true;
  }
  dispose() {
    this.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
