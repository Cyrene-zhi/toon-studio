// CONTACTS=1 node test/actions.mjs file.pmx [...]
// Check mesh crossings away from shared seams on standard MMD rigs. Motion
// and visual skinning are sampled independently of the solver proxies.
import assert from "node:assert/strict";
export function checkActionContacts(T, model, mmd) {
  const bones = model.skeleton.bones;
  const n = bones.map((b) =>
    b.name
      .normalize("NFKC")
      .replace(/[\s_.-]+/g, "")
      .toLowerCase(),
  );
  const { skinIndex, skinWeight } = model.geometry.attributes;
  const groups = ["左", "右", "body"],
    point = new T.Vector3(),
    index = model.geometry.index,
    ids = new Set(),
    vs = new Map(),
    tris = groups.map(() => []),
    seg = groups.map(() => []),
    camera = new T.PerspectiveCamera();
  const type = (i) => {
    let w = 0,
      k = "";
    for (let j = 0; j < 4; j++) {
      const x = skinWeight.getComponent(i, j);
      if (x > w) {
        w = x;
        k = n[skinIndex.getComponent(i, j)];
      }
    }
    return k;
  };
  const idx = (k) =>
    /^[左右](腕|ひじ|手|親指|人指|中指|薬指|小指)/.test(k)
      ? +(k[0] === "右")
      : /^(上半身|胸|首|頭|[左右]胸|体|乳|下半身)/.test(k)
        ? 2
        : -1;
  const vertex = (i) => {
    if (!vs.has(i)) vs.set(i, new T.Vector3());
    return vs.get(i);
  };
  for (let g of model.geometry.groups) {
    const mat = model.material[g.materialIndex].name;
    for (let j = g.start; j < g.start + g.count; j += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => index.getX(j + k));
      const name = type(a);
      const k = idx(name);
      if (
        k < 0 ||
        idx(type(b)) !== k ||
        idx(type(c)) !== k ||
        /髪|发|hair/i.test(mat)
      )
        continue;
      tris[k].push({ a: vertex(a), b: vertex(b), c: vertex(c), name, mat });
      if (k < 2 && !/腕|肩/.test(name))
        for (const [v, i] of [
          [a, b],
          [a, c],
          [b, c],
        ]) {
          const id = Math.min(v, i) * skinIndex.count + Math.max(v, i);
          if (ids.has(id)) continue;
          ids.add(id);
          seg[k].push({ a: vertex(v), b: vertex(i), name, mat });
        }
    }
  }
  function tree(list) {
    const node = { box: new T.Box3() };
    if (list.length <= 10) node.list = list;
    else {
      const bounds = new T.Box3();
      for (const t of list) bounds.expandByPoint(t.a);
      const s = bounds.getSize(new T.Vector3());
      const k = s.x > s.y && s.x > s.z ? "x" : s.z > s.y ? "z" : "y";
      list.sort((a, b) => a.a[k] - b.a[k]);
      const mid = list.length >> 1;
      node.l = tree(list.slice(0, mid));
      node.r = tree(list.slice(mid));
    }
    return node;
  }
  function update(node) {
    const box = node.box.makeEmpty();
    if (node.list)
      for (const t of node.list)
        box.expandByPoint(t.a).expandByPoint(t.b).expandByPoint(t.c);
    else box.union(update(node.l)).union(update(node.r));
    return box;
  }
  const ray = new T.Ray(),
    box = new T.Box3();
  function hit(node, length) {
    if (!node.box.intersectsBox(box)) return;
    if (!node.list) return hit(node.l, length) || hit(node.r, length);
    for (const tri of node.list) {
      if (ray.intersectTriangle(tri.a, tri.b, tri.c, false, point)) {
        const d = point.distanceTo(ray.origin);
        if (d > 1e-6 && d < length - 1e-6) return tri;
      }
    }
  }

  const skin = () => {
    for (const [i, v] of vs) model.getVertexPosition(i, v);
  };
  skin();
  const bvhs = tris.map((arr) => tree(arr));
  assert(
    tris.every((t) => t.length) && seg[0].length && seg[1].length,
    "unrecognized arm or torso mesh",
  );
  let samples = 0;
  const stride = Number(process.env.STRIDE || 3);
  assert(Number.isInteger(stride) && stride > 0);
  for (const k of "wave think fold neutral think neutral fold wave fold think wave neutral".split(
    " ",
  )) {
    mmd.action.play(k);
    let frame = 0;
    do {
      mmd.update(
        1 / 60,
        {
          idle: true,
          standPose: true,
          strength: 1,
          blink: false,
          lookAt: false,
        },
        camera,
        model,
      );
      if (++frame % stride === 0 || !mmd.action.running) {
        samples++;
        skin();
        bvhs.forEach(update);
        for (const i of [0, 1])
          for (const { a, b, name, mat } of seg[i]) {
            box.makeEmpty().expandByPoint(a).expandByPoint(b);
            ray.origin.copy(a);
            ray.direction.subVectors(b, a);
            const len = ray.direction.length();
            if (len < 1e-7) continue;
            ray.direction.divideScalar(len);
            const tri = hit(bvhs[1 - i], len) || hit(bvhs[2], len);
            if (tri)
              assert.fail(
                `${k} frame ${frame}: ${mat} / ${name} intersects ${tri.mat} / ${tri.name}`,
              );
          }
      }
    } while (mmd.action.running);
  }

  return {
    samples,
    triangles: tris.map((t) => t.length),
    edges: seg.slice(0, 2).map((t) => t.length),
  };
}
