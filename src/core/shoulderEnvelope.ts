import { Bone, MathUtils, Quaternion, Vector3 } from "three";
import type { Pmd, Pmx } from "@noname0310/mmd-parser";

type Node = {
  category: string;
  windAmount: number;
  parentParticle: number;
  childParticles: number[];
  boneIndex: number;
  isEarHair: boolean;
  restWorldPos: Vector3;
  curr: Vector3;
};
type Sample = {
  x: number;
  depth: number;
  skin: { bone: Bone; local: Vector3; weight: number }[];
};
type Profile = { normal: Vector3; points: Sample[] };
type Contact = { face: Profile; inset: number; width: number; sweep: number };

// A shoulder capsule describes the joint, not the raised edge of a collar.
// Keep a sparse set of support vertices, one per transverse strip and face.
// Fit in the bind pose, then skin only those vertices from the animated pose.
export function buildShoulderEnvelope(
  model: Pmd | Pmx,
  bones: Bone[],
  rest: Vector3[],
  rotation: Quaternion[],
  neck: number | undefined,
  shoulderBones: (number | undefined)[],
  particles: Node[],
  boneToParticle: Int32Array,
  height: number,
) {
  if (neck === undefined) return;
  const shoulders = new Set(shoulderBones.filter((i) => i !== undefined));
  if (!shoulders.size) return;
  const origin = rest[neck].clone();
  const faces: Profile[] = [
    { normal: new Vector3(0, 0.62, 0.785).normalize(), points: [] },
    { normal: new Vector3(0, 0.38, -0.925).normalize(), points: [] },
  ];
  const bins = faces.map(
    () => new Map<number, { id: number; score: number }>(),
  );
  const locks = new Map<Node, Contact>();
  const widths = new Map<Contact, number[]>();
  const offsets = new Map<Contact, number[]>();
  const v = new Vector3(),
    axis = new Vector3();
  for (const p of particles) {
    if (p.isEarHair || p.category !== "hair" || p.parentParticle < 0) continue;
    v.subVectors(p.restWorldPos, origin).divideScalar(height);
    if (
      v.y > 0.065 ||
      v.y < -0.115 ||
      Math.abs(v.x) > 0.16 ||
      Math.abs(v.z) > 0.125 ||
      Math.abs(v.z) < 0.004
    )
      continue;
    const contact = {
      face: faces[v.z > 0 ? 0 : 1],
      inset: 0,
      width: 0,
      sweep: 0,
    };
    locks.set(p, contact);
    widths.set(contact, []);
    offsets.set(contact, []);
  }
  if (!locks.size) return;

  for (let id = 0; id < model.vertices.length; id++) {
    const vert = model.vertices[id];
    const [x, y, z] = vert.position;
    if (
      Math.abs(x - origin.x) > 0.18 * height ||
      Math.abs(y - origin.y) > 0.14 * height ||
      Math.abs(z - origin.z) > 0.15 * height
    )
      continue;
    let bone = -1,
      best = 0;
    for (let k = 0; k < 4; k++) {
      const w = vert.skinWeights[k] ?? 0;
      if (w > best) {
        bone = vert.skinIndices[k];
        best = w;
      }
    }
    if (bone < 0) continue;
    v.set(x, y, z).sub(origin).divideScalar(height);
    if (shoulders.has(bone)) {
      if (v.y > 0.04 || v.y < -0.085 || Math.abs(v.z) > 0.09) continue;
      const bin = Math.round(v.x / 0.01);
      for (let i = 0; i < faces.length; i++) {
        const score = v.dot(faces[i].normal);
        if (score > (bins[i].get(bin)?.score ?? -Infinity))
          bins[i].set(bin, { id, score });
      }
    }
    const p = particles[boneToParticle[bone]];
    if (!p) continue;
    let joint = p,
      contact = locks.get(joint);
    // A card can be weighted to a root above the shoulder but extend
    // across it. Its first mobile child determines the root's rotation.
    if (!contact && p.category === "hair" && p.childParticles.length === 1) {
      joint = particles[p.childParticles[0]];
      contact = locks.get(joint);
    }
    if (!contact) continue;
    // Measure card thickness along the contact normal, not its full width.
    // Remove the longitudinal part, including vertices past a short bone.
    axis
      .subVectors(
        joint.restWorldPos,
        particles[joint.parentParticle].restWorldPos,
      )
      .normalize();
    v.set(x, y, z).sub(joint.restWorldPos).divideScalar(height);
    const along = v.dot(axis);
    // A vertex beyond the joint sweeps an arc as its child bends. Reserve
    // a bounded allowance for this lever arm, including blended vertices.
    contact.sweep = Math.max(
      contact.sweep,
      Math.min(0.012, 0.27 * Math.abs(along)),
    );
    v.addScaledVector(axis, -along);
    widths.get(contact)!.push(Math.abs(v.x));
    offsets.get(contact)!.push(-v.dot(contact.face.normal));
  }
  if (!bins[0].size) return;
  function quantile(list: number[]) {
    list.sort((a, b) => a - b);
    return list[Math.floor((list.length - 1) * 0.96)] ?? 0;
  }
  for (const c of locks.values()) {
    c.inset = MathUtils.clamp(quantile(offsets.get(c)!), 0.006, 0.036) + 0.003;
    c.width = MathUtils.clamp(quantile(widths.get(c)!), 0.009, 0.034);
  }
  // An unweighted end bone still steers the final weighted card. Keep its
  // clearance on that joint so the free edge cannot hinge through the collar.
  for (const [p, c] of locks) {
    const base = locks.get(particles[p.parentParticle]);
    if (
      !base ||
      base.face !== c.face ||
      widths.get(c)!.length ||
      !widths.get(base)!.length
    )
      continue;
    c.inset = Math.max(c.inset, base.inset + base.sweep * 0.55);
    c.width = base.width;
    c.sweep = base.sweep;
  }
  const inv = new Quaternion();
  faces.forEach((face, i) => {
    for (const { id } of bins[i].values()) {
      const vert = model.vertices[id];
      const skin: Sample["skin"] = [];
      for (let j = 0; j < 4; j++) {
        const k = vert.skinIndices[j],
          weight = vert.skinWeights[j];
        if (!(weight > 0) || !bones[k]) continue;
        const local = new Vector3()
          .fromArray(vert.position)
          .sub(rest[k])
          .applyQuaternion(inv.copy(rotation[k]).invert());
        skin.push({ bone: bones[k], local, weight });
      }
      if (skin.length) face.points.push({ skin, x: 0, depth: 0 });
    }
  });
  const side = new Vector3(),
    pos = new Vector3();
  const normals = faces.map((f) => f.normal.clone());
  const neckBone = bones[neck];
  let h = height;
  function prepare(root: Quaternion, scale: number) {
    h = height * scale;
    origin.setFromMatrixPosition(neckBone.matrixWorld);
    side.set(1, 0, 0).applyQuaternion(root);
    for (let i = 0; i < faces.length; i++) {
      const face = faces[i],
        n = face.normal.copy(normals[i]).applyQuaternion(root);
      for (const sample of face.points) {
        pos.set(0, 0, 0);
        for (const entry of sample.skin)
          pos.addScaledVector(
            v.copy(entry.local).applyMatrix4(entry.bone.matrixWorld),
            entry.weight,
          );
        pos.sub(origin).divideScalar(h);
        sample.x = pos.dot(side);
        sample.depth = pos.dot(n);
      }
    }
  }
  // The side (front/back) is decided once in bind space. Smooth lateral
  // falloff lets the lock slide away from a raised edge without switching sides.
  function correction(p: Node, normal: Vector3) {
    const c = locks.get(p);
    if (!c) return 0;
    const n = c.face.normal;
    v.subVectors(p.curr, origin).divideScalar(h);
    const x = v.dot(side),
      depth = v.dot(n);
    let limit = -Infinity;
    for (const pt of c.face.points) {
      const edge = Math.max(0, Math.abs(x - pt.x) - c.width);
      limit = Math.max(limit, pt.depth - (edge * edge) / 0.018);
    }
    const out =
      (limit + c.inset + c.sweep * (0.25 + 0.75 * p.windAmount) - depth) * h;
    if (out <= 0) return 0;
    normal.copy(n);
    return out;
  }
  return { prepare, correction };
}
