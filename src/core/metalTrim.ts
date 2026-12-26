import * as T from "three";
import type { Report } from "./types";
import type { Source } from "./materialAnalyzer";

// 一张底色图经常被脸、头发、衣服和饰品同时使用。只在本槽实际引用的三角形内取样。
const protectedName =
  /\b(?:nonmetal(?:lic)?|non metal(?:lic)?|skin|face|eyes?|lashes|brows?|iris|teeth|hair|bangs|fur|silk|fabric|cloth|lace|leather|gems?|jewels?|glass|crystals?|pearls?|wings?|flowers?)\b|非金[属屬]|肤|膚|肌|脸|臉|顔|顏|颜|眼|目|瞳|唇|嘴|眉|睫|齿|歯|牙|头发|发(?!饰|飾)|髪(?!饰|飾)|髮(?!饰|飾)|绒|布料|蕾丝|袜|紗|纱|水晶|晶体|宝石|寶石|玻璃|珍珠|羽|翼|花|クリスタル/;
const accessory =
  /\b(?:ornaments?|accessor(?:y|ies)|jewelry|trim|buckles?|clasps?|rings?|earrings?|pendants?|chains?|buttons?|brooch|armor)\b|饰|飾|耳[环環]|戒指|[项項]链|[链鏈]|扣|徽章|胸针|胸針|手镯|手鐲|ピアス|指輪/;
const atlas =
  /^(?:体|體|衣|裙|胴|身体|身體|body|costume|outfit|dress|skirt|mesh|material|default|pmd|object|model)(?:\s|$)/;
function pixels(map: T.Texture) {
  const c = document.createElement("canvas");
  c.width = Math.min(1024, map.image.width);
  c.height = Math.min(1024, map.image.height);
  try {
    const ctx = c.getContext("2d")!;
    ctx.drawImage(map.image, 0, 0, c.width, c.height);
    return ctx.getImageData(0, 0, c.width, c.height);
  } catch {
    return null;
  } finally {
    c.width = c.height = 0;
  }
}

type Slot = { src: Source; report: Report };
export function findMetalTrim(mesh: T.Mesh, slots: Slot[]) {
  const g = mesh.geometry;
  const idx = g.index?.array;
  const { position: pos, normal, uv } = g.attributes;
  if (!idx || !uv || !normal || !slots.some((s) => s.src.userData.mmd)) return;
  if (!g.boundingBox) g.computeBoundingBox();
  const size = g.boundingBox!.getSize(new T.Vector3()).length();
  if (!(size > 0)) return;

  const parent = new Uint32Array(pos.count);
  const weights = new Uint8Array(pos.count);
  const images = new Map<T.Texture, ImageData | null>();
  function root(i: number) {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  }
  for (const group of g.groups) {
    const { src, report } = slots[group.materialIndex ?? 0];
    if (
      !src.map ||
      !src.visible ||
      src.opacity < 0.999 ||
      report.mode === "blend" ||
      report.mmdMetal ||
      src.userData.sphereMode === 1 ||
      report.surface === "skin" ||
      report.surface === "face"
    )
      continue;
    const words = src.name
      .normalize("NFKC")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .replace(/[^\p{L}]+/gu, " ")
      .trim();
    const ornament = accessory.test(words);
    // 服装的叠加球图常用于珠光和彩色晶面。仅独立饰品可在原球图上再推断。
    if (
      protectedName.test(words) ||
      (!ornament && ((words && !atlas.test(words)) || src.userData.sphereMode)) ||
      /gem|jewel|crystal|hair|宝石|寶石|水晶/i.test(
        src.userData.sphereName ?? "",
      )
    )
      continue;
    const { start, count } = group;
    const end = Math.min(start + count, idx.length);
    if (count < 9) continue;
    if (!images.has(src.map)) {
      if (images.size >= 4) images.clear();
      images.set(src.map, pixels(src.map));
    }
    const img = images.get(src.map);
    if (!img) continue;
    const { width, height, data } = img;
    // 按共用顶点拆分连通块，独立小件和大面积衣料分别判断。
    for (let k = start; k < end; k++) parent[idx[k]] = idx[k];
    for (let k = start; k + 2 < end; k += 3) {
      const a = root(idx[k]);
      parent[root(idx[k + 1])] = a;
      parent[root(idx[k + 2])] = a;
    }
    const pieces = new Map<
      number,
      {
        box: T.Box3;
        n: T.Vector3;
        faces: number;
        gold: number;
        silver: number;
        mask: number;
      }
    >();
    const tmp = new T.Vector3();
    for (let k = start; k + 2 < end; k += 3) {
      const id = root(idx[k]);
      let piece = pieces.get(id);
      if (!piece) {
        piece = {
          box: new T.Box3(),
          n: new T.Vector3(),
          faces: 0,
          gold: 0,
          silver: 0,
          mask: 0,
        };
        pieces.set(id, piece);
      }
      let u = 0,
        v = 0;
      for (let j = k; j < k + 3; j++) {
        const i = idx[j];
        piece.box.expandByPoint(tmp.fromBufferAttribute(pos, i));
        piece.n.add(tmp.fromBufferAttribute(normal, i));
        u += uv.getX(i) / 3;
        v += uv.getY(i) / 3;
      }
      // MMD 贴图按 RepeatWrapping、flipY=false 读取。这里只筛候选，着色时使用原图。
      if (!Number.isFinite(u) || !Number.isFinite(v)) {
        piece.faces++;
        continue;
      }
      const fu = u - Math.floor(u);
      const fv = v - Math.floor(v);
      const px = Math.min(width - 1, Math.max(0, Math.floor(fu * width)));
      const py = Math.min(height - 1, Math.max(0, Math.floor(fv * height)));
      const p = 4 * (py * width + px);
      const r = data[p],
        green = data[p + 1],
        b = data[p + 2];
      piece.faces++;
      // 鲜黄橙色的流苏、绳结也常是小曲面。自动判断只统计带浅色反射的金色，
      // 避开混合图集里的浅桃肤色。明确的金属命名与手动颜色筛选不受此限制。
      if (
        data[p + 3] >= 128 &&
        r >= green - 5 &&
        r > 94 &&
        r - b >= 26 &&
        r - b < 0.72 * r &&
        (ornament || r < 220 || r - green < (r - b) * 0.46) &&
        green - b > 15 &&
        r - green < (r - b) * 0.59
      )
        piece.gold++;
      if (
        data[p + 3] >= 128 &&
        r >= 64 &&
        r < 220 &&
        b - r > 6 &&
        b - r < 55 &&
        green > r &&
        b >= green - 3
      )
        piece.silver++;
    }
    let fittings = 0;
    for (const part of pieces.values()) {
      const span = part.box.getSize(tmp).length() / size;
      const curve = 1 - part.n.length() / (3 * part.faces);
      const ratio = part.gold / part.faces;
      // 连通块需同时具有金色采样、局部尺度和曲面证据。大块黄色平布不自动金属化。
      if (
        part.gold >= 3 &&
        ratio >= (ornament ? 0.22 : 0.52) &&
        span > 0 &&
        span < 0.21 &&
        (curve > 0.012 || (ornament && span < 0.06)) &&
        (ornament || pieces.size > 1 || ratio < 0.7)
      )
        part.mask = 255;
      // 银灰件要有明显立体截面，普通图集还需出现多个细长零件，避免把白衣和灰布提亮。
      if (
        part.silver >= 10 &&
        part.silver > 0.56 * part.faces &&
        curve > 0.21 &&
        span > 0 &&
        span < 0.09
      ) {
        const [long, middle, short] = tmp.toArray().sort((a, b) => b - a);
        if (middle > 0 && short > 0.08 * middle && long > 3.2 * middle) {
          part.mask = 128;
          fittings++;
        }
      }
    }
    for (let k = start; k < end; k++) {
      const mask = pieces.get(root(idx[k]))?.mask;
      if (mask && (mask === 255 || ornament || fittings >= 2)) {
        weights[idx[k]] = mask;
        report.mmdMetal = "trim";
      }
    }
  }
  if (slots.some((s) => s.report.mmdMetal === "trim"))
    g.setAttribute("metalTrim", new T.BufferAttribute(weights, 1, true));
}
