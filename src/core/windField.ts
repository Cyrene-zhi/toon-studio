import { MathUtils, Quaternion, Vector3 } from "three";
import type { WindConfig } from "./types";
import type { PhysicsCategory } from "./physicsConfig";

export const WIND_EPS = 0.001;
const gain = {
  hanging: 1.3,
  hair: 1.05,
  bangs: 0.55,
  cloth: 0.7,
  tail: 0.65,
  chest: 0,
};
type Node = {
  category: PhysicsCategory;
  u: number;
  depth: number;
  curr: Vector3;
  prev: Vector3;
  inwardLockDir: Vector3;
  isLowerSkirt: boolean;
  fabricGain?: number;
  isEarHair: boolean;
  windSens: number;
  windPhase: number;
  flutter: number;
};

// 世界来向 0°=+Z，90°=−X，180°=−Z，270°=+X。输出气流吹向，只有 model 模式应用人物旋转，始终独立于镜头。
export function windDirection(out: Vector3, cfg: WindConfig, root: Quaternion) {
  const a = MathUtils.degToRad(cfg.azimuthDeg),
    p = MathUtils.degToRad(cfg.pitchDeg);
  out.set(Math.sin(a) * Math.cos(p), Math.sin(p), -Math.cos(a) * Math.cos(p));
  if (cfg.space === "model") out.applyQuaternion(root);
  return out;
}

export function windSpeed(h: number, strength: number) {
  return h * (1.2 + 5.8 * strength) * strength;
}

export function gustPhase(
  distance: number,
  h: number,
  time: number,
  strength: number,
) {
  return (distance / Math.max(0.2, h)) * 2.4 - (2.2 + 2.8 * strength) * time;
}

export function gustAt(s: number, gustiness: number) {
  return MathUtils.clamp(
    1 + gustiness * (0.34 * Math.sin(s) + 0.2 * Math.sin(1.73 * s + 1.3)),
    0.35,
    1.55,
  );
}

// Keep the last simulated direction when the UI is switched to "off". Only
// the simulation clock advances the release, so pause and export stay still.
export class WindRelease {
  private last?: WindConfig;
  private time = 0;
  get active() {
    return !!this.last;
  }
  clear() {
    this.last = undefined;
    this.time = 0;
  }
  source(request: WindConfig, running: boolean) {
    if (request.strength > WIND_EPS) {
      if (running) {
        this.last = request;
        this.time = 0;
      }
      return request;
    }
    return this.last ?? request;
  }
  advance(dt: number) {
    if (!this.last) return;
    this.time += dt;
    // Air pressure is gone after 1.1 s. Keep the speed guard until the
    // returning tips have cleared their contacts as well.
    if (this.time >= 2.3) this.clear();
  }
  pressure(duration: number) {
    return this.last ? 1 - MathUtils.smoothstep(this.time, 0, duration) : 0;
  }
}

// 每个控制器复用计算空间。子步和碰撞查询不分配临时向量。
export class WindField {
  private dir = new Vector3();
  private side = new Vector3();
  private up = new Vector3();
  private axis = new Vector3();
  private offset = new Vector3();
  private normal = new Vector3();
  private tangent = new Vector3();
  private seg = new Vector3();
  private vel = new Vector3();
  private force = new Vector3();
  private shelter = 0;
  private contact = 0;
  private h = 1;
  private speed = 0;
  private scale = 1;
  private root = new Quaternion();
  private cfg!: WindConfig;

  constructor(
    private head: { worldCenter: Vector3; radius: number } | null,
    private torso: { worldA: Vector3; worldB: Vector3; radius: number } | null,
  ) {}

  prepare(cfg: WindConfig, root: Quaternion, h: number, scale: number) {
    this.cfg = cfg;
    this.root.copy(root);
    this.scale = scale;
    this.h = h;
    this.speed = windSpeed(h, cfg.strength);
    const d = windDirection(this.dir, cfg, root);
    this.side.set(-d.z, 0, d.x);
    if (this.side.lengthSq() < 1e-10) this.side.set(1, 0, 0);
    this.side.normalize();
    this.up.crossVectors(this.side, d).normalize();
  }

  // 胶囊轴到粒子的最近点用于贴身滑移，沿风向投影后的最近点用于斜风下的尾流。
  private obstacle(pos: Vector3, a: Vector3, b: Vector3, radius: number) {
    const r = radius * this.scale;
    if (r < 1e-6) return;
    const v = this.offset.subVectors(pos, a);
    const axis = this.axis.subVectors(b, a);
    const len2 = axis.lengthSq(),
      along = v.dot(axis);
    const av = axis.dot(this.dir),
      down = v.dot(this.dir);
    const near = len2 ? MathUtils.clamp(along / len2, 0, 1) : 0;
    const depth = down - near * av;
    if (depth < 0) {
      v.addScaledVector(axis, -near);
      const dist = v.length();
      const influence = 1 - MathUtils.smoothstep(dist / r, 1.05, 1.85);
      if (influence > this.contact && dist > 1e-7) {
        this.contact = influence;
        this.normal.copy(v).divideScalar(dist);
      }
    } else {
      const denom = len2 - av * av;
      const t =
        denom > 1e-9
          ? MathUtils.clamp((along - down * av) / denom, 0, 1)
          : near;
      const z = down - t * av;
      if (z <= 0 || z > 6 * r) return;
      const radial = v
        .addScaledVector(axis, -t)
        .addScaledVector(this.dir, -z)
        .length();
      const shadow =
        (1 - MathUtils.smoothstep(radial / (r + z * 0.15), 0.8, 1.25)) *
        (1 - MathUtils.smoothstep(z / r, 3, 6)) *
        MathUtils.smoothstep(z / r, 0, 0.3);
      this.shelter = Math.max(this.shelter, shadow);
    }
  }

  acceleration(p: Node, parent: Vector3, time: number, invDt: number) {
    const { dir, side, up, cfg, h, speed, head, torso, force } = this;
    const { category, curr, u, windPhase: phase } = p;
    this.contact = this.shelter = 0;
    if (head)
      this.obstacle(curr, head.worldCenter, head.worldCenter, head.radius);
    if (torso) this.obstacle(curr, torso.worldA, torso.worldB, torso.radius);
    const s = gustPhase(curr.dot(dir), h, time, cfg.strength);
    const mean = speed * gustAt(s, cfg.gustiness) * (1 - 0.35 * this.shelter);
    // 同一链各节点顺序过波；分叉带有独立相位，尖端比发根更灵动。
    const wave = 2.18 * s + phase + 6.5 * u + 0.12 * p.depth;
    const flutter =
      speed *
      cfg.gustiness *
      p.flutter *
      (category === "hanging" ? 1 + 0.18 * u : 1);
    const sideways =
      (0.25 * Math.sin(wave) + 0.1 * Math.sin(1.61 * wave + phase)) *
      (1 + 0.35 * this.shelter);
    force
      .copy(dir)
      .multiplyScalar(mean)
      .addScaledVector(side, flutter * sideways)
      .addScaledVector(
        up,
        flutter * (0.19 * Math.cos(wave + 0.7) + 0.07 * Math.sin(1.42 * wave)),
      );
    const vel = this.vel.subVectors(curr, p.prev).multiplyScalar(invDt);
    force.sub(vel);
    const seg = this.seg.subVectors(curr, parent).normalize();
    const along = force.dot(seg);
    const cross = Math.sqrt(Math.max(0, force.lengthSq() - along * along));
    let response = (0.48 + 3.65 * u) * gain[category] * p.windSens;
    if (category === "hair") response *= p.isEarHair ? 0.045 : u ** 1.2;
    if (category === "cloth" || category === "hanging")
      response *= p.fabricGain ?? 1;
    if (category === "tail") response *= MathUtils.smoothstep(u, 0.48, 0.92);
    if (category === "bangs") response *= 0.24;
    force.addScaledVector(seg, -0.78 * along).multiplyScalar(response);
    if (category === "hair" || category === "hanging" || category === "cloth") {
      force.y +=
        response * cross * (0.08 + 0.06 * Math.sin(time * 4.5 + phase)) * u;
    }
    if (this.contact > 0) {
      const n = this.normal;
      const inward = Math.max(0, -force.dot(n)) * this.contact;
      // 正撞时用角色局部的左右侧向区分两侧，避免零切线。
      const tangent = this.tangent.copy(dir).addScaledVector(n, -dir.dot(n));
      if (tangent.lengthSq() < 0.04) {
        tangent.copy(side).multiplyScalar(n.dot(side) >= 0 ? 1 : -1);
        tangent.addScaledVector(n, -tangent.dot(n));
      }
      force
        .addScaledVector(n, inward * 0.65)
        .addScaledVector(tangent.normalize(), inward * 0.45);
    }
    if (category === "bangs") {
      const n = this.normal.copy(p.inwardLockDir).applyQuaternion(this.root);
      const pressure = Math.max(0, -force.dot(n));
      force.addScaledVector(n, pressure);
      if (pressure > 0) {
        // Split head-on gusts along the brow. The outward side is model-local.
        const tangent = this.tangent.set(1, 0, 0).applyQuaternion(this.root);
        const sign = tangent.dot(n) < 0 ? -1 : 1;
        tangent.addScaledVector(n, -tangent.dot(n)).normalize();
        force.addScaledVector(tangent, sign * pressure * 0.32);
        force.y += pressure * 0.13;
      }
      force.y = MathUtils.clamp(force.y, -0.2 * h, 0.38 * h);
      force.clampLength(0, 1.15 * h);
    } else if (p.isLowerSkirt) {
      // The waist is attached. Only loose panels catch substantial lift.
      const hem = MathUtils.smoothstep(u, 0.18, 0.94);
      force.y += response * cross * 0.15 * hem;
      force.y = Math.min(force.y, h * (0.1 * u + 1.95 * hem));
      force.clampLength(0, h * (0.24 + 4.35 * hem));
    }
    return force;
  }
}
