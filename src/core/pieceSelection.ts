import * as T from "three";

// MMD 导入器按材质生成一个 group。只为点中的 group 建连通表，动画不改变拓扑。
export interface Piece {
  mesh: T.Mesh;
  slot: number;
  number: number;
  total: number;
  faces: number[];
}
const cache = new WeakMap<T.GeometryGroup, Piece[]>();

function components(mesh: T.Mesh, group: T.GeometryGroup) {
  const g = mesh.geometry,
    pos = g.attributes.position;
  const n = group.count / 3;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  function root(i: number) {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  }
  // UV 缝两侧可能使用不同顶点编号。按绑定姿态下完全重合的边连接，
  // 不跨材质、不按近似距离合并，也不连接仅在一个角上接触的饰件。
  const welded = new Map<string, number>();
  const remap = new Map<number, number>();
  function vertex(i: number) {
    const vi = g.index ? g.index.getX(i) : i;
    const known = remap.get(vi);
    if (known !== undefined) return known;
    const key = [pos.getX(vi), pos.getY(vi), pos.getZ(vi)].join(",");
    const id = welded.get(key) ?? vi;
    welded.set(key, id);
    remap.set(vi, id);
    return id;
  }
  const edges = new Map<number, number>();
  function edge(a: number, b: number, face: number) {
    const key = Math.min(a, b) * pos.count + Math.max(a, b);
    const other = edges.get(key);
    if (other === undefined) edges.set(key, face);
    else parent[root(face)] = root(other);
  }
  for (let i = 0; i < n; i++) {
    const off = group.start + i * 3;
    const a = vertex(off),
      b = vertex(off + 1),
      c = vertex(off + 2);
    if (a === b || b === c || a === c) continue;
    edge(a, b, i);
    edge(b, c, i);
    edge(c, a, i);
  }
  const pieces = new Map<number, Piece>(),
    table: Piece[] = [];
  for (let i = 0; i < n; i++) {
    const id = root(i),
      face = group.start / 3 + i;
    let piece = pieces.get(id);
    if (!piece) {
      piece = {
        mesh,
        slot: group.materialIndex ?? 0,
        number: pieces.size + 1,
        total: 0,
        faces: [],
      };
      pieces.set(id, piece);
    }
    piece.faces.push(face);
    table.push(piece);
  }
  for (const piece of pieces.values()) piece.total = pieces.size;
  return table;
}

export function pieceAt(hit: T.Intersection): Piece | undefined {
  const mesh = hit.object,
    face = hit.faceIndex;
  if (!(mesh instanceof T.Mesh) || face == null) return;
  const group = mesh.geometry.groups.find(
    (g: T.GeometryGroup) => g.start <= face * 3 && face * 3 < g.start + g.count,
  );
  if (!group) return;
  let table = cache.get(group);
  if (!table || table[0]?.mesh !== mesh) {
    table = components(mesh, group);
    cache.set(group, table);
  }
  return table[face - group.start / 3];
}

export function selectPiece(previous: Piece[], next: Piece, additive: boolean) {
  if (!additive) return [next];
  return previous.includes(next)
    ? previous.filter((piece) => piece !== next)
    : [...previous, next];
}

// 只在绘制预览时临时分组。共享顶点不串色，原始索引、蒙皮、材质和导出保持不变。
export class PiecePreview {
  private readonly original: T.GeometryGroup[];
  private readonly tinted: T.GeometryGroup[] = [];
  private readonly alone: T.GeometryGroup[] = [];
  private readonly highlights = new Map<number, T.Material>();
  private readonly selected = new Set<number>();
  private readonly slots = new Set<number>();
  readonly mesh: T.Mesh;

  constructor(
    pieces: Piece[],
    public isolated: boolean,
  ) {
    this.mesh = pieces[0].mesh;
    this.original = this.mesh.geometry.groups;
    const offset = (this.mesh.material as T.Material[]).length;
    for (const piece of pieces) {
      this.slots.add(piece.slot);
      for (const face of piece.faces) this.selected.add(face);
    }
    for (const g of this.original) {
      const slot = g.materialIndex ?? 0;
      if (!this.slots.has(slot)) {
        this.tinted.push(g);
        continue;
      }
      const end = g.start + g.count;
      for (let start = g.start; start < end;) {
        const picked = this.selected.has(start / 3);
        let stop = start + 3;
        while (stop < end && this.selected.has(stop / 3) === picked) stop += 3;
        const count = stop - start;
        this.tinted.push({
          start,
          count,
          materialIndex: picked ? slot + offset : slot,
        });
        if (picked) this.alone.push({ start, count, materialIndex: slot });
        start = stop;
      }
    }
  }
  includes(hit: T.Intersection) {
    return (
      hit.object === this.mesh &&
      hit.faceIndex != null &&
      this.selected.has(hit.faceIndex)
    );
  }
  // 在 use("main") 之后调用。此处 material 为该帧新建的材质数组。
  begin() {
    const materials = this.mesh.material as T.Material[];
    if (!this.isolated) {
      const offset = materials.length;
      for (const slot of this.slots) {
        let tint = this.highlights.get(slot);
        if (!tint) {
          const src = materials[slot];
          tint = src.clone();
          tint.customProgramCacheKey = () =>
            src.customProgramCacheKey() + "-piece";
          tint.onBeforeCompile = (shader, gl) => {
            src.onBeforeCompile(shader, gl);
            shader.fragmentShader = shader.fragmentShader.replace(
              "#include <opaque_fragment>",
              "outgoingLight = mix(outgoingLight, vec3(.015,1.,.74), .62);\n#include <opaque_fragment>",
            );
          };
          this.highlights.set(slot, tint);
        }
        materials[offset + slot] = tint;
      }
    }
    this.mesh.geometry.groups = this.isolated ? this.alone : this.tinted;
  }
  afterColor() {
    if (!this.isolated) this.restore();
  }
  restore() {
    this.mesh.geometry.groups = this.original;
  }
  dispose() {
    for (const m of this.highlights.values()) m.dispose();
    this.highlights.clear();
  }
}
