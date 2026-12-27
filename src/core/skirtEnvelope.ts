import { MathUtils, Vector3 } from "three";

type Sample = { curr: Vector3; restWorldPos: Vector3 };

// Four horizontal sections about the animated pelvis. Only cloth contributes,
// so contact cannot feed impulses back into the garment or other strands.
export class SkirtEnvelope {
  readonly center = new Vector3();
  readonly radius = new Float32Array(4);
  private top = 0;
  private step = 1;
  private height = 1;
  private pad = 0;
  constructor(private readonly samples: Sample[]) {}

  fit(height: number, rest = false) {
    this.height = height;
    this.pad = height * 0.011;
    this.top = this.center.y + height * 0.017;
    this.step = height * 0.105;
    this.radius.fill(0);
    for (const p of this.samples) {
      const v = rest ? p.restWorldPos : p.curr;
      const u = (this.top - v.y) / this.step;
      if (u < -0.28 || u > 3.5) continue;
      // Falloff rather than hard bins avoids jumps as the hem crosses a ring.
      // Exclude isolated trains and wing-like extensions outside the skirt core.
      const dist = Math.hypot(v.x - this.center.x, v.z - this.center.z);
      const extent = Math.min(dist, height * (0.136 + 0.05 * Math.max(0, u)));
      for (let j = 0; j < 4; j++) {
        this.radius[j] = Math.max(
          this.radius[j],
          extent - Math.abs(u - j) * this.step * 0.53,
        );
      }
    }
  }

  visit(
    sink: { ring(x: number, y: number, z: number, r: number): void },
    pelvis: Vector3,
  ) {
    this.radius.forEach((r, i) => {
      if (r > 0)
        sink.ring(
          pelvis.x,
          pelvis.y + this.top - this.center.y - i * this.step,
          pelvis.z,
          r,
        );
    });
  }

  // Remove compressive pressure before the solver spends it bending a whole
  // branch into the hip. Tangential drag still drives sliding along the hem.
  deflect(p: Sample, force: Vector3) {
    const v = p.curr,
      u = (this.top - v.y) / this.step;
    if (u < -1.25 || u > 3.8) return;
    const dx = v.x - this.center.x,
      dz = v.z - this.center.z,
      d = Math.hypot(dx, dz);
    if (d < 1e-6) return;
    const j = MathUtils.clamp(Math.floor(u), 0, 2);
    const radius = MathUtils.lerp(
      this.radius[j],
      this.radius[j + 1],
      MathUtils.clamp(u - j, 0, 1),
    );
    const contact =
      (1 - MathUtils.smoothstep((d - radius) / this.height, 0.035, 0.105)) *
      MathUtils.smoothstep(u, -1.25, -0.18) *
      (1 - MathUtils.smoothstep(u, 3.1, 3.8));
    const inward =
      (Math.min(0, force.x * dx + force.z * dz) * contact) / (d * d);
    force.x -= inward * dx;
    force.z -= inward * dz;
  }

  push(p: Sample, amount: number, width: number) {
    const v = p.curr,
      base = p.restWorldPos,
      c = this.center;
    const u = (this.top - v.y) / this.step;
    if (u < -1.0 || u >= 3.7) return false;
    const j = MathUtils.clamp(Math.floor(u), 0, 2);
    const r = MathUtils.lerp(
      this.radius[j],
      this.radius[j + 1],
      MathUtils.clamp(u - j, 0, 1),
    );
    if (r <= 0) return false;
    const taper =
      MathUtils.smoothstep(u, -1, 0) * (1 - MathUtils.smoothstep(u, 3, 3.7));
    const dx = v.x - c.x,
      dz = v.z - c.z;
    const d = Math.hypot(dx, dz);
    const clearance =
      Math.min(this.height * 0.045, width * 0.88) *
      MathUtils.smoothstep(amount, 0, 0.45);
    if (d >= r + this.pad + clearance) return false;
    const bx = base.x - c.x,
      bz = base.z - c.z;
    const rest = Math.hypot(bx, bz);
    // Keep close-fitting ornaments and the original silhouette in calm air.
    const target =
      Math.min(
        r + this.pad + clearance,
        rest + amount * this.height * 0.012 + clearance,
      ) * taper;
    if (d >= target || rest < this.height * 0.043) return false;
    const delta = Math.min((target - d) * 0.9, this.height * 0.018);
    if (d > this.height * 0.015) {
      v.x += (dx / d) * delta;
      v.z += (dz / d) * delta;
    } else {
      v.x += (bx / rest) * delta;
      v.z += (bz / rest) * delta;
    }
    return true;
  }
}
