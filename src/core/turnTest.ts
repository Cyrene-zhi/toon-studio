// Integrate the linear acceleration ramps analytically. Angle is a function of
// elapsed time so a frame straddling a ramp always lands on the correct yaw.
export class TurnTest {
  time = 0;
  paused = false;
  readonly duration: number;
  private readonly ramp: number;
  constructor(
    readonly start: number,
    readonly angle: number,
    private readonly speed: number,
  ) {
    const cruise = Math.abs(angle) / speed;
    this.ramp = Math.min(0.32, cruise * 0.35);
    this.duration = cruise + this.ramp;
  }
  advance(dt: number) {
    if (!this.paused) this.time += dt;
    const t = Math.min(this.time, this.duration);
    const end = this.duration - t;
    const k = Math.min(1, t / this.ramp, end / this.ramp);
    const travel =
      t < this.ramp
        ? (t * t) / (2 * this.ramp)
        : end < this.ramp
          ? this.duration - this.ramp - (end * end) / (2 * this.ramp)
          : t - this.ramp / 2;
    const v = Math.sign(this.angle) * this.speed;
    return {
      yaw: this.start + (end === 0 ? this.angle : v * travel),
      omega: end === 0 ? 0 : v * k,
      finished: this.time >= this.duration + 3,
    };
  }
}
