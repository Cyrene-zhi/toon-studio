import * as T from "three";
import type { Report } from "./types";
export type Source = T.MeshStandardMaterial & {
  isMToonMaterial?: boolean;
  isOutline?: boolean;
  outlineWidthFactor?: number;
};
const stats = new WeakMap<T.Texture, [number, number]>();
const rgbaCache = new WeakMap<T.Texture, Uint8ClampedArray | null>();
const peaks = new WeakMap<T.Texture, number>();
// 只为材质检查提供抽样提示，实际渲染始终使用原图。
function weakMetal(m: Source) {
  const map = m.metalnessMap;
  if (!map) return undefined;
  if (!peaks.has(map)) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    try {
      const ctx = canvas.getContext("2d")!;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(map.image, 0, 0, 128, 128);
      const rgba = ctx.getImageData(0, 0, 128, 128).data;
      let peak = 0;
      for (let i = 2; i < rgba.length; i += 4) peak = Math.max(peak, rgba[i]);
      peaks.set(map, peak / 255);
    } catch {
      return undefined;
    } finally {
      canvas.width = canvas.height = 0;
    }
  }
  return peaks.get(map)! * m.metalness < 0.5;
}
function getRgba(
  map: T.Texture,
  errors: string[],
): Uint8ClampedArray | null {
  if (rgbaCache.has(map)) return rgbaCache.get(map)!;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  try {
    const ctx = c.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(map.image, 0, 0, 128, 128);
    const data = ctx.getImageData(0, 0, 128, 128).data;
    rgbaCache.set(map, data);
    return data;
  } catch {
    errors.push("无法采样透明度 " + (map.name || "嵌入纹理"));
    rgbaCache.set(map, null);
    return null;
  } finally {
    c.width = c.height = 0;
  }
}
function sample(map: T.Texture, errors: string[]): [number, number] {
  if (stats.has(map)) return stats.get(map)!;
  const pixels = getRgba(map, errors);
  if (!pixels) return [1, 1];
  let total = 0,
    semi = 0;
  for (let i = 3; i < pixels.length; i += 4) {
    const a = pixels[i] / 255;
    if (a < 0.98) total++;
    if (a > 0.05 && a < 0.95) semi++;
  }
  const s: [number, number] = [total / 16384, semi / 16384];
  stats.set(map, s);
  return s;
}
// 多材质共用图集时（如 PMX 共用 纱.png），仅采样当前材质槽 UV 覆盖的三角面，
// 避免不透明发饰被同图集的薄纱拖成镂空，也避免真正的半透薄纱被当成 mask 切碎。
function sampleMaterialUv(
  o: T.Mesh,
  m: Source,
  map: T.Texture,
  errors: string[],
): [number, number] {
  const g = o.geometry;
  const uv = g.attributes.uv;
  if (!Array.isArray(o.material) || g.groups.length <= 1 || !uv)
    return sample(map, errors);
  const mi = o.material.indexOf(m);
  if (mi < 0) return sample(map, errors);
  const groups = g.groups.filter((grp) => grp.materialIndex === mi && grp.count >= 3);
  if (!groups.length) return sample(map, errors);
  const pixels = getRgba(map, errors);
  if (!pixels) return [1, 1];
  const idx = g.index;
  const repeatS = map.wrapS !== T.ClampToEdgeWrapping;
  const repeatT = map.wrapT !== T.ClampToEdgeWrapping;
  const wrap = (v: number, rep: boolean) =>
    rep ? ((v % 1) + 1) % 1 : Math.min(1, Math.max(0, v));
  const barys: [number, number, number][] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
    [1 / 3, 1 / 3, 1 / 3],
    [0.6, 0.2, 0.2],
    [0.2, 0.6, 0.2],
    [0.2, 0.2, 0.6],
  ];
  const totalTris = groups.reduce((s, grp) => s + Math.floor(grp.count / 3), 0);
  const step = Math.max(1, Math.floor(totalTris / 160));
  let total = 0,
    semi = 0,
    count = 0,
    triCursor = 0;
  for (const grp of groups) {
    const tris = Math.floor(grp.count / 3);
    for (let t = 0; t < tris; t++, triCursor++) {
      if (triCursor % step !== 0) continue;
      const base = grp.start + t * 3;
      const i0 = idx ? idx.getX(base) : base;
      const i1 = idx ? idx.getX(base + 1) : base + 1;
      const i2 = idx ? idx.getX(base + 2) : base + 2;
      const u0 = uv.getX(i0), v0 = uv.getY(i0);
      const u1 = uv.getX(i1), v1 = uv.getY(i1);
      const u2 = uv.getX(i2), v2 = uv.getY(i2);
      for (const [b0, b1, b2] of barys) {
        const uu = wrap(u0 * b0 + u1 * b1 + u2 * b2, repeatS);
        const vv = wrap(v0 * b0 + v1 * b1 + v2 * b2, repeatT);
        const px = Math.min(127, Math.floor(uu * 128));
        const py = Math.min(127, Math.floor((map.flipY ? 1 - vv : vv) * 128));
        const a = pixels[(py * 128 + px) * 4 + 3] / 255;
        if (a < 0.98) total++;
        if (a > 0.05 && a < 0.95) semi++;
        count++;
      }
    }
  }
  return count ? [total / count, semi / count] : sample(map, errors);
}
// 先排除共用脸部图集的眼、眉、嘴与常见服装饰品，再看部位。单材质网格才参考物体名。
function surface(o: T.Mesh, m: Source, merged: boolean): Report["surface"] {
  const name = [m.name, Array.isArray(o.material) ? "" : o.name]
    .join(" ")
    .normalize("NFKC")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^\p{L}]+/gu, " ");
  if (
    /\b(?:eyes?|eyelids?|lids?|lashes|eyelashes|eyebrows?|brows?|iris|pupil|sclera|mouth|lips?|teeth|tongue|hair|bangs|cloth|dress|coat|shirt|pants|skirt|hat|cap|ribbon|bow|belt|bag|gloves?|sleeves?|shoes?|boots?|armor|metal|mask|nails?|wood|leather|weapon|sword|wing|tail|horn|watch|clock|headphones)\b|目|眼|瞳|眉|睫|口腔|嘴|唇|牙|歯|齿|舌|髮|发|髪|衣|饰|飾|裙|裤|褲|帽|带|帶|袜|袖|甲|靴|鞋|剑|劍|翼|尾|表/.test(
      name,
    )
  )
    return "standard";
  if (/\b(?:face|facial|faceskin)\b|[颜顔顏](?!色|料)|面部|脸|臉/.test(name))
    return "face";
  if (/\b(?:skin|bodyskin|complexion)\b|肌|皮肤|皮膚|肤色/.test(name))
    return "skin";

  // 身体网格可能同时包含衣料，未知图集仅对有贴图或顶点色的候选像素做柔光。
  const body =
    /\b(?:body|arms?|forearms?|legs?|hands?|shoulders?|neck|torso|chest)\b|身体|身體|手臂|胳膊|肩|胴|腕|脚|腿|胸/.test(
      name,
    );
  const generic = /^(?:mesh|object|material|default|geo|node|\s)*$/.test(name);
  if (body || ((merged || generic) && (m.map || o.geometry.attributes.color)))
    return "mixed";
  return "standard";
}
// 明确的金属命名不依赖球图。底色图经常被头发、首饰和宝石共用，不按其文件名判定。
function mmdMetal(m: Source, mode: Report["mode"]): Report["mmdMetal"] {
  const { envMap, envMode, mmd } = m.userData;
  if (
    !mmd ||
    m.userData.sphereMode === 1 ||
    mode === "blend" ||
    m.opacity < 0.999
  )
    return;
  const words = (s: string) =>
    s
      .normalize("NFKC")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
      .toLowerCase()
      .replace(/[^\p{L}]+/gu, " ");
  const name = words(m.name);
  const add = envMode === 2 && envMap instanceof T.Texture;
  const sphere = words(
    (add ? envMap.name : (m.userData.sphereName ?? "")).replace(/\.[^.]+$/, ""),
  );
  // 冲突标记优先保护，避免把共用球图的眼、肤、织物、晶体当成金属。
  const protectedPart =
    /\b(?:nonmetal(?:lic)?|non metal(?:lic)?|gems?|gemstones?|jewels?|crystals?|diamonds?|glass|pearls?|eyes?|eyelids?|eyelashes|eyebrows?|iris|pupil|sclera|face|skin|hair|bangs|lips?|cloth|fabric|silk|lace|dress|skirt|wings?)\b|非金[属屬]|宝石|寶石|水晶|晶体|晶體|玻璃|钻石|鑽石|珍珠|眼|目|瞳|眉|睫|脸|臉|顔|顏|肌|肤|膚|唇|髪|髮|发|布料|蕾丝|蕾絲|裙|羽翼|クリスタル|ガラス/;
  if (protectedPart.test(name) || protectedPart.test(sphere)) return;
  const metal =
    /\b(?:metals?|metallic|steel|chrome|brass|bronze|copper|gold|silver|iron)\b|金[属屬]|黄铜|黃銅|青铜|青銅|镀金|鍍金|メタル/;
  if (metal.test(name)) return add ? "material" : "procedural";
  if (add && metal.test(sphere)) return "sphere";
}
// 仅自动匹配明确发光/光环/月桂发饰叶关键词，避免误伤普通发夹、布料或金属环。
function mmdGlow(m: Source, mode: Report["mode"]) {
  if (!m.userData.mmd || mode === "blend" || m.opacity < 0.999) return false;
  const name = m.name.normalize("NFKC").toLowerCase();
  return /\b(?:halo|light ?halo|emissive)\b|光[环環]|发饰叶|髮飾葉|発光|发光|發光|自发光|自發光/i.test(
    name,
  );
}
export function analyze(
  o: T.Mesh,
  m: Source,
  errors: string[],
  merged: boolean,
): Report {
  const vertex = !!o.geometry.attributes.color;
  for (const x of [m.map, m.emissiveMap])
    if (x) x.colorSpace = T.SRGBColorSpace;
  for (const x of [
    m.normalMap,
    m.metalnessMap,
    m.roughnessMap,
    m.aoMap,
    m.alphaMap,
  ])
    if (x) x.colorSpace = T.NoColorSpace;
  let [fraction, partial] = m.map ? sampleMaterialUv(o, m, m.map, errors) : [0, 0];
  const colors = o.geometry.attributes.color;
  if (colors?.itemSize === 4) {
    let transparent = 0,
      half = 0;
    for (let i = 0; i < colors.count; i++) {
      const a = colors.getW(i);
      if (a < 0.98) transparent++;
      if (a > 0.05 && a < 0.95) half++;
    }
    fraction = Math.max(fraction, transparent / colors.count);
    partial = Math.max(partial, half / colors.count);
  }
  const mode =
    m.alphaTest > 0
      ? "mask"
      : m.transparent && (m.opacity < 0.98 || partial > 0.05 || !!m.alphaMap)
        ? "blend"
        : partial >= 0.12 && !m.isOutline && !m.alphaMap
          ? "blend"
          : fraction > 0.001 || m.alphaMap
            ? "mask"
            : "opaque";
  const col = m.color ?? new T.Color(1, 1, 1),
    rgb = col.toArray();
  const emission = !!m.emissiveMap || !!m.emissive?.getHex();
  const clay =
    !vertex &&
    !m.map &&
    !emission &&
    Math.max(...rgb) - Math.min(...rgb) < 0.025 &&
    Math.min(...rgb) > 0.55 &&
    !errors.some((w) => w.includes("缺少") || w.includes("失败"));
  return {
    name: m.name || "未命名",
    weakMetal: weakMetal(m),
    mmdMetal: mmdMetal(m, mode),
    mmdGlow: mmdGlow(m, mode),
    reflect:
      m.userData.envMap instanceof T.Texture && m.userData.envMode === 1
        ? "matcap_mul"
        : m.userData.envMap instanceof T.Texture && m.userData.envMode === 2
          ? "matcap_add"
          : !clay && (m.metalnessMap || m.metalness > 0.05)
            ? "pbr_metal"
            : "none",
    surface: clay || m.isOutline ? "standard" : surface(o, m, merged),
    mode,
    fraction,
    partial,
    vertex,
    texture: !!m.map,
    emission,
    clay,
    native: !!m.isMToonMaterial,
  };
}
