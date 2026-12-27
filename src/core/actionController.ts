import { MathUtils } from "three";
import {
  actions,
  armKeys,
  influence,
  neutralFrame,
  type ActionId,
  type ArmMix,
} from "./actionPresets";

const ease = MathUtils.smootherstep;
const expressions = ["wave", "think", "fold"] as const;

// Timed envelopes are sampled absolutely, including during reverse scrubs.
// A new transition captures the actual blend, even halfway through a release.
export class ActionController {
  id: ActionId = "neutral";
  speed = 1;
  expression = true;
  breathing = true;
  progress = 1;
  seeking = false;
  frame = neutralFrame();
  private start = neutralFrame();
  private duration = 1;
  private release = 0;
  private queue: ActionId[] = [];
  private hold = 0;
  onChange?: () => void;
  get active() {
    return this.running || this.id !== "neutral";
  }
  get running() {
    return this.progress < 1 || this.queue.length > 0;
  }
  get sequence() {
    return this.queue.length > 0;
  }
  demo() {
    const release = this.active;
    this.queue = ["think", "fold", "neutral"];
    if (release) this.queue.unshift("wave");
    this.begin(release ? "neutral" : "wave");
  }
  replay() {
    if (this.id === "neutral") return;
    this.queue = [this.id];
    this.begin("neutral");
  }
  reset() {
    this.id = "neutral";
    this.progress = 1;
    this.start = neutralFrame();
    this.frame = neutralFrame();
    this.seeking = false;
    this.queue = [];
    this.onChange?.();
  }
  play(id: ActionId) {
    if (this.id === id && this.progress === 1 && id !== "neutral")
      return this.replay();
    this.queue = [];
    this.begin(id);
  }
  private begin(id: ActionId) {
    this.hold = id === "neutral" ? 0.14 : 0.54;
    this.id = id;
    this.start = structuredClone(this.frame);
    const contact = Math.max(...this.start.arms.map((a) => a.think + a.fold));
    this.release = 0.32 * contact;
    this.duration = actions[id].seconds + this.release;
    this.progress = 0;
    this.onChange?.();
  }
  seek(fraction: number) {
    if (!Number.isFinite(fraction)) return;
    this.progress = MathUtils.clamp(fraction, 0, 1);
    this.seeking = true;
    this.queue = [];
    this.sample();
  }
  advance(dt: number) {
    if (this.seeking || !this.running || dt <= 0) return;
    const seconds = dt * MathUtils.clamp(this.speed, 0.5, 1.5);
    if (this.progress >= 1) {
      this.hold -= seconds;
      if (this.hold <= 0 && this.queue.length) this.begin(this.queue.shift()!);
      return;
    }
    this.progress = Math.min(1, this.progress + seconds / this.duration);
    this.sample();
  }
  private sample() {
    const t = this.duration * this.progress;
    const id = this.id;
    const zone = actions[id].zone;
    const face = ease(t, 0.035, 0.6 + this.release * 0.45);
    for (const k of expressions)
      this.frame.face[k] = MathUtils.lerp(
        this.start.face[k],
        k === id ? 1 : 0,
        face,
      );
    this.frame.arms.forEach((out, i) => {
      const from = this.start.arms[i];
      const right = i === 1;
      const target: keyof ArmMix | null =
        id === "neutral" || (id === "wave" && !right) ? null : id;
      const reach = zone === "face" || zone === "crossed";
      const delay = right && reach ? 0.16 : 0;
      const start = this.release + delay;
      const end =
        id === "wave"
          ? 0.84 + this.release
          : this.duration - (right ? 0 : 0.09);
      // The outer (right) hand clears first. The same front waypoint
      // works for both exits and entries regardless of the next pose.
      const contact = from.think + from.fold;
      const via = reach || contact > 0.01 || from.open > 0.01;
      const exitDelay = !right && contact > 0.1 ? 0.105 : delay * 0.4;
      const leave = via
        ? ease(t, exitDelay, Math.max(0.33 + exitDelay, start + 0.44))
        : 0;
      const arrive = ease(t, start + (via ? 0.19 : 0.025), end);
      for (const k of armKeys) {
        const guide =
          k === "open" ? (reach ? 1 : Math.min(1, influence(from))) : 0;
        const source = MathUtils.lerp(from[k], guide, leave);
        out[k] = MathUtils.lerp(source, k === target ? 1 : 0, arrive);
      }
      if (target === "wave") {
        const u = ease(t - start, 0.63, 1.85);
        const flutter = 0.5 - 0.5 * Math.cos(u * Math.PI * 4);
        out.waveOut += arrive * flutter;
        out.wave -= arrive * flutter;
      }
    });
    this.onChange?.();
  }
}
