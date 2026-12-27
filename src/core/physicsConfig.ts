import type { WindConfig } from "./types";

// 风场属于当前舞台，不写入以模型哈希为键的物理配方。
export const WIND_PRESETS = { off: 0, breeze: 0.28, fresh: 0.6, strong: 0.95 } as const;
export const DEFAULT_WIND: Readonly<WindConfig> = {
  preset: "off", strength: 0, azimuthDeg: 0, pitchDeg: 5,
  gustiness: 0.55, space: "world", showVisual: true,
};

export function sanitizeWindConfig(cfg: Partial<WindConfig>): WindConfig {
  const limit = (v: number | undefined, lo: number, hi: number, fallback: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback;
  const preset = cfg.preset && Object.hasOwn(WIND_PRESETS, cfg.preset) ? cfg.preset : "off";
  const strength = limit(cfg.strength, 0, 1, WIND_PRESETS[preset]);
  return {
    preset: strength === 0 ? "off" : strength < 0.44 ? "breeze" : strength < 0.775 ? "fresh" : "strong",
    strength,
    azimuthDeg: limit(cfg.azimuthDeg, 0, 360, 0),
    pitchDeg: limit(cfg.pitchDeg, -25, 45, DEFAULT_WIND.pitchDeg),
    gustiness: limit(cfg.gustiness, 0, 1, DEFAULT_WIND.gustiness),
    space: cfg.space === "model" ? "model" : "world",
    showVisual: typeof cfg.showVisual === "boolean" ? cfg.showVisual : true,
  };
}

export type PhysicsCategory =
  | "cloth"
  | "hanging"
  | "tail"
  | "hair"
  | "bangs"
  | "chest";

// 旧配方没有这些字段。按分类补默认值，单链只覆盖显式设置的项。
const motionDefaults = {
  windSens: 1, orbit: 1, fanOut: 0, tipLag: 1, shape: 1, verticalDamping: 1,
  drape: 0.68, wave: 0.65, spread: 0.35,
};
export type PartFeel = typeof motionDefaults & {
  /** 摆动大小（越小越稳，越大飘得越开） */
  swing: number;
  /** 稳重程度（0=软弹像果冻，1=利落像真布料） */
  steady: number;
  /** 回弹快慢（越高收得越快、越不拖沓） */
  snappy: number;
  /** 下垂重量（越小越轻飘，越大越沉甸甸） */
  weight: number;
  /** 整片贴合（越小各自飘褶，越大整片联动；仅裙摆衣服生效） */
  link: number;
  /** 待机微风（0=几乎静止，越大微风感越明显） */
  breeze: number;
};

export type PhysicsConfig = {
  version: 1;
  categories: Record<PhysicsCategory, PartFeel>;
  chains: Record<string, Partial<PartFeel>>;
};

export type PhysicsPartInfo = {
  categories: { id: PhysicsCategory; count: number }[];
  chains: { key: string; label: string; rawName: string; category: PhysicsCategory; supportsOrbit?: boolean; supportsDrape?: boolean; supportsLag?: boolean }[];
};

/** 保留旧版把长飘带归入头发时保存的单链设置。 */
export function migrateHangingOverrides(
  cfg: PhysicsConfig,
  parts?: PhysicsPartInfo,
): PhysicsConfig {
  if (!parts) return cfg;
  const keys = new Set(parts.chains.map((chain) => chain.key));
  const chains = { ...cfg.chains };
  for (const { key, category } of parts.chains) {
    if (category !== "hanging") continue;
    const old = "hair:" + key.slice("hanging:".length);
    if (!keys.has(old) && Object.hasOwn(chains, old)) {
      chains[key] = { ...chains[old], ...chains[key] };
      delete chains[old];
    }
  }
  return { ...cfg, chains };
}

export type PickedPhysicsPart = {
  category: PhysicsCategory;
  chainKey: string;
  label: string;
  rawName: string;
};

export const CATEGORY_LABELS: Record<PhysicsCategory, string> = {
  cloth: "裙摆衣服",
  hanging: "长飘带",
  tail: "尾巴",
  hair: "头发",
  bangs: "刘海",
  chest: "胸部",
};

export const CATEGORY_ORDER: PhysicsCategory[] = [
  "cloth",
  "hanging",
  "tail",
  "hair",
  "bangs",
  "chest",
];

// 默认偏「利落真布料」，避免低阻尼果冻式来回晃动。
export const DEFAULT_CATEGORY_FEEL: Record<PhysicsCategory, PartFeel> = {
  cloth: { ...motionDefaults, swing: 0.9, steady: 0.78, snappy: 1.15, weight: 0.85, link: 1.15, breeze: 0.55 },
  hanging: { ...motionDefaults, swing: 0.95, steady: 0.68, snappy: 1.0, weight: 1.05, link: 1.0, breeze: 0.7 },
  tail: { ...motionDefaults, swing: 0.9, steady: 0.72, snappy: 1.1, weight: 0.9, link: 1.0, breeze: 0.75 },
  hair: { ...motionDefaults, swing: 0.95, steady: 0.8, snappy: 1.0, weight: 0.95, link: 1.0, breeze: 0.45 },
  bangs: { ...motionDefaults, swing: 0.8, steady: 0.82, snappy: 1.15, weight: 0.75, link: 1.0, breeze: 0.45 },
  chest: { ...motionDefaults, swing: 0.8, steady: 0.74, snappy: 1.05, weight: 1.0, link: 1.0, breeze: 0 },
};

export type FeelPreset = {
  id: string;
  label: string;
  hint: string;
  feel: PartFeel;
};

export const FEEL_PRESETS: FeelPreset[] = [
  {
    id: "crisp",
    label: "利落布料",
    hint: "不晃成一团，像真裙子",
    feel: { ...motionDefaults, swing: 0.9, steady: 0.78, snappy: 1.15, weight: 0.85, link: 1.15, breeze: 0.55 },
  },
  {
    id: "sheer",
    label: "轻盈薄纱",
    hint: "轻飘舒展，适合长纱",
    feel: { ...motionDefaults, swing: 1.25, steady: 0.62, snappy: 0.85, weight: 0.45, link: 0.75, breeze: 1.1 },
  },
  {
    id: "heavy",
    label: "厚实挺括",
    hint: "稳重克制，适合外套蓬裙",
    feel: { ...motionDefaults, swing: 0.65, steady: 0.9, snappy: 1.35, weight: 1.15, link: 1.45, breeze: 0.25 },
  },
  {
    id: "bouncy",
    label: "软弹动画",
    hint: "晃动更活泼，偏卡通感",
    feel: { ...motionDefaults, swing: 1.3, steady: 0.3, snappy: 0.9, weight: 0.95, link: 0.85, breeze: 1.1 },
  },
];

export function defaultPhysicsConfig(): PhysicsConfig {
  return {
    version: 1,
    categories: {
      cloth: { ...DEFAULT_CATEGORY_FEEL.cloth },
      hanging: { ...DEFAULT_CATEGORY_FEEL.hanging },
      tail: { ...DEFAULT_CATEGORY_FEEL.tail },
      hair: { ...DEFAULT_CATEGORY_FEEL.hair },
      bangs: { ...DEFAULT_CATEGORY_FEEL.bangs },
      chest: { ...DEFAULT_CATEGORY_FEEL.chest },
    },
    chains: {},
  };
}

export function clampFeel(partial: Partial<PartFeel>, fallback: PartFeel): PartFeel {
  const num = (v: unknown, def: number, lo: number, hi: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def;
  return {
    windSens: num(partial.windSens, fallback.windSens ?? 1, 0, 2),
    orbit: num(partial.orbit, fallback.orbit, 0, 1.5),
    fanOut: num(partial.fanOut, fallback.fanOut, 0, 1),
    tipLag: num(partial.tipLag, fallback.tipLag, 0, 2),
    shape: num(partial.shape, fallback.shape, 0.25, 1.5),
    verticalDamping: num(partial.verticalDamping, fallback.verticalDamping, 0, 2),
    drape: num(partial.drape, fallback.drape, 0, 1.5),
    wave: num(partial.wave, fallback.wave, 0, 2),
    spread: num(partial.spread, fallback.spread, 0, 1.5),
    swing: num(partial.swing, fallback.swing, 0.2, 2.0),
    steady: num(partial.steady, fallback.steady, 0.0, 1.0),
    snappy: num(partial.snappy, fallback.snappy, 0.5, 1.8),
    weight: num(partial.weight, fallback.weight, 0.0, 2.0),
    link: num(partial.link, fallback.link, 0.0, 2.0),
    breeze: num(partial.breeze, fallback.breeze, 0.0, 2.0),
  };
}

export function resolveFeel(
  cfg: PhysicsConfig,
  category: PhysicsCategory,
  chainKey?: string,
): PartFeel {
  const base = cfg.categories[category] ?? DEFAULT_CATEGORY_FEEL[category];
  if (chainKey && cfg.chains[chainKey]) {
    return clampFeel(cfg.chains[chainKey], base);
  }
  return base;
}

export function sanitizePhysicsConfig(raw: unknown): PhysicsConfig {
  const out = defaultPhysicsConfig();
  if (!raw || typeof raw !== "object") return out;
  const obj = raw as Record<string, unknown>;
  const cats = obj.categories;
  if (cats && typeof cats === "object") {
    for (const k of CATEGORY_ORDER) {
      const item = (cats as Record<string, unknown>)[k];
      if (item && typeof item === "object") {
        out.categories[k] = clampFeel(item as Partial<PartFeel>, out.categories[k]);
      }
    }
  }
  const chains = obj.chains;
  if (chains && typeof chains === "object") {
    for (const [key, val] of Object.entries(chains as Record<string, unknown>)) {
      if (!val || typeof val !== "object" || key.length > 160) continue;
      const v = val as Partial<PartFeel>;
      const clean: Partial<PartFeel> = {};
      const bounded = clampFeel(v, DEFAULT_CATEGORY_FEEL.hair);
      for (const field of Object.keys(bounded) as (keyof PartFeel)[]) {
        if (Number.isFinite(v[field])) clean[field] = bounded[field];
      }
      if (Object.keys(clean).length) out.chains[key] = clean;
    }
  }
  return out;
}

const STORAGE_PREFIX = "toonStudio.physics.v1:";

export function loadSavedPhysics(hash: string | undefined): PhysicsConfig | null {
  if (!hash) return null;
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + hash);
    if (!raw) return null;
    return sanitizePhysicsConfig(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function savePhysics(hash: string | undefined, cfg: PhysicsConfig): boolean {
  if (!hash) return false;
  try {
    localStorage.setItem(STORAGE_PREFIX + hash, JSON.stringify(cfg));
    return true;
  } catch {
    return false;
  }
}

export function clearSavedPhysics(hash: string | undefined) {
  if (!hash) return;
  try {
    localStorage.removeItem(STORAGE_PREFIX + hash);
  } catch {
    /* 忽略无痕模式或存储限制 */
  }
}

/** 把骨骼名转换成普通用户看得懂的短中文名 */
export function chainDisplayLabel(rawName: string, category: PhysicsCategory): string {
  const s = rawName
    .replace(/^Bone_/i, "")
    .replace(/^Ctr_/i, "")
    .replace(/^M_/i, "")
    .replace(/スカート/g, "裙子")
    .replace(/後紗|后纱/g, "后纱")
    .replace(/頭紗|头纱/g, "头纱")
    .replace(/前髪|前髮|前发/g, "刘海")
    .replace(/髪|髮/g, "发")
    .replace(/袖子?/g, "衣袖")
    .replace(/ribbon/gi, "丝带")
    .replace(/piao/gi, "飘带")
    .replace(/skirt/gi, "裙片")
    .replace(/cloth/gi, "衣摆")
    .replace(/hem/gi, "裙边")
    .replace(/wing/gi, "翼饰")
    .replace(/feather/gi, "羽饰")
    .replace(/hairfront/gi, "刘海")
    .replace(/hairback/gi, "后发")
    .replace(/hair/gi, "头发")
    .replace(/tail/gi, "尾巴")
    .replace(/^w_0_1$/i, "主尾巴")
    .replace(/pd_(\d+)/gi, "飘带$1")
    .replace(/q_(\d+_\d+)/gi, "裙片$1")
    .replace(/_+/g, " ")
    .trim();
  if (!s) return CATEGORY_LABELS[category];
  return s.length > 16 ? s.slice(0, 16) : s;
}
