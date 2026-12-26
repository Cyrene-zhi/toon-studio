import type { Style, Params } from "./types";
export const styles: Record<Style, string> = {
  universal_cel: "通用赛璐璐",
  anime_clean: "清透番剧",
  anime_warm: "暖调手办",
  minimal_no_outline: "无描边",
  anime_grey_clay: "灰模分层",
  sculpt_clay: "雕塑灰模",
  studio_product: "道具棚拍",
  studio_portrait: "人像柔光",
  anime_front: "角色柔光",
  anime_cinematic: "厚涂强对比",
};
export const isStudio = (preset: Style) => preset.startsWith("studio_");
export const isPortrait = (preset: Style) =>
  preset === "anime_front" || preset === "anime_cinematic";
const base = {
  exposure: 0,
  fill: 1,
  key: 1,
  selfShadow: 0.8,
  bands: 3,
  threshold: 0.49,
  soft: 0.035,
  warm: -0.22,
  shadow: 0.5,
  rim: 0.22,
  shine: 0.18,
  hairColor: 0,
  fringeReveal: 0,
  reflect: 0.75,
  metalBoost: 1,
  roughBias: 0,
  light: -38,
  outline: "screen" as Params["outline"],
  ink: "#243348",
  width: 1.55,
  depth: 0.022,
  crease: 0.42,
  fade: 0.18,
};
export const defaults: Params = {
  ...base,
  inferMetal: true,
  metalEdits: null,
  glowEdits: null,
  skinSoftness: 1,
  preset: "universal_cel",
  gpu: "auto",
  resolution: 1024,
  projection: "perspective",
  frontYaw: 0,
  focus: null,
  expression: -1,
  expressionPreset: "",
  strength: 1,
  idle: false,
  standPose: false,
  turntable: false,
  lookAt: true,
  blink: true,
  idleStrength: 1,
  background: "gradient",
  bg: "#d7e6ef",
  bg2: "#f8fafb",
  mtoon: true,
  double: false,
  ao: false,
};
const variants: Record<Style, Partial<Params>> = {
  universal_cel: {},
  anime_clean: { bands: 2, shadow: 0.36, width: 1.15, rim: 0.29 },
  anime_warm: { warm: 0.8, soft: 0.11, ink: "#5e3644", shine: 0.27 },
  anime_front: {
    light: 0,
    rim: 0.15,
    shine: 0.09,
    warm: 0.32,
    width: 1.2,
    ink: "#703241",
    hairColor: 0.92,
    fringeReveal: 0.7,
  },
  anime_cinematic: {
    light: -22,
    bands: 3,
    shadow: 0.62,
    soft: 0.025,
    warm: -0.2,
    skinSoftness: 0.85,
    rim: 0.3,
    shine: 0.24,
    reflect: 0.85,
    width: 1.05,
    ink: "#3a2d36",
    hairColor: 0.82,
    fringeReveal: 0.65,
  },
  minimal_no_outline: { outline: "off", soft: 0.07 },
  anime_grey_clay: { width: 1.8, shadow: 0.58, shine: 0.05, reflect: 0 },
  sculpt_clay: { outline: "off", shine: 0.07, soft: 0.2, rim: 0.1, reflect: 0 },
  studio_product: { outline: "off", light: -42 },
  studio_portrait: {
    outline: "off",
    light: -27,
    key: 0.72,
    fill: 1.2,
    selfShadow: 0.48,
    exposure: 0.1,
  },
};
export function style(p: Params, preset: Style): Params {
  return { ...p, ...base, ...variants[preset], preset };
}
export const ranges = {
  expression: [-1, 65535],
  strength: [0, 1],
  idleStrength: [0, 1.5],
  frontYaw: [-180, 180],
  width: [0.3, 5],
  depth: [0.002, 0.1],
  crease: [0.05, 1.4],
  fade: [0, 1],
  threshold: [0.2, 0.8],
  soft: [0.001, 0.22],
  shadow: [0, 1],
  skinSoftness: [0, 1],
  hairColor: [0, 1],
  fringeReveal: [0, 1],
  reflect: [0, 1],
  metalBoost: [0, 1],
  roughBias: [-0.35, 0.35],
  warm: [-1, 1],
  rim: [0, 1],
  shine: [0, 1],
  light: [-180, 180],
  exposure: [-3, 3],
  key: [0, 3],
  fill: [0, 3],
  selfShadow: [0, 1],
};
function validEdits(value: any) {
  return (
    value === null ||
    (typeof value?.hash === "string" &&
      /^[a-f0-9]{64}$/.test(value.hash) &&
      value.slots &&
      typeof value.slots === "object" &&
      !Array.isArray(value.slots) &&
      Object.entries(value.slots).every(
        ([i, mode]) =>
          /^(0|[1-9]\d{0,6})$/.test(i) &&
          (mode === "off" ||
            mode === "full" ||
            mode === "gold" ||
            mode === "silver"),
      ))
  );
}
function validGlowEdits(value: any) {
  return (
    value === null ||
    (typeof value?.hash === "string" &&
      /^[a-f0-9]{64}$/.test(value.hash) &&
      value.slots &&
      typeof value.slots === "object" &&
      !Array.isArray(value.slots) &&
      Object.entries(value.slots).every(
        ([i, mode]) =>
          /^(0|[1-9]\d{0,6})$/.test(i) && (mode === "glow" || mode === "off"),
      ))
  );
}
export function parseParams(obj: any) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj))
    throw Error("不是有效的 Toon Studio 配方");
  const raw = obj.params ?? obj;
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw Error("不是有效的 Toon Studio 配方");
  const enums: Record<string, unknown[]> = {
    gpu: ["auto", "lite", "standard", "high"],
    preset: Object.keys(styles),
    resolution: [512, 768, 1024, 2048],
    projection: ["perspective", "ortho"],
    background: ["solid", "gradient", "transparent"],
    outline: ["screen", "off", "hull"],
    bands: [2, 3],
    expressionPreset: ["", "angry", "gentle", "shy", "surprised", "confused"],
  };
  if (!enums.preset.includes(raw.preset))
    throw Error("不是有效的 Toon Studio 配方");
  const portrait = isPortrait(raw.preset);
  const p =
    isStudio(raw.preset) || portrait
      ? style(defaults, raw.preset)
      : { ...defaults };
  for (const k of Object.keys(defaults) as (keyof Params)[]) {
    const v = raw[k];
    if (v === undefined) continue;
    const r = ranges[k as keyof typeof ranges];
    const ok =
      k === "metalEdits"
        ? validEdits(v)
        : k === "glowEdits"
          ? validGlowEdits(v)
          : enums[k]
          ? enums[k].includes(v)
          : r
            ? Number.isFinite(v) && v >= r[0] && v <= r[1]
            : k === "focus"
              ? v === null ||
                (Array.isArray(v) && v.length === 3 && v.every(Number.isFinite))
              : typeof p[k] === "boolean"
                ? typeof v === "boolean"
                : /^#[0-9a-f]{6}$/i.test(v);
    if (!ok) throw Error("无效参数 " + k);
    Object.assign(p, { [k]: v });
  }
  // 旧清单与配方须能重现增强功能加入前的加算效果。
  if (!portrait && raw.metalBoost === undefined) p.metalBoost = 0;
  // 0.2.6 的完整配方只对带球图的金属生效。
  if (!portrait && raw.inferMetal === undefined) p.inferMetal = false;
  if (p.preset.endsWith("clay")) p.reflect = 0;
  if (isStudio(p.preset)) p.outline = "off";
  return p;
}
