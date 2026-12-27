import { Bone, Matrix4, MathUtils, Quaternion as Q, Vector3 as V } from "three";
import {
  armKeys,
  influence,
  type ActionFrame,
  type ArmKey,
} from "./actionPresets";
import type { PalmFrame } from "./relaxedHands";

type Joint = { bone: Bone; quat: Q; grant?: { affectRotation: boolean } };
type Vertex = {
  position: number[];
  skinIndices: number[];
  skinWeights: number[];
};
type Arm = { arm?: number; elbow?: number; wrist?: number };
type Pose = Map<number, Q>;

function basis(direction: V, normal: V) {
  const z = new V().crossVectors(direction, normal).normalize();
  return new Q().setFromRotationMatrix(
    new Matrix4().makeBasis(direction, new V().crossVectors(z, direction), z),
  );
}

function signedAngle(axis: V, a: V, b: V) {
  const from = a.clone().projectOnPlane(axis).normalize(),
    to = b.clone().projectOnPlane(axis).normalize();
  return Math.atan2(axis.dot(new V().crossVectors(from, to)), from.dot(to));
}

// Solve in the shoulder frame at rig installation. Local rotations then ride
// the animated torso, independent of camera, model scale and turntable yaw.
export function buildArmActions(
  arms: Arm[],
  joints: Joint[],
  rest: V[],
  rotations: Q[],
  palms: Map<number, PalmFrame>,
  height: number,
  vertices: Vertex[],
  nonBody: Set<number>,
  head: number | undefined,
  fixedAxes: (number[] | undefined)[],
  touched: Set<number>,
) {
  const [l, r] = arms;
  if (
    l.arm === undefined ||
    r.arm === undefined ||
    head === undefined ||
    height <= 0
  )
    return;
  const center = rest[l.arm].clone().lerp(rest[r.arm], 0.5);
  const span = rest[l.arm].distanceTo(rest[r.arm]) / height;
  const index = new Map(joints.map((j, i) => [j.bone, i]));
  // Include chest decorations, exclude the arms and their sleeves. Measure
  // the forward limit once, not a hardcoded depth for a particular costume.
  const front: number[] = [];
  for (const v of vertices) {
    if (Math.abs(v.position[0] - center.x) > span * height * 0.72) continue;
    const y = (v.position[1] - center.y) / height;
    if (y > -0.025 || y < -0.155) continue;
    let w = 0;
    for (let i = 0; i < v.skinIndices.length; i++)
      if (!nonBody.has(v.skinIndices[i])) w += v.skinWeights[i] ?? 0;
    if (w > 0.5) front.push((v.position[2] - center.z) / height);
  }
  front.sort((a, b) => a - b);
  const chest = MathUtils.clamp(
    front[Math.floor(front.length * 0.995)] ?? 0.105,
    0.074,
    0.152,
  );
  const chin = vertices
    .filter(
      (v) =>
        Math.abs(v.position[0] - center.x) < height * 0.012 &&
        v.position[2] > center.z + 0.045 * height &&
        v.skinIndices.some((i, k) => i === head && v.skinWeights[k] > 0.7),
    )
    .sort((a, b) => a.position[1] - b.position[1])[0]?.position;
  const chinY = chin
    ? MathUtils.clamp((chin[1] - center.y) / height, 0.046, 0.078)
    : 0.061;
  const chinZ = chin
    ? MathUtils.clamp((chin[2] - center.z) / height, 0.047, 0.073)
    : 0.057;
  const plans: Map<number, Map<ArmKey, Q>>[] = [];
  const owner = new Map<number, number>();
  function path(from: number, to: number) {
    const between: number[] = [];
    let node = joints[to].bone.parent;
    while (node && node !== joints[from].bone) {
      const i = index.get(node as Bone);
      if (i === undefined || joints[i].grant?.affectRotation) return;
      between.push(i);
      node = node.parent;
    }
    if (!node) return;
    return between;
  }
  const thinkingElbow = new V();
  for (const side of [1, 0]) {
    const a = arms[side];
    const { arm, elbow, wrist } = a;
    if (arm === undefined || elbow === undefined || wrist === undefined) return;
    if ([arm, elbow, wrist].some((i) => joints[i].grant?.affectRotation))
      return;
    const upperPath = path(arm, elbow),
      forePath = path(elbow, wrist);
    if (!upperPath || !forePath) return;
    for (const i of [arm, elbow, ...upperPath, ...forePath]) owner.set(i, side);
    const s = side === 0 ? 1 : -1;
    const base = rest[arm].clone().sub(center).divideScalar(height);
    const u = rest[elbow].clone().sub(rest[arm]),
      f = rest[wrist].clone().sub(rest[elbow]);
    const A = u.length() / height,
      B = f.length() / height;
    if (Math.min(A, B) < 0.04 || Math.max(A, B) > 0.32) return;
    u.normalize();
    f.normalize();
    const hand = palms.get(wrist);
    const indexTip =
      hand &&
      [...hand.gestures.think.keys()].find((i) =>
        /(人指|人差し?指|食指|index)3/i.test(
          joints[i].bone.name.normalize("NFKC"),
        ),
      );
    const length = indexTip
      ? MathUtils.clamp(
          rest[indexTip].distanceTo(rest[wrist]) / height,
          0.055,
          0.1,
        )
      : 0.08;
    const bindPalm =
      hand?.palm ??
      new V()
        .crossVectors(f, new V(0, 0, 1))
        .multiplyScalar(s)
        .normalize();
    const bindDigits = hand?.along ?? f;
    // Only drive an independent axial bone on the direct chain. The numbered
    // twist followers are siblings, evaluated exclusively by solveGrants.
    const driver = (path: number[], axis: V) =>
      path.find((i) => {
        const fixed = fixedAxes[i];
        return (
          /捩|ねじ|twist/i.test(joints[i].bone.name) &&
          (!fixed ||
            Math.abs(new V().fromArray(fixed).normalize().dot(axis)) > 0.97)
        );
      });
    const upperTwist = driver(upperPath, u),
      foreTwist = driver(forePath, f);
    const flex = new V(0, 0, 1);
    const solve = (
      goal: V,
      pole: V,
      digits: V,
      palm: V,
      gesture?: keyof PalmFrame["gestures"],
    ) => {
      const pose: Pose = new Map();
      function put(i: number, q: Q) {
        const local = rotations[i]
          .clone()
          .invert()
          .multiply(q)
          .multiply(rotations[i]);
        pose.set(i, joints[i].quat.clone().multiply(local));
      }
      const axis = goal.clone().sub(base);
      const d = MathUtils.clamp(
        axis.length(),
        Math.abs(A - B) + 0.007,
        A + B - 0.002,
      );
      axis.normalize();
      const x = (A * A - B * B + d * d) / (2 * d);
      const radial = pole.projectOnPlane(axis);
      if (radial.lengthSq() < 1e-6) radial.set(s, -1, 0).projectOnPlane(axis);
      const elbowOffset = axis
        .clone()
        .multiplyScalar(x)
        .addScaledVector(
          radial.normalize(),
          Math.sqrt(Math.max(0, A * A - x * x)),
        );
      if (gesture === "think") thinkingElbow.addVectors(base, elbowOffset);
      const upper = elbowOffset.clone().normalize(),
        fore = axis.multiplyScalar(d).sub(elbowOffset).normalize();
      const upperQ = basis(upper, fore).multiply(basis(u, flex).invert());
      const swing = new Q().setFromUnitVectors(u, upper);
      if (upperTwist !== undefined) {
        const roll = signedAngle(
          upper,
          flex.clone().applyQuaternion(swing),
          fore,
        );
        const split = new Q().setFromAxisAngle(u, roll * 0.56);
        put(upperTwist, split);
        put(arm, upperQ.clone().multiply(split.clone().invert()));
      } else put(arm, upperQ);
      const elbowQ = new Q().setFromUnitVectors(
        f,
        fore.clone().applyQuaternion(upperQ.clone().invert()),
      );
      const foreQ = upperQ.clone().multiply(elbowQ);
      // Cap the wrist swing and put pronation on the forearm, not the hand.
      const tip = digits.normalize();
      const delta = new Q().setFromUnitVectors(fore, tip);
      const bend = fore.angleTo(tip);
      if (bend > 0.62) delta.slerp(new Q(), 1 - 0.62 / bend);
      const fingerDir = fore.clone().applyQuaternion(delta);
      const roll = signedAngle(
        fingerDir,
        bindPalm.clone().applyQuaternion(foreQ).applyQuaternion(delta),
        palm,
      );
      const twist = new Q().setFromAxisAngle(
        f,
        MathUtils.clamp(roll, -2.5, 2.5),
      );
      if (foreTwist !== undefined) put(foreTwist, twist);
      else elbowQ.multiply(twist);
      put(elbow, elbowQ);
      foreQ.multiply(twist);
      const align = new Q().setFromUnitVectors(
        bindDigits.clone().applyQuaternion(foreQ),
        fingerDir,
      );
      put(wrist, foreQ.clone().invert().multiply(align).multiply(foreQ));
      if (hand && gesture)
        for (const [i, q] of hand.gestures[gesture]) {
          if (!joints[i].grant?.affectRotation)
            pose.set(i, joints[i].quat.clone().multiply(q));
        }
      return pose;
    };
    const plansForSide = new Map<number, Map<ArmKey, Q>>();
    const headY = (rest[head].y - center.y) / height;
    const out = span * 0.5;
    for (const key of armKeys) {
      const greet = key === "wave" || key === "waveOut",
        away = key === "waveOut";
      if (greet && side === 0) continue;
      const inner = side === 0;
      const support = key === "think" && inner;
      let pose: Pose;
      if (key === "open") {
        pose = solve(
          new V(s * (out + 0.071), inner ? -0.147 : -0.057, chest + 0.081),
          new V(s * 0.9, -1, 0),
          new V(-s * 0.24, 0.12, 1),
          new V(-s, -0.15, 0),
        );
      } else if (greet) {
        pose = solve(
          new V(s * (out + (away ? 0.128 : 0.09)), headY - 0.045, 0.124),
          new V(s * 0.9, -1, -0.3),
          new V(away ? -0.52 : 0.19, 1, -0.07),
          new V(0.22, 0, 1),
          "wave",
        );
      } else if (key === "think" && !inner) {
        pose = solve(
          new V(
            -0.013 - length * 0.6,
            chinY - 0.7 * length,
            Math.max(chinZ + length * 0.58 + 0.006, chest + 0.005),
          ),
          new V(-0.4, -1, 0.65),
          new V(0.66, 0.86, -1.05),
          new V(1, -0.16, -0.48),
          "think",
        );
      } else {
        const y = support
          ? MathUtils.clamp(thinkingElbow.y - 0.031, -0.155, -0.14)
          : inner
            ? -0.138
            : -0.082;
        const z = chest + (support ? 0.036 : inner ? 0.031 : 0.059);
        const aim = support
          ? Math.max(-out * 0.61, thinkingElbow.x + 0.86 * length)
          : -s * out * 0.42;
        pose = solve(
          new V(aim, y, z),
          new V(s * 0.95, inner ? -0.84 : -0.52, 0.53),
          new V(
            -s,
            support ? 0.018 : inner ? -0.04 : 0.15,
            support ? -0.9 : -0.62,
          ),
          new V(-s * 0.22, support ? 0.95 : 0.17, -1),
          "fold",
        );
      }
      for (const [i, q] of pose) {
        touched.add(i);
        if (!plansForSide.has(i)) plansForSide.set(i, new Map());
        plansForSide.get(i)!.set(key, q);
      }
    }
    plans[side] = plansForSide;
  }
  return {
    sideOf: (parent: number) => owner.get(parent),
    apply(frame: ActionFrame) {
      for (const [side, plan] of plans.entries()) {
        const mix = frame.arms[side];
        if (influence(mix) < 1e-7) continue;
        for (const [i, poses] of plan) {
          const q = joints[i].bone.quaternion;
          let total = 1;
          for (const key of armKeys) if (poses.has(key)) total -= mix[key];
          for (const key of armKeys) {
            const target = poses.get(key),
              weight = mix[key];
            if (!target || weight <= 0) continue;
            total += weight;
            q.slerp(target, Math.min(1, weight / total));
          }
        }
      }
    },
  };
}
