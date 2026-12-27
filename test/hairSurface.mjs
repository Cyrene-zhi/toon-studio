// 以主权重所在骨骼的链深分组，观察蒙皮表面。距离均为身高百分比。
// 多分支按最长深度归一化，根段包含首段骨骼绑定的发片，并非头部锚点。
export function sampleHair(model, pivot, height, hair, mmd, center) {
  const { skinIndex, skinWeight } = model.geometry.attributes;
  const bones = model.skeleton.bones;
  const depths = new Map();
  for (const chain of hair) {
    const ids = mmd.getChainBoneIndices(chain.key);
    const nodes = new Set(ids.map((id) => bones[id]));
    for (const id of ids) {
      let depth = 0;
      for (let b = bones[id].parent; nodes.has(b); b = b.parent) depth++;
      depths.set(id, depth / Math.max(1, chain.line.length - 1));
    }
  }
  const regions = [[], [], []];
  for (let vi = 0; vi < skinIndex.count; vi++) {
    let best = 0;
    for (let k = 1; k < 4; k++)
      if (skinWeight.getComponent(vi, k) > skinWeight.getComponent(vi, best))
        best = k;
    const u = depths.get(skinIndex.getComponent(vi, best));
    if (u !== undefined && skinWeight.getComponent(vi, best) >= 0.5)
      regions[Math.min(2, Math.floor(u * 3))].push(vi);
  }
  const p = model.position.clone();
  function surface(vi, axis) {
    model.getVertexPosition(vi, p);
    return pivot
      .worldToLocal(model.localToWorld(p))
      .multiplyScalar(100 / height)
      .sub(axis);
  }
  const ref = center();
  const groups = regions.map((ids) => {
    const points = [];
    for (
      let i = 0;
      i < ids.length;
      i += Math.max(1, Math.ceil(ids.length / 600))
    ) {
      const vi = ids[i];
      const { x, y, z } = surface(vi, ref);
      points.push({ vi, x, y, z, radius: Math.hypot(x, z) });
    }
    return {
      vertices: ids.length,
      points,
      peak: 0,
      peakFrame: 0,
      spread: 0,
      rise: 0,
    };
  });
  return {
    record(frame, axis) {
      for (const g of groups) {
        let shift = 0,
          outward = 0,
          up = 0;
        for (const a of g.points) {
          const v = surface(a.vi, axis);
          if (!Number.isFinite(v.x + v.y + v.z))
            throw Error("Invalid skinned vertex");
          shift += Math.hypot(v.x - a.x, v.z - a.z);
          outward += Math.hypot(v.x, v.z) - a.radius;
          up += v.y - a.y;
        }
        const count = g.points.length || 1;
        if (shift / count > g.peak) {
          g.peak = shift / count;
          g.peakFrame = frame;
        }
        g.spread = Math.max(g.spread, outward / count);
        g.rise = Math.max(g.rise, up / count);
      }
    },
    result() {
      return groups.map(
        ({ vertices, points, peak, peakFrame, spread, rise }, i) => ({
          zone: ["root", "mid", "tip"][i],
          vertices,
          sampled: points.length,
          peak: +peak.toFixed(3),
          peakFrame,
          spread: +spread.toFixed(3),
          rise: +rise.toFixed(3),
        }),
      );
    },
  };
}
