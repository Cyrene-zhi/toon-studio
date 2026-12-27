import { MathUtils, Vector3 } from "three";

type Capsule = { worldA: Vector3; worldB: Vector3; radius: number };
type Strand = {
  curr: Vector3;
  restWorldPos: Vector3;
  layerSplay: number;
  longHair: number;
  category: string;
  windAmount: number;
  u: number;
};

// A wide skinned lock can straddle an arm even when its centre line misses
// the capsule. Keep its original side until the *whole* lock clears the limb.
// Coordinates are character-relative, independent of the camera and pivot offset.
export class RearHair {
  private side = new Vector3();
  private forward = new Vector3();
  private origin = new Vector3();
  private h = 1;
  private exposure = 0;
  private spans: {
    cap: Capsule;
    x: number;
    y: number;
    z: number;
    dx: number;
    dy: number;
    dz: number;
    inv: number;
    r: number;
  }[];

  constructor(
    private torso: Capsule | null,
    arms: Capsule[],
  ) {
    this.spans = (torso ? [torso, ...arms] : arms).map((cap) => ({
      cap,
      x: 0,
      y: 0,
      z: 0,
      dx: 0,
      dy: 0,
      dz: 0,
      inv: 0,
      r: 0,
    }));
  }

  prepare(front: Vector3, flow: Vector3, height: number, scale: number) {
    this.h = height;
    this.exposure = MathUtils.smoothstep(flow.dot(front), 0, 0.72);
    if (!this.torso || !this.exposure) return;
    this.origin.copy(this.torso.worldB);
    this.forward.copy(front);
    this.side.set(front.z, 0, -front.x).normalize();
    const ox = this.origin.dot(this.side),
      oz = this.origin.dot(front);
    for (const s of this.spans) {
      const { worldA: a, worldB: b, radius } = s.cap;
      s.x = a.dot(this.side) - ox;
      s.y = a.y;
      s.z = a.dot(front) - oz;
      s.dx = b.dot(this.side) - ox - s.x;
      s.dy = b.y - s.y;
      s.dz = b.dot(front) - oz - s.z;
      s.inv = 1 / Math.max(1e-10, s.dx * s.dx + s.dy * s.dy);
      s.r = radius * scale;
    }
  }

  // Signed gap to the back of the closest overlapping silhouette. The ramp
  // past the edge lets a tip curl forward once it is outside the arm.
  gap(p: Strand, width: number) {
    if (!this.torso || !this.exposure || !p.windAmount) return Infinity;
    const f = this.forward,
      h = this.h,
      oz = this.origin.dot(f);
    const restZ = p.restWorldPos.dot(f) - oz;
    // A sash hanging in front must remain free to lift in front. Only the
    // back-facing part of a long trim needs the same guard as a hair card.
    if (restZ >= -(p.category === "hanging" ? 0.025 : 0.006) * h)
      return Infinity;
    const x = p.curr.dot(this.side) - this.origin.dot(this.side);
    const z = p.curr.dot(f) - oz;
    const pad = MathUtils.clamp(width, 0.019 * h, 0.105 * h);
    let limit = Infinity;
    for (const s of this.spans) {
      const dx = x - s.x,
        dy = p.curr.y - s.y;
      const t = MathUtils.clamp((dx * s.dx + dy * s.dy) * s.inv, 0, 1);
      const d = Math.sqrt((dx - s.dx * t) ** 2 + (dy - s.dy * t) ** 2);
      const edge = Math.max(0, d - s.r - pad);
      const depth = s.z + s.dz * t - s.r - pad - h * 0.009;
      limit = Math.min(limit, depth + (edge * edge) / (0.018 * h));
    }
    // Ease the rear-only guard out towards crosswind, including the
    // final length projection when the model turns under a fixed wind.
    return Math.max(restZ, limit) - z + 0.3 * h * (1 - this.exposure) ** 2;
  }

  deflect(p: Strand, width: number, air: Vector3) {
    const gap = this.gap(p, width);
    if (gap > this.h * 0.14) return;
    const blocked = 1 - MathUtils.smoothstep(gap / this.h, 0, 0.14);
    const load = Math.max(0, air.dot(this.forward)) * this.exposure * blocked;
    const lateral =
      (p.restWorldPos.dot(this.side) - this.origin.dot(this.side)) / this.h;
    const spread = MathUtils.clamp(lateral / 0.105, -1, 1);
    const leverage =
      MathUtils.smoothstep(p.u, 0.08, 0.65) *
      (p.category === "hanging" ? 0.72 : p.longHair);
    air.addScaledVector(this.forward, -load * 0.94);
    air.addScaledVector(
      this.side,
      load * spread * leverage * (0.38 + 0.46 * p.layerSplay),
    );
  }

  push(p: Strand, width: number) {
    const gap = this.gap(p, width);
    if (gap < 0) p.curr.addScaledVector(this.forward, gap * this.exposure);
  }
}
