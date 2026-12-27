// 仅用于界面显示本地化，不修改模型内部表情名或导出配方序号。
const EXACT: Record<string, string> = {
  // 眉部
  真面目: "认真眉",
  困る: "困扰眉",
  にこり: "弯笑眉",
  怒り: "生气眉",
  悲しい: "悲伤眉",
  恥ずかしい: "害羞眉",
  やっかい: "为难眉",
  怪訝: "疑惑眉",
  手前: "眉靠前",
  平行: "平眉",
  上: "上抬",
  下: "下压",
  中: "内收",
  前: "前挤",
  眉没: "隐藏眉毛",
  // 眼部
  まばたき: "眨眼",
  笑い: "笑眼",
  笑い目: "弯笑眼",
  ウィンク: "左眨眼",
  ウィンク右: "右眨眼",
  ウィンク2: "闭左眼",
  ウィンク2右: "闭右眼",
  なごみ: "柔笑眼",
  びっくり: "惊讶眼",
  驚かす: "受惊眼",
  じと目: "半眯眼",
  ジト目: "半眯眼",
  怒り目: "怒眼",
  悲しむ: "悲伤眼",
  キリッ: "锐利眼",
  喜び: "喜悦眼",
  慈愛: "温柔眼",
  垂れ目: "下垂眼",
  下眼上: "下睑上抬",
  眼角上: "眼角上扬",
  眼角下: "眼角下垂",
  瞳小: "瞳孔缩小",
  目上: "瞳孔上移",
  目下: "瞳孔下移",
  目内: "瞳孔内聚",
  目外: "瞳孔外移",
  見開く: "睁大眼",
  はぅ: "害羞眯眼",
  はちゅ目: "豆豆眼",
  はぁと: "爱心眼",
  星目: "星星眼",
  ごめん: "抱歉",
  "ごめん~": "抱歉",
  "ごめん～": "抱歉",
  // 口型与嘴部
  あ: "口型·啊",
  い: "口型·伊",
  う: "口型·乌",
  え: "口型·诶",
  お: "口型·哦",
  ん: "口型·嗯",
  いい: "微笑咧嘴",
  えー: "拉长嘴",
  ワ: "大笑口",
  ムッ: "嘟嘴生气",
  にやり: "得意笑",
  てへぺろ: "吐舌卖萌",
  ぺろっ: "舔嘴",
  もぐもぐ: "嚼嚼",
  大口: "张大嘴",
  平口: "平嘴",
  口: "张嘴",
  口close: "闭嘴",
  口上: "嘴上移",
  口下: "嘴下移",
  口前: "嘴前突",
  口後: "嘴后收",
  口左: "嘴左移",
  口右: "嘴右移",
  口左斜: "嘴左斜",
  口右斜: "嘴右斜",
  口左turn: "嘴向左歪",
  口右turn: "嘴向右歪",
  口横広げ: "嘴角拉宽",
  口横狭め: "嘴角收窄",
  口横缩げ: "嘴部收缩",
  口角上げ: "嘴角上扬",
  口角下げ: "嘴角下垂",
  上いい: "上咧嘴",
  下いい: "下咧嘴",
  心配する: "担忧嘴",
  怒った: "生气嘴",
  痛み: "疼痛嘴",
  歯上: "上齿上移",
  歯上げ: "牙齿上抬",
  歯下: "下齿下移",
  歯下げ: "牙齿下压",
  舌上: "舌头上抬",
  舌下: "舌头下移",
  舌広げ: "舌头展开",
  下顎調整: "下巴微调",
  "ω": "猫嘴",
  "倒ω": "倒猫嘴",
  "∧": "撇嘴",
  "□": "方口",
  "д": "惊呆口",
  M: "M形嘴",
  MuMu: "抿嘴",
  UTooth: "上牙",
  V: "V形嘴",
  hehe: "嘿嘿笑",
  // 脸部与特效 / 材质切换
  照れ: "红晕",
  照れ公式: "官方脸红",
  脸红: "脸红",
  涙: "流泪",
  汗: "冷汗",
  汗颜: "汗颜",
  怒: "怒号",
  哀: "哀伤",
  喜: "喜悦",
  楽: "愉悦",
  目影濃: "眼影加深",
  目影消: "眼影消除",
  環ON: "光环显隐",
  後紗ON: "后纱显隐",
  頭紗: "头纱显隐",
  髮調整: "头发微调",
  鼻上: "鼻子上移",
  鼻下: "鼻子下移",
  スフィアOff: "关闭球图高光",
  スフィア強調: "增强球图高光",
  合成大昔漣: "合成大昔涟",
  // 常见英文命名
  up: "瞳孔上",
  down: "瞳孔下",
  left: "瞳孔左",
  right: "瞳孔右",
  blink: "眨眼",
  wink: "左眨眼",
  winkright: "右眨眼",
  smile: "微笑",
  joy: "喜悦",
  sorrow: "悲伤",
  angry: "生气",
  fun: "开心",
  surprised: "惊讶",
  LookLeft: "看向左",
  LookRight: "看向右",
  LookUp: "看向上",
  LookDown: "看向下",
  "blendShape.ANNYUI": "慵懒",
  "blendShape.JOY": "喜悦",
  "blendShape.JOY2": "喜悦 2",
  "blendShape.SORROW": "悲伤",
  "blendShape.FUN": "开心",
  "blendShape.LOOKLEFT": "看向左",
  "blendShape.LOOKRIGHT": "看向右",
  "blendShape.LOOKUP": "看向上",
  "blendShape.LOOKDOWN": "看向下",
  "lip back": "唇后收",
  "lip thick": "唇加厚",
  "lip thin": "唇变薄",
  "teeth up": "牙齿上移",
  "teeth down": "牙齿下移",
  "Eye AL": "眼部透明",
  "eye al": "眼部透明",
  "eye off": "隐藏眼睛",
  "eye hi change": "切换眼高光",
  "eye hi1 al": "眼高光 1 透明",
  "eye hi1 off": "隐藏眼高光 1",
  "eye hi2 al": "眼高光 2 透明",
  "eye hi2 off": "隐藏眼高光 2",
  "Ring al": "光环透明",
  "blue al": "蓝件透明",
  "heng al": "横件透明",
  "red clothes change": "切换红衣",
  C_Up_Face: "脸部上移",
  C_Down_Face: "脸部下移",
  C_ZL_Face: "脸部左旋",
  C_ZR_Face: "脸部右旋",
  "組合_kaixin": "组合·开心",
  "組合_kaixin2": "组合·开心 2",
  "組合_ee": "组合·诶",
  "組合_ei~": "组合·诶嘿",
  "組合_en?": "组合·嗯？",
  "組合_heihei": "组合·嘿嘿",
  "組合_mumu~": "组合·抿嘴",
  "組合_uu": "组合·呜",
  "組合_O_0?": "组合·惊讶",
  // 颜文字快捷表情
  "(#｀皿´)": "生气颜文字",
  "(-ω-；)": "汗颜颜文字",
  "(¬_¬)ﾉ…": "无语颜文字",
  "(´△｀)！": "惊讶颜文字",
  "(。-ω-)zzz": "犯困颜文字",
  "(｡ω｡；)": "慌张颜文字",
  "-﹏-|||": "黑线颜文字",
  "O(∩_∩)O": "开心颜文字",
  "[・_・?]": "疑惑颜文字",
  "d(^^*)": "害羞点赞",
  "∑(´△｀)！": "震惊颜文字",
  "喜(=゜ω゜)ノ": "欢呼颜文字",
  "彡(-_-;)彡": "尴尬颜文字",
  "(○｀ε´○)": "嘟嘴生气",
};

const KANA_FRAGMENTS: [RegExp, string][] = [
  [/ウィンク/g, "眨眼"],
  [/まばたき/g, "眨眼"],
  [/びっくり/g, "惊讶"],
  [/じと目|ジト目/g, "半眯眼"],
  [/なごみ/g, "柔笑眼"],
  [/にやり/g, "得意笑"],
  [/にこり/g, "弯笑眉"],
  [/笑い目/g, "弯笑眼"],
  [/笑い/g, "笑眼"],
  [/困る/g, "困扰"],
  [/真面目/g, "认真"],
  [/怒り目/g, "怒眼"],
  [/怒り/g, "生气"],
  [/悲しむ/g, "悲伤"],
  [/悲しい/g, "悲伤"],
  [/恥ずかしい/g, "害羞"],
  [/心配する/g, "担忧"],
  [/驚かす/g, "受惊"],
  [/やっかい/g, "为难"],
  [/キリッ/g, "锐利眼"],
  [/照れ/g, "脸红"],
  [/垂れ目/g, "下垂眼"],
  [/喜び/g, "喜悦"],
  [/慈愛/g, "温柔"],
  [/痛み/g, "疼痛"],
  [/怒った/g, "生气嘴"],
  [/スフィア/g, "球图"],
  [/見開く/g, "睁大眼"],
  [/怪訝/g, "疑惑"],
  [/歯上げ/g, "牙齿上抬"],
  [/歯下げ/g, "牙齿下压"],
  [/歯/g, "齿"],
  [/髪|髮/g, "发"],
  [/涙/g, "泪"],
  [/環/g, "环"],
  [/紗/g, "纱"],
  [/頭/g, "头"],
  [/後/g, "后"],
  [/顎/g, "颚"],
  [/調整/g, "微调"],
  [/濃/g, "加深"],
  [/消/g, "消除"],
  [/強調/g, "增强"],
  [/広げ/g, "拉宽"],
  [/狭め/g, "收窄"],
  [/上げ/g, "上扬"],
  [/下げ/g, "下垂"],
  [/组合|組合/g, "组合"],
  [/唇/g, "唇"],
  [/口角/g, "嘴角"],
  [/口横/g, "嘴部"],
  [/いい/g, "咧嘴"],
  [/ワ/g, "大笑口"],
  [/ムッ/g, "嘟嘴"],
  [/あ/g, "啊"],
  [/い/g, "伊"],
  [/う/g, "乌"],
  [/え/g, "诶"],
  [/お/g, "哦"],
  [/ん/g, "嗯"],
];

function formatDirect(raw: string) {
  return EXACT[raw] ?? EXACT[raw.replace(/\s+/g, " ")] ?? undefined;
}

export function morphLabel(name: string, index: number) {
  const trimmed = name.trim();
  if (!trimmed) return `表情 ${index + 1}`;
  const rawHit = formatDirect(trimmed);
  if (rawHit) return rawHit;
  const cleaned = trimmed.normalize("NFKC").trim();
  if (!cleaned) return `表情 ${index + 1}`;

  const direct = formatDirect(cleaned);
  if (direct) return direct;

  // 处理左右前后缀与编号（例如：右困る2、じと目L、ウィンク２右、まばたきA）。
  let side = "";
  let suffix = "";
  let core = cleaned;

  const numMatch = core.match(/(\d+(?:\.\d+)?)$/);
  if (numMatch) {
    suffix = numMatch[1];
    core = core.slice(0, -suffix.length).trim();
  }
  const abMatch = !suffix ? core.match(/([AB])$/) : null;
  if (abMatch && EXACT[core.slice(0, -1)]) {
    suffix = abMatch[1];
    core = core.slice(0, -1).trim();
  }

  if (/^(?:左|右)/.test(core) && core.length > 1) {
    side = core[0];
    core = core.slice(1).trim();
  } else if (/(?:左|右|L|R)$/.test(core) && core.length > 1) {
    const ch = core[core.length - 1];
    if (ch === "L" || ch === "左") side = "左";
    else if (ch === "R" || ch === "右") side = "右";
    core = core.slice(0, -1).trim();
  }

  if (!numMatch) {
    const innerNum = core.match(/(\d+(?:\.\d+)?)$/);
    if (innerNum) {
      suffix = innerNum[1];
      core = core.slice(0, -suffix.length).trim();
    }
  }

  // 若是组合如 ウィンク2右 -> 先查 "ウィンク2" + "右"
  const withNum = suffix ? `${core}${suffix}` : core;
  const hitWithNum =
    (side === "左" || side === "右") && formatDirect(`${withNum}${side}`);
  if (hitWithNum) return hitWithNum;

  const hitCore = formatDirect(core);
  if (hitCore) {
    const base =
      side && !hitCore.startsWith(side) && !hitCore.includes(`${side}眨眼`)
        ? `${side}·${hitCore}`
        : side && hitCore.includes("眨眼") && !hitCore.startsWith(side)
          ? hitCore.replace(/[左右]?眨眼/, `${side}眨眼`)
          : hitCore;
    return suffix ? `${base} ${suffix}` : base;
  }

  // 常见词根替换兜底，保证任意未收录的日文组合仍可读。
  let text = core;
  for (const [re, zh] of KANA_FRAGMENTS) text = text.replace(re, zh);
  if (side && !text.startsWith(side)) text = `${side}·${text}`;
  if (suffix) text = `${text} ${suffix}`;
  return text;
}

export type ExpressionPresetDef = {
  id: string;
  label: string;
  channels: {
    patterns: RegExp[];
    weight: number;
    fallback?: { patterns: RegExp[]; weight: number };
  }[];
};

export const UNIFIED_PRESETS: ExpressionPresetDef[] = [
  { id: "", label: "自然状态", channels: [] },
  {
    id: "angry",
    label: "生气微愠",
    channels: [
      { patterns: [/^怒り$/, /^angry$/], weight: 0.85 },
      { patterns: [/^キリッ$/, /^怒り目$/, /^ジト目$/, /^じと目$/], weight: 0.72 },
      { patterns: [/^∧$/, /^ムッ$/, /^口角下げ$/, /^怒った$/], weight: 0.6 },
    ],
  },
  {
    id: "gentle",
    label: "温和舒缓",
    channels: [
      { patterns: [/^にこり$/], weight: 0.42 },
      {
        patterns: [/^慈愛$/, /^なごみ$/, /^喜び$/],
        weight: 0.5,
        fallback: { patterns: [/^笑い$/], weight: 0.42 },
      },
      { patterns: [/^口角上げ$/, /^にやり$/, /^smile$/], weight: 0.68 },
    ],
  },
  {
    id: "shy",
    label: "感到害羞",
    channels: [
      { patterns: [/^恥ずかしい$/, /^困る$/], weight: 0.58 },
      { patterns: [/^笑い$/, /^はぅ$/, /^笑い目$/, /^まばたき$/], weight: 1 },
      { patterns: [/^ω$/, /^口角上げ$/, /^にやり$/], weight: 0.3 },
      { patterns: [/^照れ公式$/, /^照れ$/, /^脸红$/], weight: 1 },
    ],
  },
  {
    id: "surprised",
    label: "吃惊发愣",
    channels: [
      { patterns: [/^上$/], weight: 0.65 },
      { patterns: [/^びっくり$/, /^驚かす$/, /^surprised$/], weight: 0.85 },
      { patterns: [/^お$/, /^あ$/], weight: 0.35 },
    ],
  },
  {
    id: "confused",
    label: "不太理解",
    channels: [
      { patterns: [/^やっかい$/, /^困る$/, /^怪訝左$/, /^怪訝右$/], weight: 0.68 },
      { patterns: [/^じと目$/, /^ジト目$/], weight: 0.45 },
      { patterns: [/^∧$/, /^口角下げ$/], weight: 0.58 },
    ],
  },
];

export type MorphWeight = { index: number; weight: number };

export function resolvePresetWeights(
  expressions: string[],
  presetId: string,
  skipIndices?: ReadonlySet<number>,
): MorphWeight[] {
  const def = UNIFIED_PRESETS.find((x) => x.id === presetId);
  if (!def || !def.channels.length) return [];
  const norm = expressions.map((e) => e.normalize("NFKC").trim().toLowerCase());
  const out: MorphWeight[] = [];
  const used = new Set<number>();
  const pick = (patterns: RegExp[]) => {
    let skipped = false;
    for (const re of patterns) {
      const i = norm.findIndex((n, idx) => {
        if (used.has(idx) || !re.test(n)) return false;
        if (skipIndices?.has(idx)) {
          skipped = true;
          return false;
        }
        return true;
      });
      if (i >= 0) return { index: i, skipped };
    }
    return { index: -1, skipped };
  };
  for (const ch of def.channels) {
    const primary = pick(ch.patterns);
    if (primary.index >= 0) {
      used.add(primary.index);
      out.push({ index: primary.index, weight: ch.weight });
    } else if (primary.skipped && ch.fallback) {
      const fb = pick(ch.fallback.patterns);
      if (fb.index >= 0) {
        used.add(fb.index);
        out.push({ index: fb.index, weight: ch.fallback.weight });
      }
    }
  }
  return out;
}

const TECHNICAL_MORPH_RE =
  /^(?:S_\d+|[LR]_[A-Z_]+|C_[A-Za-z_]+|Scda_|blendShape\.|emo\d+|11[1+]*$|lip\s|teeth\s|UTooth$|eye\s|Ring\s|blue\s|heng\s|red\s|口(?:上|下|左|右|前|後|斜|close)|(?:左|右)口(?:横|角)|[左右]目[上下内外]|歯|舌|下顎|鼻[上下]|スフィア|^[左右](?:上|下|困る|怒り|真面目|にこり|びっくり|垂れ目|笑い目|キリッ)|(?:上|下|前|中)(?:[左右LR])?$)/i;

// 默认精简列表隐藏微调/调试/素材显隐类形态键，只保留常用表情与基础口型。
export function isCoreMorph(name: string) {
  const cleaned = name.normalize("NFKC").trim();
  if (!cleaned) return false;
  if (TECHNICAL_MORPH_RE.test(cleaned)) return false;
  if (/\d{2,}$/.test(cleaned) || /\.\d+$/.test(cleaned)) return false;
  return true;
}
