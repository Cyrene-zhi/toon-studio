// 仅用于界面显示本地化，不修改模型内部材质名、aria-label 或导出配方序号。
const EXACT_MAT: Record<string, string> = {
  // 通用与 MMD 常见命名
  "颜": "脸部",
  "顔": "脸部",
  "顏": "脸部",
  "颜+": "脸红叠加",
  "顔+": "脸红叠加",
  "顏+": "脸红叠加",
  "颜2": "脸部 2",
  "顔2": "脸部 2",
  "顏2": "脸部 2",
  "颜2+": "脸红叠加 2",
  "顔2+": "脸红叠加 2",
  "顏2+": "脸红叠加 2",
  "颜饰": "面部饰品",
  "白目": "眼白",
  "目": "眼睛",
  "目2": "眼睛 2",
  "目3": "眼睛 3",
  "目al+": "眼部透明叠加",
  "目光": "眼高光",
  "目光2": "眼高光 2",
  "目影": "眼影",
  "星目": "星星眼",
  "眉睫": "眉睫",
  "睫眉": "眉睫",
  "口": "口腔",
  "口舌": "口舌",
  "口线": "唇线",
  "舌": "舌头",
  "齿": "牙齿",
  "肌": "皮肤",
  "肌1": "皮肤 1",
  "肌2": "皮肤 2",
  "肌3": "皮肤 3",
  "肌1_w": "皮肤 1·高光",
  "肌1_s": "皮肤 1·光泽",
  "前髪": "前发",
  "髪": "头发",
  "髪1": "头发 1",
  "髪2": "头发 2",
  "髪+": "头发高光",
  "头饰": "头饰",
  "头饰2": "头饰 2",
  "髮饰": "发饰",
  "髮饰_s": "发饰·高光",
  "髮飾环": "发饰环",
  "髮飾环+": "发饰环叠加",
  "发饰纱": "发饰纱",
  "发饰纱+": "发饰纱叠加",
  "发饰叶": "发饰叶",
  "发饰叶+": "发饰叶叠加",
  "发饰白": "白色发饰",
  "头饰宝石": "头饰宝石",
  "頭紗": "头纱",
  "頭紗+": "头纱叠加",
  "衣後紗": "衣后纱",
  "衣後紗+": "衣后纱叠加",
  "衣後紗2": "衣后纱 2",
  "衣後紗2+": "衣后纱 2 叠加",
  "袖透": "透纱衣袖",
  "袖透+": "透纱衣袖叠加",
  "裙_d": "裙摆·菱形",
  "裙_dp": "裙摆·菱形叠加",
  "裙p": "裙摆·多边形",
  "裙t": "裙摆·三角形",
  "裙2_w": "裙摆 2·高光",
  "裙链": "裙链",
  "裙链+": "裙链叠加",
  "体": "身体与服装",
  "体2": "身体与服装 2",
  "首": "颈部",
  "带": "飘带",
  "尾": "尾巴",
  "角": "角饰",
  "饰": "饰品",
  "饰2": "饰品 2",
  "饰内": "饰品内衬",
  "挂饰": "挂饰",
  "袜+": "丝袜高光",
  "照れ+": "脸红叠加",
  "新規": "新增部件",
  "biaoq": "表情贴图",
  "biaoq1": "表情贴图 1",
  "emo1": "表情贴图 1",
  "emo3": "表情贴图 3",
  "Cheek": "脸颊红晕",
  "cheek": "脸颊红晕",
  "蓝al": "蓝色透明件",
  // UE / PBR 导出材质命名
  "MI_Eye": "眼睛",
  "MI_Eye2": "眼睛 2",
  "MI_Eyehi2": "眼高光 2",
  "MI_Eye hi": "眼高光",
  "MI_Eye hi+": "眼高光叠加",
  "MI_Eye2+hi2": "眼高光 2",
  "MI_Eye2+hi2+": "眼高光 2 叠加",
  "Eye2-bai": "眼白 2",
  "MI_Bengdai2": "绷带服饰 2",
  "MI_Cloth_old2": "外衣布料 2",
  "MI_Down1": "下装 1",
  "MI_Down2": "下装 2",
  "MI_Up1": "上装 1",
  "MI_Up2": "上装 2",
  "MI_Hair3": "头发 3",
  "MI_Hair4": "头发 4",
  "bai": "眼白",
  "bai2": "眼白 2",
  "bai22": "眼白 2",
  "kou": "口腔",
  "kou2": "口腔 2",
  "she": "舌头",
  "she2": "舌头 2",
  "mei": "眉毛",
  "mei2": "眉毛 2",
  "jie": "睫毛",
  "jiemao2": "睫毛 2",
  "nose2": "鼻子 2",
  "face": "脸部",
  "face+": "脸红叠加",
  "face2": "脸部 2",
  "qun后裙子+袖子": "后裙摆与袖子",
  "qun裙内": "裙内",
  "qun前裙子": "前裙摆",
  "qun前裙子+": "前裙摆叠加",
  "后发+": "后发高光",
  "后发+2": "后发高光 2",
  "前发+": "前发高光",
  // 英文 / Miraikomachi / 通用 3D 材质
  "bottoms": "下装",
  "tops": "上装",
  "top": "上装",
  "eye": "眼睛",
  "eyes": "眼睛",
  "eye_highlight": "眼高光",
  "eyehighlight": "眼高光",
  "face_skin": "脸部皮肤",
  "hair_back": "后发",
  "hair_front": "前发",
  "hair_side": "侧发",
  "skin": "皮肤",
  "body": "身体",
  "jipper": "拉链",
  "zipper": "拉链",
  "cloth": "衣物",
  "dress": "连衣裙",
  "skirt": "裙摆",
  "shirt": "衬衫",
  "coat": "外套",
  "jacket": "夹克",
  "pants": "长裤",
  "shorts": "短裤",
  "socks": "袜子",
  "stocking": "丝袜",
  "stockings": "丝袜",
  "shoes": "鞋子",
  "boots": "靴子",
  "sleeve": "衣袖",
  "sleeves": "衣袖",
  "ribbon": "丝带",
  "bow": "蝴蝶结",
  "cape": "披风",
  "collar": "衣领",
  "glove": "手套",
  "gloves": "手套",
  "hat": "帽子",
  "belt": "腰带",
  "metal": "金属",
  "gold": "金色件",
  "silver": "银色件",
  "gem": "宝石",
  "jewel": "宝石",
  "crystal": "晶体",
  "lace": "蕾丝",
  "veil": "薄纱",
  "mouth": "口腔",
  "tongue": "舌头",
  "teeth": "牙齿",
  "brow": "眉毛",
  "eyebrow": "眉毛",
  "eyebrows": "眉毛",
  "lash": "睫毛",
  "eyelash": "睫毛",
  "eyelashes": "睫毛",
  "blush": "腮红",
  "wing": "羽翼",
  "wings": "羽翼",
  "tail": "尾巴",
  "ear": "耳朵",
  "ears": "耳朵",
};

const KANJI_TRAD_TO_SIMP: [RegExp, string][] = [
  [/髪|髮/g, "发"],
  [/顏|顔/g, "脸"],
  [/頭/g, "头"],
  [/後/g, "后"],
  [/紗/g, "纱"],
  [/飾/g, "饰"],
  [/新規/g, "新增部件"],
  [/照れ/g, "脸红"],
  [/齒|歯/g, "齿"],
  [/鐵/g, "铁"],
  [/鍊|鏈/g, "链"],
  [/帶/g, "带"],
  [/環/g, "环"],
  [/葉/g, "叶"],
  [/寶/g, "宝"],
  [/屬/g, "属"],
  [/裝/g, "装"],
];

const TOKEN_MAP: Record<string, string> = {
  eye: "眼",
  eyes: "眼睛",
  hi: "高光",
  highlight: "高光",
  face: "脸部",
  skin: "皮肤",
  body: "身体",
  hair: "头发",
  bangs: "前发",
  fringe: "刘海",
  back: "后",
  front: "前",
  side: "侧",
  top: "上装",
  tops: "上装",
  up: "上装",
  down: "下装",
  bottom: "下装",
  bottoms: "下装",
  cloth: "衣物",
  dress: "裙装",
  skirt: "裙摆",
  qun: "裙",
  sleeve: "衣袖",
  sleeves: "衣袖",
  ribbon: "丝带",
  bow: "蝴蝶结",
  veil: "薄纱",
  lace: "蕾丝",
  shoe: "鞋",
  shoes: "鞋",
  boot: "靴",
  boots: "靴",
  sock: "袜",
  socks: "袜",
  glove: "手套",
  gloves: "手套",
  hat: "帽",
  belt: "腰带",
  collar: "衣领",
  coat: "外套",
  cape: "披风",
  metal: "金属",
  gold: "金",
  silver: "银",
  gem: "宝石",
  jewel: "宝石",
  crystal: "晶体",
  glass: "玻璃",
  zipper: "拉链",
  jipper: "拉链",
  bengdai: "绷带",
  kou: "口腔",
  she: "舌头",
  mei: "眉毛",
  jie: "睫毛",
  jiemao: "睫毛",
  nose: "鼻子",
  cheek: "脸颊",
  blush: "腮红",
  mouth: "口腔",
  tongue: "舌头",
  teeth: "牙齿",
  bai: "眼白",
  biaoq: "表情贴图",
  emo: "表情",
  al: "透明",
  old: "旧版",
  new: "新版",
  mat: "材质",
  acc: "配饰",
  orn: "饰品",
  ornament: "饰品",
  wing: "翼",
  tail: "尾",
  ear: "耳",
  w: "高光",
  s: "光泽",
};

export function materialNameLabel(name: string, index: number): string {
  const raw = name.trim();
  if (!raw) return `材质 ${index + 1}`;
  const exact = EXACT_MAT[raw] ?? EXACT_MAT[raw.normalize("NFKC").trim()];
  if (exact) return exact;

  // 去掉 UE 材质实例前缀 `MI_` 与常见渲染排序数字前缀 `2000_`。
  let cleaned = raw
    .normalize("NFKC")
    .replace(/^MI[_\s-]+/i, "")
    .replace(/^\d{3,4}[_\s-]+/, "")
    .trim();
  const afterPrefix =
    EXACT_MAT[cleaned] ?? EXACT_MAT[cleaned.toLowerCase()];
  if (afterPrefix) return afterPrefix;

  // 处理结尾 `+` 叠加层（如 `衣+` -> `衣·叠加`，`衣++` -> `衣·叠加 2`）。
  let plusCount = 0;
  while (cleaned.endsWith("+")) {
    plusCount++;
    cleaned = cleaned.slice(0, -1).trim();
  }
  const baseExact =
    EXACT_MAT[cleaned] ?? EXACT_MAT[cleaned.toLowerCase()];
  if (baseExact && plusCount > 0) {
    return plusCount === 1
      ? `${baseExact}叠加`
      : `${baseExact}叠加 ${plusCount}`;
  }

  // 繁转简与常见日文汉字规范化。
  for (const [re, zh] of KANJI_TRAD_TO_SIMP) cleaned = cleaned.replace(re, zh);

  // 对剩余纯英文/拼音/数字片段做保守词根翻译，保留未识别缩写避免乱猜。
  if (/^[A-Za-z0-9_\s-]+$/.test(cleaned)) {
    const parts = cleaned.split(/[_\s-]+/).filter(Boolean);
    let hit = 0;
    const mapped = parts.map((tok) => {
      if (/^\d+$/.test(tok)) return tok;
      const m = tok.match(/^([A-Za-z]+)(\d*)$/);
      if (!m) return tok;
      const zh = TOKEN_MAP[m[1].toLowerCase()];
      if (!zh) return tok;
      hit++;
      return m[2] ? `${zh} ${m[2]}` : zh;
    });
    if (hit > 0) {
      cleaned = mapped.join("·");
    }
  } else {
    cleaned = cleaned.replace(/^qun/i, "裙·");
  }

  if (plusCount === 1) return `${cleaned}叠加`;
  if (plusCount > 1) return `${cleaned}叠加 ${plusCount}`;
  return cleaned;
}
