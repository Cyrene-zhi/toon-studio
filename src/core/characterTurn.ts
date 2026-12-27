import * as T from "three";

type Joint = {
  bone: T.Bone;
  grant?: { parentIndex: number; affectRotation: boolean; ratio: number };
};
type Vertex = {
  position: ArrayLike<number>;
  skinIndices: ArrayLike<number>;
  skinWeights: ArrayLike<number>;
};
type Leg = {
  joints: number[];
  hip: T.Vector3;
  upper: T.Vector3;
  lower: T.Vector3;
  shoe: T.Vector3;
  contact: T.Vector3;
  ankle: number;
  sole: T.Vector3[];
  floor: number;
};

export const turnDurations = { slow: 1.26, normal: 1, quick: 0.84 };
export type TurnTempo = keyof typeof turnDurations;
const up = new T.Vector3(0, 1, 0);
const smooth = T.MathUtils.smoothstep;
const pulse = (t: number, a: number, peak: number, b: number) =>
  smooth(t, a, peak) * (1 - smooth(t, peak, b));

// Bind once in unscaled model space. A PMX D-chain often owns the weights
// while the corresponding non-D chain owns the rotation. Only write the latter.
export function fitTurnRig(
  rests: Joint[],
  bind: T.Vector3[],
  vertices: Vertex[],
  height: number,
  chains: (number | undefined)[][],
  touched: Set<number>,
) {
  const below = (i: number, parent: number) => {
    for (let b: T.Object3D | null = rests[i].bone; b; b = b.parent)
      if (b === rests[parent].bone) return true;
    return false;
  };
  function leg(chain: (number | undefined)[]): Leg | undefined {
    const [hip, knee, ankle] = chain;
    if (
      hip === undefined ||
      knee === undefined ||
      ankle === undefined ||
      !below(ankle, knee) ||
      !below(knee, hip)
    )
      return;
    const joints = [hip, knee, ankle].map((i) => {
      const g = rests[i].grant;
      return g?.affectRotation
        ? Math.abs(g.ratio - 1) < 1e-4
          ? g.parentIndex
          : -1
        : i;
    });
    if (
      joints.some(
        (j, k) =>
          j < 0 ||
          rests[j].grant?.affectRotation ||
          bind[j].distanceTo(bind[chain[k]!]) > height * 0.01,
      ) ||
      !below(joints[2], joints[1]) ||
      !below(joints[1], joints[0])
    )
      return;
    const upper = bind[knee].clone().sub(bind[hip]),
      lower = bind[ankle].clone().sub(bind[knee]);
    if (
      [upper, lower].some(
        (v) => v.y > -0.11 * height || v.length() > 0.46 * height,
      )
    )
      return;
    const foot = rests.map((_, i) => below(i, ankle) || below(i, joints[2]));
    const sole: T.Vector3[] = [];
    const a = bind[ankle];
    for (const v of vertices) {
      const p = v.position;
      if (
        p[1] > a.y ||
        Math.abs(p[0] - a.x) > 0.075 * height ||
        Math.abs(p[2] - a.z) > 0.16 * height
      )
        continue;
      let w = 0;
      for (let i = 0; i < v.skinIndices.length; i++)
        if (foot[v.skinIndices[i]]) w += v.skinWeights[i];
      if (w > 0.5) sole.push(new T.Vector3().fromArray(p));
    }
    if (sole.length < 8) return;
    sole.sort((a, b) => a.y - b.y);
    const floor = sole[Math.floor(0.01 * sole.length)].y;
    const patch = sole.filter((p) => p.y < floor + 0.008 * height);
    // Choose a real point on the bottom of the shoe, biased towards the ball.
    // This also works with a separate heel and a gap under the arch.
    const box = new T.Box3().setFromPoints(patch);
    const target = box.min.clone().lerp(box.max, 0.68);
    target.x = (box.min.x + box.max.x) * 0.5;
    const contact = patch.reduce((p, v) =>
      v.distanceToSquared(target) < p.distanceToSquared(target) ? v : p,
    );
    return {
      joints,
      ankle,
      sole: patch,
      floor: sole[0].y,
      hip: bind[hip],
      upper,
      lower,
      shoe: contact.clone().sub(a),
      contact,
    };
  }
  const first = leg(chains[0]),
    second = leg(chains[1]);
  if (!first || !second) return;
  const legs =
    first.contact.x > second.contact.x ? [first, second] : [second, first];
  const span = legs[0].contact.x - legs[1].contact.x;
  if (
    span < 0.012 * height ||
    span > 0.3 * height ||
    new Set(legs.flatMap((l) => l.joints)).size !== 6
  )
    return;
  for (const l of legs) for (const i of l.joints) touched.add(i);
  return { legs, height };
}

export type TurnRig = NonNullable<ReturnType<typeof fitTurnRig>>;
type Rotation = [number, T.Quaternion];
export type TurnPose = {
  rotations: Rotation[];
  gaze: number;
  lead: number;
  chest: number;
  lean: number;
  sink: number;
  swing: number;
  spread: number;
  weight: number;
};

// Mirrored FK clip. Joint angles depend only on clip time, never on a foot
// target. Contact correction translates the whole stage without solving IK.
function sampleLeg(
  l: Leg,
  rotations: Rotation[],
  roll: number,
  flex: number,
  lift: number,
  open: number,
  heel: number,
) {
  const bend = flex + 0.72 * lift;
  const hip = new T.Quaternion().setFromEuler(
    new T.Euler(-0.5 * bend - 0.048 * lift, open, roll, "YXZ"),
  );
  const knee = new T.Quaternion().setFromAxisAngle(
    new T.Vector3(1, 0, 0),
    bend,
  );
  const shin = hip.clone().multiply(knee);
  const pitch = 0.056 * lift + heel;
  const foot = new T.Quaternion().setFromEuler(
    new T.Euler(pitch, open, 0, "YXZ"),
  );
  rotations.push(
    [l.joints[0], hip],
    [l.joints[1], knee],
    [l.joints[2], shin.clone().invert().multiply(foot)],
  );
  const point = l.hip
    .clone()
    .add(l.upper.clone().applyQuaternion(hip))
    .add(l.lower.clone().applyQuaternion(shin))
    .add(l.shoe.clone().applyQuaternion(foot));
  // Only root height follows the lower envelope of the shoe during a
  // forefoot pivot. Yaw does not change the vertical component.
  const sin = Math.sin(pitch),
    cos = Math.cos(pitch);
  let clearance = Infinity;
  for (const v of l.sole) {
    const y = point.y + (v.y - l.contact.y) * cos - (v.z - l.contact.z) * sin;
    clearance = Math.min(clearance, y - l.floor);
  }
  return { point, clearance };
}

export class CharacterTurn {
  paused = false;
  time = 0;
  readonly duration: number;
  private readonly origin: T.Vector3;
  private readonly scale: number;
  private readonly offset: T.Vector3;
  private readonly heading: number;
  private readonly anchors: T.Vector3[];
  private readonly lead: Leg;
  private readonly support: Leg;
  constructor(
    readonly start: number,
    readonly side: 1 | -1,
    tempo: TurnTempo,
    rig: TurnRig,
    model: T.Object3D,
    pivot: T.Object3D,
  ) {
    this.duration = turnDurations[tempo];
    this.heading = pivot.rotation.y;
    this.origin = pivot.position.clone();
    this.offset = pivot.worldToLocal(model.localToWorld(new T.Vector3()));
    this.scale = model.getWorldScale(new T.Vector3()).x;
    this.lead = rig.legs[side === 1 ? 0 : 1];
    this.support = rig.legs[side === 1 ? 1 : 0];
    // The three planted arcs each cover 60 degrees. The second landing
    // joins both arcs exactly and the mirrored last arc closes the stance.
    const a = this.support.contact.clone();
    const span = this.lead.contact.clone().sub(a);
    this.anchors = [
      a,
      a.clone().add(span.clone().applyAxisAngle(up, (side * Math.PI) / 3)),
      this.lead.contact.clone(),
    ];
  }
  // Manual interruption drops the raised leg at the current heading.
  // Keep the neutral stance centred for subsequent turns.
  stanceAt(yaw: number) {
    const mid = this.lead.contact
      .clone()
      .lerp(this.support.contact, 0.5)
      .multiplyScalar(this.scale)
      .add(this.offset);
    return mid
      .clone()
      .sub(mid.applyAxisAngle(up, yaw - this.start))
      .applyAxisAngle(up, this.heading)
      .add(this.origin);
  }
  advance(dt: number) {
    if (!this.paused) this.time += Math.max(0, dt);
    const t = Math.min(this.time / this.duration, 1),
      s = this.side;
    // Integrate a smooth speed ramp with constant cruise. The feet switch
    // support at 0.40 and 0.60, independent of the rendering frame rate.
    const ramp = 0.18,
      x = T.MathUtils.clamp(t - 0.11, 0, 0.78),
      edge = Math.min(x, 0.78 - x);
    const travel =
      edge < ramp
        ? (edge ** 3 / ramp ** 2) * (1 - (0.5 * edge) / ramp)
        : edge - ramp / 2;
    const yaw = s * Math.PI * (x < 0.39 ? travel / 0.6 : 1 - travel / 0.6);
    const omega = (s * Math.PI * smooth(edge, 0, ramp)) / (0.6 * this.duration);
    const first = pulse(t, 0.1, 0.265, 0.4),
      next = pulse(t, 0.4, 0.506, 0.6),
      last = pulse(t, 0.6, 0.72, 0.9);
    const sink =
      pulse(t, 0.04, 0.32, 0.94) * 0.7 + pulse(t, 0.44, 0.62, 0.91) * 0.45;
    const shift =
      s * (0.043 * pulse(t, 0.015, 0.195, 0.4) - 0.039 * next + 0.029 * last);
    const rotations: Rotation[] = [];
    const p = sampleLeg(
      this.support,
      rotations,
      shift - s * 0.026 * next,
      0.235 * sink,
      0.67 * next,
      -s * 0.18 * next,
      0.083 * first + 0.064 * last,
    );
    const q = sampleLeg(
      this.lead,
      rotations,
      shift + s * (0.04 * first + 0.02 * last),
      0.235 * sink,
      0.64 * first + 0.46 * last,
      s * (0.34 * first + 0.12 * last),
      0.105 * next,
    );
    const contact = (i: number, foot: T.Vector3) => {
      return this.anchors[i].clone().sub(foot.clone().applyAxisAngle(up, yaw));
    };
    const delta = contact(0, p.point)
      .lerp(contact(1, q.point), smooth(t, 0.383, 0.417))
      .lerp(contact(2, p.point), smooth(t, 0.583, 0.617));
    delta.y = -Math.min(p.clearance, q.clearance);
    // No horizontal orbit from asymmetric weapons, trains or tails.
    const position = delta
      .multiplyScalar(this.scale)
      .add(this.offset)
      .sub(this.offset.clone().applyAxisAngle(up, yaw))
      .applyAxisAngle(up, this.heading)
      .add(this.origin);
    const pose: TurnPose = {
      rotations,
      sink,
      weight: pulse(t, 0, 0.16, 1),
      gaze:
        s *
        (0.185 * pulse(t, 0, 0.105, 0.5) - 0.045 * pulse(t, 0.56, 0.72, 0.96)),
      lead:
        s *
        (0.58 * pulse(t, 0.01, 0.17, 0.675) -
          0.071 * pulse(t, 0.605, 0.785, 0.985)),
      chest:
        s *
        (0.335 * pulse(t, 0.045, 0.235, 0.705) -
          0.069 * pulse(t, 0.615, 0.793, 1)),
      lean: shift * 0.78,
      swing:
        s *
        (0.16 * pulse(t, 0.12, 0.405, 0.7) - 0.084 * pulse(t, 0.6, 0.765, 1)),
      spread: 0.115 * pulse(t, 0.185, 0.5, 0.935),
    };
    return {
      yaw: this.start + yaw,
      omega,
      position,
      pose,
      finished: this.time >= this.duration + 1.35,
    };
  }
}
