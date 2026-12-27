import { MathUtils, Quaternion, Vector3 } from "three";

// Work from the installed rig's palm frame. A PMX local X axis is not
// necessarily the hinge axis of a finger, even on the opposite hand.
const digits = [
  /(?:人差[し]?指|人指|食指|index)([123])$/,
  /(?:中指|middle)([123])$/,
  /(?:薬指|藥指|无名指|無名指|ring)([123])$/,
  /(?:小指|pinky|little)([123])$/,
  /(?:親指|拇指|thumb)([012])$/,
];

// Signed elevations in the model's sagittal plane. The elbow rests a
// little behind the shoulder, with the forearm relaxed towards the front.
export const upperRest = -0.035;
export const foreRest = 0.085;

export type PalmFrame = {
  along: Vector3;
  palm: Vector3;
  gestures: Record<"wave" | "think" | "fold", Map<number, Quaternion>>;
};

export function relaxedHands(
  arms: { arm?: number; elbow?: number; wrist?: number }[],
  children: number[][],
  names: string[],
  rest: Vector3[],
  rotations: Quaternion[],
  drop: number,
) {
  const palms = new Map<number, PalmFrame>();
  const fingertips = new Map<number, number>();
  const offsets = new Map<number, Quaternion>();
  function rotate(i: number, axis: Vector3, angle: number) {
    if (axis.lengthSq() < 1e-10 || Math.abs(angle) < 1e-5) return;
    const local = axis
      .normalize()
      .applyQuaternion(rotations[i].clone().invert());
    const q = offsets.get(i) ?? new Quaternion();
    offsets.set(i, q.multiply(new Quaternion().setFromAxisAngle(local, angle)));
  }
  const pitch = [0, 0];
  const zAxis = new Vector3(0, 0, 1);
  const elevation = (v: Vector3) => Math.atan2(v.z, -v.y);
  for (const [sideIndex, { arm, elbow, wrist }] of arms.entries()) {
    if (arm === undefined || elbow === undefined) continue;
    const side = sideIndex === 0 ? 1 : -1;
    const upper = rest[elbow]
      .clone()
      .sub(rest[arm])
      .applyAxisAngle(zAxis, -side * drop);
    if (upper.lengthSq() < 1e-10) continue;
    const correction = MathUtils.clamp(
      elevation(upper) - upperRest,
      -0.2,
      0.24,
    );
    pitch[sideIndex] = correction;
    if (wrist === undefined) continue;
    const fore = rest[wrist].clone().sub(rest[elbow]).normalize();
    if (fore.lengthSq() < 1e-10) continue;
    // Rotate around the dropped arm's transverse axis, even on T-pose rigs.
    const lowered = fore.clone().applyAxisAngle(zAxis, -side * drop);
    const hinge = new Vector3(1, 0, 0).applyAxisAngle(zAxis, side * drop);
    rotate(
      elbow,
      hinge,
      MathUtils.clamp(elevation(lowered) - correction - foreRest, -0.25, 0.2),
    );
    const fingers = digits.map(() => new Map<number, number>());
    const pending = [...children[wrist]];
    const visited = new Set<number>();
    while (pending.length) {
      const i = pending.pop()!;
      if (visited.has(i)) continue;
      visited.add(i);
      const name = names[i].replace(/[lr]$/, "");
      digits.forEach((re, k) => {
        const match = name.match(re);
        if (match) fingers[k].set(Number(match[1]), i);
      });
      pending.push(...children[i]);
    }
    const index = fingers[0].get(1),
      middle = fingers[1].get(1),
      little = fingers[3].get(1);
    if (index === undefined || middle === undefined || little === undefined)
      continue;
    const along = rest[middle].clone().sub(rest[wrist]).normalize();
    const across = rest[index].clone().sub(rest[little]).normalize();
    const palm = new Vector3().crossVectors(along, across).multiplyScalar(side);
    if (palm.lengthSq() < 0.36) continue;
    palm.normalize();
    fingertips.set(wrist, fingers[1].get(3) ?? fingers[1].get(2) ?? middle);
    // Keep the wrist in the forearm frame. Align wrist → middle knuckle
    // before a small relaxation and a separate twist around the palm's axis.
    const bend = along.angleTo(fore);
    rotate(wrist, zAxis.clone(), -side * 0.055);
    rotate(
      wrist,
      new Vector3().crossVectors(along, fore),
      Math.min(0.28, bend * 0.85),
    );
    const lateral = new Vector3(-along.y, along.x, 0).normalize();
    const roll = Math.atan2(-side * across.dot(lateral), across.z);
    rotate(
      wrist,
      along.clone(),
      side * MathUtils.clamp(0.08 - roll, -0.58, 0.58),
    );

    const gestures: PalmFrame["gestures"] = {
      wave: new Map(),
      think: new Map(),
      fold: new Map(),
    };
    palms.set(wrist, { along, palm, gestures });
    fingers.forEach((joints, digit) => {
      const thumb = digit === 4;
      for (const [j, id] of joints) {
        const next = joints.get(j + 1),
          prev = joints.get(j - 1);
        if (next === undefined && prev === undefined) continue;
        const dir =
          next !== undefined
            ? rest[next].clone().sub(rest[id]).normalize()
            : rest[id].clone().sub(rest[prev!]).normalize();
        const grip = thumb
          ? palm.clone().multiplyScalar(-0.22).sub(across).normalize()
          : palm;
        const axis = new Vector3().crossVectors(dir, grip);
        const target = thumb
          ? [0.11, 0.2, 0.22][j]
          : [0, 0.18, 0.58, 0.26][j] * (1 + digit * 0.155);
        const incoming =
          prev !== undefined
            ? rest[id].clone().sub(rest[prev]).normalize()
            : along;
        const bent = Math.max(0, dir.dot(grip) - incoming.dot(grip));
        if (!thumb && j === 1) {
          // Keep the four projected fingertips distinct without stretching the hand.
          const splay = [0.046, 0.015, -0.032, -0.085][digit];
          rotate(id, palm.clone(), side * splay);
        }
        rotate(id, axis.clone(), Math.max(0, target - bent));
        if (axis.lengthSq() < 1e-10) continue;
        const inv = rotations[id].clone().invert();
        axis.normalize().applyQuaternion(inv);
        for (const key of ["wave", "think", "fold"] as const) {
          const wave = key === "wave",
            think = key === "think";
          const spread = thumb
            ? 0
            : (wave
                ? [0.14, 0.045, -0.055, -0.17]
                : [0.04, 0.015, -0.025, -0.06])[digit];
          const angle = thumb
            ? (think ? [0.08, 0.17, 0.12] : [0.16, 0.19, 0.13])[j]
            : wave
              ? [0, 0.05, 0.09, 0.055][j]
              : think && digit > 0
                ? [0, 0.56, 1.1, 0.57][j]
                : (think ? [0, 0.13, 0.24, 0.14] : [0, 0.19, 0.4, 0.16])[j] *
                  (1 + 0.09 * digit);
          const q = new Quaternion().setFromAxisAngle(
            axis,
            Math.max(0, angle - bent),
          );
          if (j === 1 && !thumb)
            q.premultiply(
              new Quaternion().setFromAxisAngle(
                palm.clone().applyQuaternion(inv),
                side * spread,
              ),
            );
          gestures[key].set(id, q);
        }
      }
    });
  }
  return { offsets, fingertips, pitch, palms };
}
