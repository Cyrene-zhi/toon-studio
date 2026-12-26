export type PhysicsCategory =
  | "cloth"
  | "hanging"
  | "tail"
  | "hair"
  | "bangs"
  | "chest";

export type PartFeel = {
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
  chains: { key: string; label: string; rawName: string; category: PhysicsCategory }[];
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
  cloth: { swing: 0.9, steady: 0.78, snappy: 1.15, weight: 0.85, link: 1.15, breeze: 0.55 },
  hanging: { swing: 0.95, steady: 0.68, snappy: 1.0, weight: 1.05, link: 1.0, breeze: 0.7 },
  tail: { swing: 0.9, steady: 0.72, snappy: 1.1, weight: 0.9, link: 1.0, breeze: 0.75 },
  hair: { swing: 0.95, steady: 0.8, snappy: 1.0, weight: 0.95, link: 1.0, breeze: 0.45 },
  bangs: { swing: 0.8, steady: 0.82, snappy: 1.15, weight: 0.75, link: 1.0, breeze: 0.45 },
  chest: { swing: 0.8, steady: 0.74, snappy: 1.05, weight: 1.0, link: 1.0, breeze: 0 },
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
    feel: { swing: 0.9, steady: 0.78, snappy: 1.15, weight: 0.85, link: 1.15, breeze: 0.55 },
  },
  {
    id: "sheer",
    label: "轻盈薄纱",
    hint: "轻飘舒展，适合长纱",
    feel: { swing: 1.25, steady: 0.62, snappy: 0.85, weight: 0.45, link: 0.75, breeze: 1.1 },
  },
  {
    id: "heavy",
    label: "厚实挺括",
    hint: "稳重克制，适合外套蓬裙",
    feel: { swing: 0.65, steady: 0.9, snappy: 1.35, weight: 1.15, link: 1.45, breeze: 0.25 },
  },
  {
    id: "bouncy",
    label: "软弹动画",
    hint: "晃动更活泼，偏卡通感",
    feel: { swing: 1.3, steady: 0.3, snappy: 0.9, weight: 0.95, link: 0.85, breeze: 1.1 },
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
      if (typeof v.swing === "number" && Number.isFinite(v.swing))
        clean.swing = Math.min(2, Math.max(0.2, v.swing));
      if (typeof v.steady === "number" && Number.isFinite(v.steady))
        clean.steady = Math.min(1, Math.max(0, v.steady));
      if (typeof v.snappy === "number" && Number.isFinite(v.snappy))
        clean.snappy = Math.min(1.8, Math.max(0.5, v.snappy));
      if (typeof v.weight === "number" && Number.isFinite(v.weight))
        clean.weight = Math.min(2, Math.max(0, v.weight));
      if (typeof v.link === "number" && Number.isFinite(v.link))
        clean.link = Math.min(2, Math.max(0, v.link));
      if (typeof v.breeze === "number" && Number.isFinite(v.breeze))
        clean.breeze = Math.min(2, Math.max(0, v.breeze));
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
