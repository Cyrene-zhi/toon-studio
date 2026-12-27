// 固定头部、模型朝 +Z 时，在每个前发顶点的 XY 位置求最前方面部三角形的深度。
// 记录相对无风参考姿态新增的穿入。对耳侧、后脑或没有明确材质分区的模型不做判定。
export function faceProbe(model, height) {
  const { geometry: g, material: m } = model;
  const hair = new Set();
  const grid = new Map();
  const pitch = height / 160;
  const point = model.position.clone();
  const vertex = (i) =>
    model.getVertexPosition(i, point).applyMatrix4(model.matrixWorld).clone();
  const cell = (x) => Math.floor(x / pitch);
  const key = (i, j) => i * 4096 + j;
  for (const group of g.groups) {
    const name = m[group.materialIndex].name;
    const face = /^(face|颜|顏|MI_Eye|白目|目|bai)$/i.test(name);
    if (!face && !/^前[发髪髮]$/.test(name)) continue;
    for (let f = group.start; f < group.start + group.count; f += 3) {
      const ids = [0, 1, 2].map((k) => g.index.getX(f + k));
      if (!face) {
        for (const i of ids) hair.add(i);
        continue;
      }
      const [a, b, c] = ids.map(vertex);
      const den = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
      if (Math.abs(den) < 1e-12) continue;
      const tri = { a, b, c, den };
      for (
        let i = cell(Math.min(a.x, b.x, c.x));
        i <= cell(Math.max(a.x, b.x, c.x));
        i++
      )
        for (
          let j = cell(Math.min(a.y, b.y, c.y));
          j <= cell(Math.max(a.y, b.y, c.y));
          j++
        ) {
          const k = key(i, j);
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k).push(tri);
        }
    }
  }
  if (!hair.size || !grid.size) return null;
  function depth(vi) {
    const { x, y, z } = vertex(vi);
    let front = -Infinity;
    for (const { a, b, c, den } of grid.get(key(cell(x), cell(y))) || []) {
      const u = ((b.y - c.y) * (x - c.x) + (c.x - b.x) * (y - c.y)) / den;
      const v = ((c.y - a.y) * (x - c.x) + (a.x - c.x) * (y - c.y)) / den;
      if (u >= 0 && v >= 0 && u + v <= 1)
        front = Math.max(front, u * a.z + v * b.z + (1 - u - v) * c.z);
    }
    return ((front - z) / height) * 100;
  }
  const visible = [...hair].filter((i) => depth(i) <= 0);
  let worst = 0;
  const crossed = new Set();
  return {
    record() {
      for (const i of visible) {
        const distance = depth(i);
        if (distance > 0.01) crossed.add(i);
        worst = Math.max(worst, distance);
      }
    },
    result() {
      return {
        tested: visible.length,
        excluded: hair.size - visible.length,
        crossed: crossed.size,
        worst: +worst.toFixed(4),
      };
    },
  };
}
