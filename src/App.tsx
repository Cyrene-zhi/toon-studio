import { WindCard } from "./WindCard";
import { selectPiece, type Piece } from "./core/pieceSelection";
import type { MotionTrace } from "./core/motionProbe";
import { useEffect, useRef, useState } from "react";
import { ActionTools } from "./ActionTools";
import { MotionTools } from "./MotionTools";
import {
  Box,
  Upload,
  Download,
  Focus,
  RotateCcw,
  Trash2,
  SlidersHorizontal,
  Sun,
  PenTool,
  Image as Picture,
  FileDown,
  FileUp,
  Cpu,
  ChevronDown,
  Layers,
  TriangleAlert,
  X,
  Scan,
  BoxSelect,
  FolderOpen,
  Aperture,
  Camera,
  Play,
  Pause,
  MousePointerClick,
  Sparkles,
} from "lucide-react";
import { Studio, labels, type View } from "./core/renderer";
import { demo } from "./core/demo";
import { load, dropped, isModel } from "./core/loader";
import {
  defaults,
  styles,
  style,
  ranges,
  parseParams,
  isPortrait,
  isStudio,
} from "./core/presets";
import { exportZip, download } from "./core/exporter";
import { quality } from "./core/gpuProfile";
import {
  isCoreMorph,
  morphLabel,
  UNIFIED_PRESETS,
  resolvePresetWeights,
} from "./core/morphLabel";
import { materialNameLabel } from "./core/materialLabel";
import {
  CATEGORY_LABELS,
  DEFAULT_CATEGORY_FEEL,
  DEFAULT_WIND,
  FEEL_PRESETS,
  clearSavedPhysics,
  defaultPhysicsConfig,
  loadSavedPhysics,
  migrateHangingOverrides,
  resolveFeel,
  sanitizePhysicsConfig,
  savePhysics,
  type PartFeel,
  type PhysicsCategory,
  type PhysicsConfig,
} from "./core/physicsConfig";
import { DEFAULT_SCENE_TRANSFORM } from "./core/sceneStage";
import type {
  GlowEdit,
  MetalEdit,
  Params,
  Report,
  SceneTransform,
  Style,
  Tier,
} from "./core/types";
const tiers = {
  auto: "自动",
  lite: "轻量（核显）",
  standard: "标准",
  high: "高画质（独显）",
};
function materialLabel(m: Report, p: Params, mmd: boolean, index: number) {
  if (isStudio(p.preset)) {
    if (m.native || mmd) return "转为 PBR";
    return m.weakMetal ? "PBR · 抽样偏弱" : "PBR";
  }
  if (p.preset.endsWith("clay")) return "灰模";
  if (mmd && m.glowApplied)
    return p.glowEdits?.slots[index] ? "手动发光" : "发光";
  if (mmd && m.metalApplied && m.metalApplied !== "off") {
    if (p.metalEdits?.slots[index]) return "手动";
    if (m.mmdMetal === "procedural") return "无球图金属";
    if (m.mmdMetal === "trim") return "局部金属";
    return m.mmdMetal === "sphere" ? "金属球图" : "命名金属";
  }
  if (m.native && p.mtoon) return "MToon";
  if (isPortrait(p.preset) && m.portraitRole)
    return {
      hair: "头发",
      fringe: "刘海",
      brow: "眉毛",
      lash: "睫毛",
      brow_lash: "眉睫",
    }[m.portraitRole];
  if (m.reflect === "matcap_mul") return "原生反射 · 乘";
  if (m.reflect === "matcap_add") return "原生反射 · 加";
  if (m.surface === "skin" || m.surface === "face") return "皮肤";
  if (m.reflect === "pbr_metal")
    return m.weakMetal ? "PBR · 抽样偏弱" : "PBR 金属";
  return m.clay ? "灰模" : "普通";
}
export default function App() {
  const canvas = useRef<HTMLCanvasElement>(null),
    input = useRef<HTMLInputElement>(null),
    folder = useRef<HTMLInputElement>(null),
    recipe = useRef<HTMLInputElement>(null),
    physFile = useRef<HTMLInputElement>(null),
    sceneInput = useRef<HTMLInputElement>(null);
  const ref = useRef<Studio | null>(null);
  const lastDrag = useRef<{ x: number; y: number } | null>(null);
  const spinDrag = useRef<{
    x0: number;
    y0: number;
    x: number;
    y: number;
    lock: "none" | "yaw" | "pitch";
    at: number;
  } | null>(null);
  const previous = useRef<Params | null>(null);
  // 仅在尚未明确选择风格时跟随导入的模型。手选风格和配方优先。
  const autoStyle = useRef(true);
  const [pending, setPending] = useState<File[]>([]);
  const [p, setP] = useState(defaults),
    [name, setName] = useState(""),
    [msg, setMsg] = useState(""),
    [busy, setBusy] = useState("加载示例"),
    [drag, setDrag] = useState(false),
    [pick, setPick] = useState(false),
    [dragMode, setDragMode] = useState<"spin" | "orbit">("orbit"),
    [view, setView] = useState<View>("front");
  const s = ref.current,
    d = s?.data;
  const studio = isStudio(p.preset);
  const portraitMode = isPortrait(p.preset);
  const miCount =
    d?.m.reports.filter((r) => /^MI_/i.test(r.name)).length ?? 0;
  const suggestCinematic =
    !!d?.asset.mmd &&
    !studio &&
    p.preset !== "anime_cinematic" &&
    miCount >= 3;
  const editMetal = !!d?.asset.mmd && !studio && !p.preset.endsWith("clay");
  const [inspectMetal, setInspectMetal] = useState(false);
  const [eyeRequest,setEyeRequest]=useState(0);
  const [turnState,setTurnState]=useState<"paused"|"running"|"idle">("idle");
  const [smartPick, setSmartPick] = useState(false);
  const [piecePick, setPiecePick] = useState<{
    pieces: Piece[];
    isolated: boolean;
  } | null>(null);
  const pickStart = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [pickedSlot, setPickedSlot] = useState<number | null>(null);
  const [advancedUi, setAdvancedUi] = useState(false);
  const [wire, setWire] = useState(false);
  useEffect(() => {s?.setCollisionDebug(advancedUi && wire)}, [s,advancedUi,wire]);
  const [wind, setWind] = useState(() => ({ ...DEFAULT_WIND }));
  const [physCfg, setPhysCfg] = useState<PhysicsConfig>(() => defaultPhysicsConfig());
  const [sceneName, setSceneName] = useState("");
  const [sceneTf, setSceneTf] = useState<SceneTransform>(() => ({
    ...DEFAULT_SCENE_TRANSFORM,
  }));
  async function loadSceneFiles(list: FileList | null) {
    if (!list?.length || !s || busy) return;
    const files = [...list];
    if (!files.some(isModel)) {
      setMsg("请选择 GLB、glTF、FBX 或 OBJ 场景模型");
      return;
    }
    setBusy("读取场景");
    setMsg("");
    try {
      const asset = await load(files);
      const tf = s.setSceneAsset(asset);
      setSceneName(asset.name);
      setSceneTf({ ...tf });
      if (asset.warnings.length) setMsg(asset.warnings.join("；"));
    } catch (e) {
      setMsg("场景读取失败：" + String(e));
    } finally {
      setBusy("");
    }
  }
  function updateSceneTf(patch: Partial<SceneTransform>) {
    if (!s) return;
    const next = s.applySceneTransform(patch);
    if (next) setSceneTf({ ...next });
  }
  function clearScene() {
    s?.clearSceneAsset();
    setSceneName("");
    setSceneTf({ ...DEFAULT_SCENE_TRANSFORM });
  }
  const [physCat, setPhysCat] = useState<PhysicsCategory>("cloth");
  const [physChain, setPhysChain] = useState<string | null>(null);
  const [physHighlight, setPhysHighlight] = useState<string | null>(null);
  const [physPillActive, setPhysPillActive] = useState(false);
  const [lastHitSlot, setLastHitSlot] = useState<number | null>(null);
  const [chestLink, setChestLink] = useState(true);
  const [lastChestSide, setLastChestSide] = useState<string>("chest:chestL");
  const [trace, setTrace] = useState<MotionTrace | "running" | null>(null);
  const [physicsOnly, setPhysicsOnly] = useState(false);
  const [physNote, setPhysNote] = useState("");
  const [morphCat, setMorphCat] = useState<0 | 1 | 2 | 3 | 4>(0);
  const [showAllMorphs, setShowAllMorphs] = useState(false);
  const [perf, setPerf] = useState<{ fps: number; ms: number } | null>(null);
  const metalList = useRef<HTMLDetailsElement>(null);
  const activeMetals =
    d?.m.reports.filter((m) => m.metalApplied && m.metalApplied !== "off")
      .length ?? 0;
  useEffect(() => {
    if (!piecePick) return;
    if (!smartPick || physHighlight || pickedSlot !== null || inspectMetal) {
      setPiecePick(null);
      return;
    }
    s?.previewPieces(piecePick.pieces, piecePick.isolated);
    return () => s?.previewPieces([], false);
  }, [s, smartPick, piecePick, physHighlight, pickedSlot, inspectMetal]);
  function changePickMode(single: boolean) {
    selectSlot(null);
    setPhysHighlight(null);
    setPhysPillActive(false);
    setLastHitSlot(null);
    setPiecePick(single ? { pieces: [], isolated: false } : null);
    if (d) d.m.inspectMetal = false;
    setInspectMetal(false);
    setPhysNote(single
      ? "单件模式只选网格。手感仍按物理链调节，材质面板仍作用于整个材质。"
      : "点选发束或裙摆调手感，高级模式可选材质。按 Esc 退出。");
  }
  function selectSlot(index: number | null) {
    setPickedSlot(index);
    if (index !== null) {
      setPhysHighlight(null);
      setPhysPillActive(false);
      s?.setPickedPart(null);
    }
    s?.setPickedSlot(index);
  }
  useEffect(() => {
    s?.setPickedPart(physHighlight);
  }, [s, physHighlight, name]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (smartPick || physHighlight || physPillActive || pickedSlot !== null || pick) {
        setSmartPick(false);
        setPick(false);
        setPhysHighlight(null);
        setPhysPillActive(false);
        setPickedSlot(null);
        setLastHitSlot(null);
        setPhysNote("");
        s?.setPickedPart(null);
        s?.setPickedSlot(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [s, smartPick, physHighlight, physPillActive, pickedSlot, pick]);
  function setMetal(index: number, value: MetalEdit | "auto") {
    if (!d) return;
    const slots = { ...p.metalEdits?.slots };
    if (value === "auto") delete slots[index];
    else slots[index] = value;
    apply({
      metalEdits: Object.keys(slots).length
        ? { hash: d.asset.hash, slots }
        : null,
    });
  }
  function setGlow(index: number, value: GlowEdit | "auto") {
    if (!d) return;
    const slots = { ...p.glowEdits?.slots };
    if (value === "auto") delete slots[index];
    else slots[index] = value;
    apply({
      glowEdits: Object.keys(slots).length
        ? { hash: d.asset.hash, slots }
        : null,
    });
  }
  function updateSlot(
    index: number,
    glowValue: GlowEdit | "auto",
    metalValue: MetalEdit | "auto",
  ) {
    if (!d) return;
    const gSlots = { ...p.glowEdits?.slots };
    if (glowValue === "auto") delete gSlots[index];
    else gSlots[index] = glowValue;
    const mSlots = { ...p.metalEdits?.slots };
    if (metalValue === "auto") delete mSlots[index];
    else mSlots[index] = metalValue;
    apply({
      glowEdits: Object.keys(gSlots).length
        ? { hash: d.asset.hash, slots: gSlots }
        : null,
      metalEdits: Object.keys(mSlots).length
        ? { hash: d.asset.hash, slots: mSlots }
        : null,
    });
  }
  useEffect(() => {
    folder.current?.setAttribute("webkitdirectory", "");
    try {
      const instance = (ref.current = new Studio(canvas.current!, setMsg));
      instance.onTrace = setTrace;
      instance.onTurn = setTurnState;
      instance.onPerf = (fps, ms) =>
        setPerf(fps > 0 ? { fps, ms } : null);
      demo()
        .then((asset) => {
          instance.setAsset(asset);
          setName(asset.name);
          setBusy("");
        })
        .catch((e) => {
          setMsg(String(e));
          setBusy("");
        });
      return () => instance.destroy();
    } catch (e) {
      setMsg(String(e));
      setBusy("");
    }
  }, []);
  function apply(patch: Partial<Params>) {
    if (patch.preset) autoStyle.current = false;
    const next = { ...p, ...patch };
    if (studio !== isStudio(next.preset)) previous.current = p;
    setP(next);
    s?.apply(next);
  }
  function switchMode() {
    const last = previous.current;
    const {
      gpu,
      resolution,
      projection,
      frontYaw,
      focus,
      expression,
      expressionPreset,
      strength,
      idle,
      standPose,
      turntable,
      lookAt,
      blink,
      idleStrength,
      double,
      background,
      bg,
      bg2,
    } = p;
    const restored =
      last && isStudio(last.preset) !== studio
        ? last
        : style(defaults, studio ? "universal_cel" : "studio_product");
    apply({
      ...restored,
      metalEdits: p.metalEdits,
      glowEdits: p.glowEdits,
      gpu,
      resolution,
      projection,
      frontYaw,
      focus,
      expression,
      expressionPreset,
      strength,
      idle,
      standPose,
      turntable,
      lookAt,
      blink,
      idleStrength,
      double,
      background,
      bg,
      bg2,
    });
  }
  async function open(files: File[]) {
    if (!s || busy) return;
    if (files.filter(isModel).length > 1) {
      setPending(files);
      return;
    }
    setPending([]);
    setBusy("读取文件");
    setMsg("");
    setPick(false);
    setSmartPick(false);
    setPhysHighlight(null);
    setPhysPillActive(false);
    try {
      const hasModel = files.some(isModel);
      const json = files.find((f) =>
        hasModel ? f.name === "render_manifest.json" : /\.json$/i.test(f.name),
      );
      const skippedJson =
        hasModel && !json
          ? files.find((f) => /\.json$/i.test(f.name) && !f.webkitRelativePath)
          : undefined;
      if (hasModel || !json) {
        const asset = await load(files.filter((f) => f !== json));
        s.setAsset(asset);
        setEyeRequest(0);
        setWind({ ...DEFAULT_WIND });
        if (!json && autoStyle.current && !studio) {
          const preset = s.data?.m.character ? "anime_front" : "universal_cel";
          if (preset !== s.p.preset) s.apply(style(s.p, preset));
        }
        // 导入含双臂骨骼的角色模型且无配方覆盖时，默认进入自然站姿待机 + 拖动转人物（转台按需开启）。
        if (!json && asset.mmd?.rigSummary.arms) {
          s.setDragMode("spin");
          setDragMode("spin");
          s.apply({ ...s.p, standPose: true, idle: true, turntable: false });
        } else if (!json) {
          s.setDragMode("orbit");
          setDragMode("orbit");
          s.apply({ ...s.p, standPose: false, idle: false, turntable: false });
        }
        setInspectMetal(false);
        setSmartPick(false);
        setPickedSlot(null);
        setPhysHighlight(null);
        setPhysPillActive(false);
        setLastHitSlot(null);
        setChestLink(true);
        setPhysNote("");
        const parts = asset.mmd?.getPhysicsParts();
        const savedPhys = migrateHangingOverrides(
          loadSavedPhysics(asset.hash) ?? defaultPhysicsConfig(),
          parts,
        );
        setTrace(null);
        setPhysicsOnly(false);
        setPhysCfg(savedPhys);
        if (asset.mmd) {
          s.setPhysicsConfig(savedPhys);
          const firstCat = parts?.categories[0]?.id ?? "cloth";
          setPhysCat(firstCat);
          setPhysChain(null);
        }
        s.setPickedSlot(null);
        setMorphCat(0);
        setShowAllMorphs(false);
        setName(asset.name);
        setView("front");
        setP(s.p);
      }
      if (skippedJson)
        setMsg(
          `已忽略 ${skippedJson.name}（同批拖入仅自动应用 render_manifest.json，其他配方请单独拖入或点击右上角“导入配方”）`,
        );
      if (json) {
        const data = JSON.parse(await json.text()),
          settings = parseParams(data);
        autoStyle.current = false;
        if (isStudio(settings.preset) !== studio) previous.current = p;
        s.apply(settings);
        setP(s.p);
        s.reset();
        setView("front");
        if (settings.metalEdits && !s.p.metalEdits)
          setMsg("模型不同，已跳过材质修正并恢复其余参数");
        else if (data.sha256 && s.data?.asset.hash !== data.sha256)
          setMsg("清单对应的模型与当前文件不同，已恢复渲染参数");
      }
    } catch (e) {
      setMsg(String(e));
    } finally {
      setBusy("");
    }
  }
  async function run() {
    if (!s || busy) return;
    setBusy("准备导出");
    setMsg("");
    try {
      await exportZip(s, setBusy);
    } catch (e) {
      setMsg(String(e));
    } finally {
      setBusy("");
    }
  }
  function updatePhysFeel(patch: Partial<PartFeel>) {
    if (!s || !d?.asset.mmd) return;
    const next: PhysicsConfig = {
      version: 1,
      categories: { ...physCfg.categories },
      chains: { ...physCfg.chains },
    };
    if (physChain) {
      next.chains[physChain] = { ...next.chains[physChain], ...patch };
    } else {
      next.categories[physCat] = { ...next.categories[physCat], ...patch };
      // 左右胸联动时清空单侧覆盖，保证两侧手感始终一致。
      if (physCat === "chest" && chestLink) {
        delete next.chains["chest:chestL"];
        delete next.chains["chest:chestR"];
      }
    }
    setPhysCfg(next);
    setPhysNote("");
    s.setPhysicsConfig(next);
  }
  function applyPhysPreset(feel: PartFeel) {
    // 切换手感不覆盖已校准的受风灵敏度，也不让单链丢失分类继承。
    const { windSens, ...rest } = feel;
    updatePhysFeel(rest);
    setPhysNote(`已套用预设，满意记得点“保存”`);
  }
  function resetCurrentPhys() {
    if (!s || !d?.asset.mmd) return;
    const next: PhysicsConfig = {
      version: 1,
      categories: { ...physCfg.categories },
      chains: { ...physCfg.chains },
    };
    if (physChain) {
      delete next.chains[physChain];
      setPhysNote("已恢复这块为默认");
    } else {
      next.categories[physCat] = { ...DEFAULT_CATEGORY_FEEL[physCat] };
      for (const ch of d.asset.mmd.getPhysicsParts().chains) {
        if (ch.category === physCat) delete next.chains[ch.key];
      }
      setPhysNote("已恢复这一类为默认");
    }
    if (!Object.keys(next.chains).length) {
      const allDef = JSON.stringify(next) === JSON.stringify(defaultPhysicsConfig());
      if (allDef) clearSavedPhysics(d.asset.hash);
    }
    setPhysCfg(next);
    s.setPhysicsConfig(next);
  }
  function resetAllPhys() {
    if (!s || !d?.asset.mmd) return;
    const fresh = defaultPhysicsConfig();
    clearSavedPhysics(d.asset.hash);
    setPhysCfg(fresh);
    setPhysChain(null);
    setChestLink(true);
    s.setPhysicsConfig(fresh);
    setPhysNote("已恢复全部部位为默认手感");
  }
  function toggleChestLink() {
    if (!d?.asset.mmd) return;
    const catChains = d.asset.mmd
      .getPhysicsParts()
      .chains.filter((c) => c.category === "chest");
    if (chestLink) {
      setChestLink(false);
      const side = catChains.some((c) => c.key === lastChestSide)
        ? lastChestSide
        : (catChains[0]?.key ?? null);
      setPhysChain(side);
      setPhysHighlight(side);
      setPhysNote("已切换为左右胸分开调");
    } else {
      setChestLink(true);
      setPhysChain(null);
      setPhysHighlight("cat:chest");
      const next: PhysicsConfig = {
        version: 1,
        categories: { ...physCfg.categories },
        chains: { ...physCfg.chains },
      };
      delete next.chains["chest:chestL"];
      delete next.chains["chest:chestR"];
      setPhysCfg(next);
      s?.setPhysicsConfig(next);
      setPhysNote("已切回左右胸联动");
    }
  }
  function toggleSmartPick() {
    const next = !smartPick;
    setSmartPick(next);
    if (next) {
      setPick(false);
      changePickMode(false);
    } else {
      setPhysHighlight(null);
      setPhysPillActive(false);
      setLastHitSlot(null);
      selectSlot(null);
      setPhysNote("");
    }
  }
  function saveCurrentPhys() {
    if (!d?.asset.mmd) return;
    const ok = savePhysics(d.asset.hash, physCfg);
    setPhysNote(ok ? "已保存到本机，下次打开自动恢复" : "本机存储不可用，请用导出文件备份");
  }
  function exportCurrentPhys() {
    const label = (name || "model").replace(/\.[^.]+$/, "");
    download(
      new Blob([JSON.stringify(physCfg, null, 2)], { type: "application/json" }),
      `${label}_摆动手感.json`,
    );
    setPhysNote("已导出配置文件");
  }
  async function importPhysFile(file: File) {
    if (!s || !d?.asset.mmd) return;
    try {
      const parsed = migrateHangingOverrides(
        sanitizePhysicsConfig(JSON.parse(await file.text())),
        d.asset.mmd.getPhysicsParts(),
      );
      setPhysCfg(parsed);
      s.setPhysicsConfig(parsed);
      setPhysNote("已读取并生效，满意记得点“保存”");
    } catch {
      setPhysNote("配置文件格式不对，没法读取");
    }
  }
  const icon = (
    title: string,
    el: React.ReactNode,
    fn: () => void,
    active = false,
  ) => (
    <button
      className={"icon " + (active ? "active" : "")}
      title={title}
      aria-label={title}
      onClick={fn}
    >
      {el}
    </button>
  );
  function slider(k: keyof typeof ranges, title: string, step = 0.01) {
    const [min, max] = ranges[k];
    return (
      <label className="slider">
        {title}
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={p[k]}
          onChange={(e) => apply({ [k]: +e.target.value })}
        />
        <output>
          {k === "reflect" ||
          k === "metalBoost" ||
          k === "hairColor" ||
          k === "fringeReveal" ||
          k === "idleStrength"
            ? Math.round(p[k] * 100) + "%"
            : step === 1
              ? p[k] + "°"
              : p[k].toFixed(step < 0.01 ? 3 : 2)}
        </output>
      </label>
    );
  }
  function toggle(
    k: "double" | "mtoon" | "ao" | "inferMetal" | "lookAt" | "blink",
    title: string,
  ) {
    return (
      <label className="row">
        {title}
        <input
          type="checkbox"
          checked={p[k]}
          onChange={() => apply({ [k]: !p[k] })}
        />
      </label>
    );
  }
  function swatch(k: "ink" | "bg" | "bg2", title: string) {
    return (
      <label className="row">
        {title}
        <span>
          {p[k]}{" "}
          <input
            type="color"
            value={p[k]}
            onChange={(e) => apply({ [k]: e.target.value })}
          />
        </span>
      </label>
    );
  }
  function options(
    k: "outline" | "projection" | "background" | "bands",
    choices: Record<string, string>,
  ) {
    return (
      <div className="segments">
        {Object.entries(choices).map(([id, label]) => (
          <button
            key={id}
            className={String(p[k]) === id ? "chosen" : ""}
            onClick={() => apply({ [k]: k === "bands" ? +id : id })}
          >
            {label}
          </button>
        ))}
      </div>
    );
  }
  const onChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.length) open([...e.target.files]);
    e.target.value = "";
  };
  const alerts = [
    msg,
    studio && s && !s.pipeline.hdr
      ? "当前显卡不支持浮点渲染，已改用半球补光，高光细节有限"
      : "",
    ...(d?.asset.warnings ?? []),
    p.outline === "hull" && d?.m.masked
      ? "检测到镂空材质，已自动使用屏幕描边"
      : "",
  ].filter(Boolean);
  const q = s ? quality(s.profile, p).tier : "lite";
  return (
    <main
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) setDrag(false);
      }}
      onDrop={async (e) => {
        e.preventDefault();
        setDrag(false);
        try {
          await open(await dropped(e.dataTransfer));
        } catch (e) {
          setMsg(String(e));
        }
      }}
    >
      <input
        id="model"
        hidden
        type="file"
        multiple
        ref={input}
        onChange={onChange}
      />
      <input hidden type="file" multiple ref={folder} onChange={onChange} />
      <input
        hidden
        type="file"
        accept=".json"
        ref={recipe}
        onChange={onChange}
      />
      <input
        hidden
        type="file"
        accept=".json,application/json"
        ref={physFile}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) importPhysFile(f);
          e.target.value = "";
        }}
      />
      <input
        hidden
        type="file"
        multiple
        accept=".glb,.gltf,.fbx,.obj,.mtl,.bin,.png,.jpg,.jpeg,.webp,.tga,.bmp"
        ref={sceneInput}
        onChange={(e) => {
          void loadSceneFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <header>
        <div className="logo">
          <Box size={23} strokeWidth={2.4} />
        </div>
        <b>Toon Studio</b>
        <i />
        <button
          className="import"
          onClick={() => input.current?.click()}
          disabled={!!busy}
        >
          <Upload />
          导入模型
        </button>
        <button
          className="folder"
          onClick={() => folder.current?.click()}
          disabled={!!busy}
          title="导入文件夹"
          aria-label="导入文件夹"
        >
          <FolderOpen />
          <span>MMD 文件夹</span>
        </button>
        <div className="spacer" />
        <div className="gpu" title={s?.profile.renderer}>
          <Cpu />
          <select
            aria-label="显卡档位"
            disabled={!!busy}
            value={p.gpu}
            onChange={(e) => apply({ gpu: e.target.value as Tier })}
          >
            {Object.entries(tiers).map(([k, l]) => (
              <option key={k} value={k}>
                {k === "auto" ? "自动 · " + tiers[q].split("（")[0] : l}
              </option>
            ))}
          </select>
          <ChevronDown />
        </div>
        <button className="primary" disabled={!name || !!busy} onClick={run}>
          <Download />
          {busy || "导出六视图"}
        </button>
      </header>
      <section
        className={
          "viewport " + (p.background === "transparent" ? "checker" : "")
        }
      >
        <canvas
          ref={canvas}
          style={{
            cursor:
              pick || smartPick || (inspectMetal && editMetal)
                ? "crosshair"
                : "grab",
          }}
          onPointerDown={(e) => {
            pickStart.current = smartPick
              ? { x: e.clientX, y: e.clientY, moved: false }
              : null;
            if (pick || (smartPick && !piecePick) || (inspectMetal && editMetal)) return;
            if (e.button === 0 && dragMode === "spin" && s?.data?.asset.mmd) {
              spinDrag.current = {
                x0: e.clientX,
                y0: e.clientY,
                x: e.clientX,
                y: e.clientY,
                lock: "none",
                at: performance.now(),
              };
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                /* 忽略合成事件无活跃指针 */
              }
              s.beginSpinDrag();
              return;
            }
            lastDrag.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerMove={(e) => {
            const start = pickStart.current;
            if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) >= 4)
              start.moved = true;
            if (spinDrag.current && s) {
              const now = performance.now();
              const st = spinDrag.current;
              const dx = e.clientX - st.x;
              const dy = e.clientY - st.y;
              st.x = e.clientX;
              st.y = e.clientY;
              const dt = Math.min(0.05, Math.max(0.004, (now - st.at) / 1000));
              st.at = now;
              if (st.lock === "none") {
                const tx = Math.abs(e.clientX - st.x0);
                const ty = Math.abs(e.clientY - st.y0);
                if (tx >= 4 || ty >= 4) {
                  // 横向优先锁死偏航：仅在明显竖直拖动（ty > tx * 1.4）时才允许俯仰。
                  st.lock = ty > tx * 1.4 ? "pitch" : "yaw";
                }
              }
              if (st.lock === "yaw") {
                s.dragSpinBy(dx, dt);
              } else if (st.lock === "pitch") {
                if (Math.abs(dx) <= Math.abs(dy) * 1.4) {
                  s.tiltCamera(dy);
                  if (p.idle) {
                    const h = Math.max(1, e.currentTarget.getBoundingClientRect().height);
                    s.addDragImpulse(0, (dy / h) * 16);
                  }
                }
              }
              return;
            }
            if (!s?.data?.asset.mmd || !p.idle) return;
            const b = e.currentTarget.getBoundingClientRect();
            if (
              dragMode === "orbit" &&
              e.buttons !== 0 &&
              lastDrag.current &&
              !pick &&
              !smartPick &&
              !(inspectMetal && editMetal)
            ) {
              const dx = (e.clientX - lastDrag.current.x) / Math.max(1, b.width);
              const dy = (e.clientY - lastDrag.current.y) / Math.max(1, b.height);
              lastDrag.current = { x: e.clientX, y: e.clientY };
              s.addDragImpulse(dx * 10, dy * 10);
            } else {
              lastDrag.current = null;
            }
            if (!p.lookAt) return;
            const nx = (2 * (e.clientX - b.left)) / b.width - 1;
            const ny = 1 - (2 * (e.clientY - b.top)) / b.height;
            s.setPointer(nx, ny, true);
          }}
          onPointerUp={() => {
            if (spinDrag.current) {
              spinDrag.current = null;
              s?.endSpinDrag();
            }
            lastDrag.current = null;
          }}
          onPointerCancel={() => {
            if (spinDrag.current) {
              spinDrag.current = null;
              s?.endSpinDrag();
            }
            lastDrag.current = null;
          }}
          onLostPointerCapture={() => {
            if (spinDrag.current) {
              spinDrag.current = null;
              s?.endSpinDrag();
            }
          }}
          onPointerLeave={() => {
            if (!spinDrag.current) lastDrag.current = null;
            s?.setPointer(0, 0, false);
          }}
          onClick={(e) => {
            if (pick && s) {
              const focus = s.pick(e.clientX, e.clientY);
              if (focus) {
                apply({ focus });
                setPick(false);
                s.reset("closeup_face");
                setView("closeup_face");
              }
            } else if (smartPick && s) {
              if (pickStart.current?.moved) return;
              if (piecePick) {
                const hit = s.pickPiece(
                  e.clientX,
                  e.clientY,
                  e.altKey ? piecePick.pieces.at(-1) : undefined,
                );
                const pieces = hit
                  ? selectPiece(piecePick.pieces, hit, e.shiftKey)
                  : [];
                setPiecePick({ pieces, isolated: piecePick.isolated && !!pieces.length });
                return;
              }
              if (s.pickEyes(e.clientX,e.clientY)) {
                setEyeRequest(n=>n+1);
                setPhysHighlight(null);
                setPhysPillActive(false);
                selectSlot(null);
                return;
              }
              const hitPart = s.pickPhysicsPart(e.clientX, e.clientY);
              if (hitPart) {
                setPhysCat(hitPart.category);
                setLastHitSlot(hitPart.slotIndex ?? null);
                setPhysPillActive(true);
                selectSlot(null);
                if (hitPart.category === "chest") {
                  setLastChestSide(hitPart.chainKey);
                  if (chestLink) {
                    setPhysChain(null);
                    setPhysHighlight("cat:chest");
                    s.setPickedPart("cat:chest");
                    setPhysNote("已选中「左右胸联动」，可继续点其他部位切换");
                  } else {
                    setPhysChain(hitPart.chainKey);
                    setPhysHighlight(hitPart.chainKey);
                    s.setPickedPart(hitPart.chainKey);
                    setPhysNote(`已选中「${hitPart.label}」，可继续点其他部位切换`);
                  }
                } else {
                  setPhysChain(hitPart.chainKey);
                  setPhysHighlight(hitPart.chainKey);
                  s.setPickedPart(hitPart.chainKey);
                  setPhysNote(`已选中「${hitPart.label}」，可继续点其他部位切换`);
                }
                return;
              }
              const slotIdx = s.pickMmdSlot(e.clientX, e.clientY);
              if (slotIdx !== undefined) {
                // 简单模式下避免误点脖子/肩部皮肤把整个人染绿；仅在高级模式自动切去改材质。
                if (!advancedUi) {
                  setPhysNote("这块没有摆动骨骼，点胸口衣面/裙摆/头发试试（改材质请切到「高级」）");
                  return;
                }
                setPhysHighlight(null);
                setPhysPillActive(false);
                setLastHitSlot(slotIdx);
                selectSlot(slotIdx);
                if (metalList.current) {
                  metalList.current.open = true;
                  metalList.current
                    .querySelectorAll("li")
                    [slotIdx]?.scrollIntoView({ block: "nearest" });
                }
                setPhysNote("此处无物理，已自动切到材质高亮");
                return;
              }
              // 点到空白背景：退出连续点选并清除高亮。
              setSmartPick(false);
              setPhysHighlight(null);
              setPhysPillActive(false);
              setLastHitSlot(null);
              selectSlot(null);
              setPhysNote("");
            } else if (inspectMetal && editMetal && s) {
              const i = s.pickMmdSlot(e.clientX, e.clientY);
              if (i === undefined) return;
              selectSlot(i);
              if (metalList.current) {
                metalList.current.open = true;
                metalList.current
                  .querySelectorAll("li")
                  [i]?.scrollIntoView({ block: "nearest" });
              }
            }
          }}
        />
        <div className="meta">
          <Box />
          {name || "未载入模型"}
          {name === "PICO-01" && <small>示例</small>}
        </div>
        <fieldset className="tools" disabled={!!busy}>
          {icon("重置视角", <RotateCcw />, () => {
            s?.reset();
            setView("front");
          })}
          {icon("点击模型锁定特写焦点", <Focus />, () => {
            const next = !pick;
            setPick(next);
            if (next) setSmartPick(false);
          }, pick)}
          {d?.asset.mmd &&
            icon(
              smartPick
                ? "退出智能点选（Esc）"
                : "智能点选（自动 / 单件饰品）",
              <MousePointerClick />,
              toggleSmartPick,
              smartPick,
            )}
          {p.focus &&
            icon("清除特写焦点", <Scan />, () => apply({ focus: null }))}
          {icon("清空模型", <Trash2 />, () => {
            s?.clear();
            setName("");
            setMsg("");
            setPick(false);
            setSmartPick(false);
            setPhysChain(null);
            setPhysHighlight(null);
            setPhysPillActive(false);
            setLastHitSlot(null);
            setChestLink(true);
            setPhysNote("");
            setInspectMetal(false);
            setPickedSlot(null);
            setMorphCat(0);
            setPerf(null);
          })}
        </fieldset>
        {smartPick && d?.asset.mmd && (
          <fieldset className="pick-modes" disabled={!!busy} aria-label="智能点选模式">
            <button
              aria-pressed={!piecePick}
              title="按物理链或材质点选"
              onClick={() => changePickMode(false)}
            >自动</button>
            <button
              aria-pressed={!!piecePick}
              title="按相连的网格选发饰、裙饰等，Shift 加选或移除"
              onClick={() => changePickMode(true)}
            >单件</button>
          </fieldset>
        )}
        {smartPick && piecePick && d && (
          <div className="slot-pill piece-pill" role="region" aria-label="单件选择">
            <BoxSelect />
            {piecePick.pieces.length > 0 ? (
              <>
                <b aria-live="polite">
                  {piecePick.pieces.length === 1
                    ? (d.m.reports[piecePick.pieces[0].slot]?.name || "网格") +
                      ` · ${piecePick.pieces[0].number}/${piecePick.pieces[0].total}`
                    : "已选 " + piecePick.pieces.length + " 块"}
                </b>
                <span>{piecePick.pieces.reduce((n, part) => n + part.faces.length, 0)} 面</span>
                <button
                  aria-pressed={piecePick.isolated}
                  className={piecePick.isolated ? "chosen" : ""}
                  title="仅影响工作台预览，导出仍包含整个模型"
                  onClick={() => setPiecePick({ ...piecePick, isolated: !piecePick.isolated })}
                >{piecePick.isolated ? "显示全部" : "只看选中"}</button>
                {icon("清空单件选择", <X />, () => changePickMode(true))}
              </>
            ) : <b>点选发饰或裙饰</b>}
            <small>{piecePick.isolated ? "当前仅预览选区" : "Shift 加减 · Alt 切换遮挡层"} · Esc 退出</small>
          </div>
        )}
        {alerts.length > 0 && (
          <div className="alert" role="alert">
            <TriangleAlert />
            <div>
              {alerts.map((a, i) => (
                <div key={i}>{a}</div>
              ))}
            </div>
            {msg && icon("关闭", <X />, () => setMsg(""))}
          </div>
        )}
        {!name && !busy && (
          <button className="empty" onClick={() => input.current?.click()}>
            <BoxSelect />
            选择模型
          </button>
        )}
        {pickedSlot === null &&
          physPillActive &&
          d?.asset.mmd &&
          (() => {
            const parts = d.asset.mmd.getPhysicsParts();
            if (!parts.categories.length) return null;
            const activeCat = parts.categories.some((c) => c.id === physCat)
              ? physCat
              : parts.categories[0].id;
            const catChains = parts.chains.filter((c) => c.category === activeCat);
            const activeChain =
              physChain && catChains.some((c) => c.key === physChain)
                ? physChain
                : null;
            const meta = activeChain
              ? catChains.find((c) => c.key === activeChain)
              : null;
            const feel = resolveFeel(physCfg, activeCat, activeChain ?? undefined);
            const pillTitle =
              activeCat === "chest"
                ? chestLink
                  ? "左右胸联动"
                  : (meta?.label ?? "左右胸")
                : (meta?.label ?? CATEGORY_LABELS[activeCat]);
            return (
              <div className="slot-pill phys-pill" role="region" aria-label="已选中物理部位">
                <div className="phys-pill-head">
                  <SlidersHorizontal />
                  <b>{pillTitle}</b>
                  {activeCat === "chest" && (
                    <button
                      className={chestLink ? "chosen" : ""}
                      onClick={toggleChestLink}
                      title="切换左右胸联动或分开调"
                    >
                      {chestLink ? "分开" : "联动"}
                    </button>
                  )}
                  {icon("关闭", <X />, () => {
                    setPhysPillActive(false);
                    setPhysHighlight(null);
                    setPhysNote("");
                  })}
                </div>
                <div className="phys-pill-row">
                  <label className="pill-slider" title="稳重程度：向左软弹，向右稳重">
                    <span>稳重</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={feel.steady}
                      onChange={(e) => updatePhysFeel({ steady: +e.target.value })}
                    />
                    <output>{Math.round(feel.steady * 100)}%</output>
                  </label>
                </div>
                <div className="phys-pill-row">
                  <label className="pill-slider" title="摆动大小">
                    <span>摆动</span>
                    <input
                      type="range"
                      min={0.2}
                      max={2.0}
                      step={0.05}
                      value={feel.swing}
                      onChange={(e) => updatePhysFeel({ swing: +e.target.value })}
                    />
                    <output>{Math.round(feel.swing * 100)}%</output>
                  </label>
                </div>
                <div className="phys-pill-foot">
                  <button onClick={resetCurrentPhys} title="恢复当前部位为默认">
                    重置
                  </button>
                  {lastHitSlot !== null && d.m.reports[lastHitSlot] && (
                    <button
                      onClick={() => selectSlot(lastHitSlot)}
                      title="切换为调整该命中点的材质发光/金属"
                    >
                      改此处材质
                    </button>
                  )}
                </div>
              </div>
            );
          })()}
        {pickedSlot !== null && d?.m.reports[pickedSlot] && (() => {
          const r = d.m.reports[pickedSlot];
          const glowVal = p.glowEdits?.slots[pickedSlot] ?? "auto";
          const metalVal = p.metalEdits?.slots[pickedSlot] ?? "auto";
          return (
            <div className="slot-pill" role="region" aria-label="已选中部位">
              <Sparkles />
              <b title={r.name}>
                {pickedSlot + 1} · {materialNameLabel(r.name, pickedSlot)}
              </b>
              {editMetal && r.mode !== "blend" && (
                <>
                  <button
                    className={r.glowApplied ? "chosen" : ""}
                    onClick={() =>
                      setGlow(pickedSlot, r.glowApplied ? "off" : "glow")
                    }
                  >
                    {r.glowApplied ? "取消发光" : "银白发光"}
                  </button>
                  <select
                    aria-label="选中部位金属"
                    value={metalVal}
                    onChange={(e) => {
                      const v = e.target.value as MetalEdit | "auto";
                      if (v !== "auto" && v !== "off")
                        updateSlot(pickedSlot, "off", v);
                      else setMetal(pickedSlot, v);
                    }}
                  >
                    <option value="auto">金属:自动</option>
                    <option value="gold">金色区</option>
                    <option value="silver">银灰区</option>
                    <option value="full">整槽金属</option>
                    <option value="off">原样</option>
                  </select>
                  {(glowVal !== "auto" || metalVal !== "auto") && (
                    <button
                      title="恢复自动识别"
                      onClick={() => updateSlot(pickedSlot, "auto", "auto")}
                    >
                      自动
                    </button>
                  )}
                </>
              )}
              {icon("取消选中", <X />, () => selectSlot(null))}
            </div>
          );
        })()}
        <fieldset disabled={!!busy} className="angles">
          {(Object.keys(labels) as View[]).map((v) => (
            <button
              key={v}
              className={view === v ? "active" : ""}
              onClick={() => {
                s?.reset(v);
                setView(v);
              }}
            >
              {labels[v]}
            </button>
          ))}
        </fieldset>
        <footer>
          <em />
          WebGL 2 <i />
          {d?.faces.toLocaleString() ?? 0} 三角面
          <i />
          {d?.m.reports.length ?? 0} 材质
          <div className="spacer" />
          {p.resolution} × {p.resolution} px
        </footer>
      </section>
      <aside>
        <fieldset disabled={!!busy}>
          <div className="panelTitle">
            <SlidersHorizontal />
            {advancedUi ? "渲染设置" : "外观设置"}
            <div className="spacer" />
            <div className="segments ui-mode" role="group" aria-label="界面模式">
              <button
                className={!advancedUi ? "chosen" : ""}
                aria-pressed={!advancedUi}
                onClick={() => setAdvancedUi(false)}
              >
                简单
              </button>
              <button
                className={advancedUi ? "chosen" : ""}
                aria-pressed={advancedUi}
                onClick={() => setAdvancedUi(true)}
              >
                高级
              </button>
            </div>
            {advancedUi && (
              <>
                {icon("导入配方或清单", <FileUp />, () => recipe.current?.click())}
                {icon("保存配方", <FileDown />, () =>
                  download(
                    new Blob([JSON.stringify({ params: p }, null, 2)]),
                    p.preset + ".json",
                  ),
                )}
              </>
            )}
            {icon("重置参数", <RotateCcw />, () =>
              apply(studio ? style(defaults, p.preset) : defaults),
            )}
          </div>
          {d?.asset.mmd && (() => {
            const allExprs = d.asset.mmd.expressions;
            const panels = d.asset.mmd.panels;
            const coreCount = allExprs.filter(isCoreMorph).length;
            const canToggleAll = coreCount > 0 && coreCount < allExprs.length;
            const visibleExprs = allExprs
              .map((raw, i) => ({ raw, i, panel: panels[i] ?? 4 }))
              .filter(({ raw, i, panel }) => {
                if (i === p.expression) return true;
                if (morphCat !== 0 && panel !== morphCat) return false;
                return showAllMorphs || !canToggleAll || isCoreMorph(raw);
              });
            const rigSummaryText = [
              d.asset.mmd.rigSummary.spine && "脊椎",
              d.asset.mmd.rigSummary.head && "头颈",
              d.asset.mmd.rigSummary.eyes && "眼球",
              d.asset.mmd.rigSummary.shoulders && "双肩",
              d.asset.mmd.rigSummary.grants > 0 &&
                `赋予 ${d.asset.mmd.rigSummary.grants}`,
              d.asset.mmd.rigSummary.blink && "眨眼",
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <article>
                <h3>
                  <Box />
                  {advancedUi ? "MMD" : "动作与表情"}{" "}
                  <small title={rigSummaryText || undefined}>
                    {d.asset.mmd.bones} 骨骼
                  </small>
                  <div className="spacer" />
                  {perf && (p.idle || p.turntable) && (
                    <small className="perf">
                      {Math.round(perf.fps)} FPS · {perf.ms.toFixed(1)} ms
                    </small>
                  )}
                </h3>
                <div className="motion-bar">
                  <button
                    className={p.idle ? "motion-play active" : "motion-play"}
                    aria-pressed={p.idle}
                    onClick={() => apply({ idle: !p.idle })}
                  >
                    {p.idle ? <Pause /> : <Play />}
                    {p.idle ? "暂停待机" : "播放待机"}
                  </button>
                  <button
                    className={p.turntable ? "motion-play active" : "motion-play"}
                    aria-pressed={p.turntable}
                    onClick={() => {s?.cancelTurn(); apply({ turntable: !p.turntable })}}
                  >
                    {p.turntable ? "停转台" : "转台"}
                  </button>
                  <button
                    className="motion-reset"
                    title="停止并归位到默认姿势，保留风场设置"
                    onClick={() => {
                      s?.setPointer(0, 0, false);
                      s?.resetSpin();
                      s?.setPhysicsOnly(false);
                      setPhysicsOnly(false);
                      apply({ idle: false, standPose: false, turntable: false });
                    }}
                  >
                    <RotateCcw />
                    归位
                  </button>
                </div>
                {s && d.asset.mmd.action && (
                  <ActionTools
                    key={d.asset.hash}
                    action={d.asset.mmd.action}
                    playing={p.idle}
                    manualExpression={!!p.expressionPreset || p.expression >= 0}
                    applyPlayback={(playing) => {
                      if (turnState !== "idle") s.cancelTurn();
                      apply({ standPose: true, idle: playing, turntable: false });
                    }}
                  />
                )}
                {s && <MotionTools key={d.asset.hash} studio={s} eyeRequest={eyeRequest} turn={turnState}
                  stopTable={(standing)=>{if(p.turntable || (standing && !p.standPose))apply({turntable:false,standPose:standing || p.standPose})}}/>}
                <div className="segments" style={{ marginBottom: 8 }}>
                  <button
                    className={dragMode === "spin" ? "chosen" : ""}
                    aria-pressed={dragMode === "spin"}
                    onClick={() => {
                      s?.setDragMode("spin");
                      setDragMode("spin");
                    }}
                  >
                    拖动转人物
                  </button>
                  <button
                    className={dragMode === "orbit" ? "chosen" : ""}
                    aria-pressed={dragMode === "orbit"}
                    onClick={() => {
                      s?.setDragMode("orbit");
                      setDragMode("orbit");
                    }}
                  >
                    自由视角
                  </button>
                </div>
                <div className="motion-toggles">
                  {d.asset.mmd.rigSummary.arms && (
                    <label>
                      <input
                        type="checkbox"
                        checked={p.standPose}
                        onChange={() => apply({ standPose: !p.standPose })}
                      />
                      自然站姿
                    </label>
                  )}
                  <label>
                    <input
                      type="checkbox"
                      checked={p.lookAt}
                      onChange={() => apply({ lookAt: !p.lookAt })}
                    />
                    视线跟随
                  </label>
                  {d.asset.mmd.rigSummary.blink && (
                    <label>
                      <input
                        type="checkbox"
                        checked={p.blink}
                        onChange={() => apply({ blink: !p.blink })}
                      />
                      自然眨眼
                    </label>
                  )}
                </div>
                {slider("idleStrength", "动作幅度")}
                {allExprs.length > 0 && (
                  <>
                    <div className="expr-head">
                      <span>{advancedUi ? "粗略 · 统一神态" : "常用表情"}</span>
                    </div>
                    <div className="expr-grid expr-unified">
                      {UNIFIED_PRESETS.map((preset) => {
                        const available =
                          preset.id === "" ||
                          resolvePresetWeights(
                            allExprs,
                            preset.id,
                            d.asset.mmd!.unsafePresetIndices,
                          ).length > 0;
                        const active =
                          p.expressionPreset === preset.id &&
                          (preset.id !== "" || p.expression < 0);
                        return (
                          <button
                            key={preset.id || "default"}
                            disabled={!available}
                            className={active ? "chosen" : ""}
                            onClick={() =>
                              apply({
                                expressionPreset: preset.id,
                                expression: -1,
                                strength: 1,
                              })
                            }
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                    <details className="fold-sub" open={advancedUi}>
                      <summary>
                        <span>{advancedUi ? "细挑 · 单项微调" : "精细挑表情"}</span>
                        {canToggleAll && (
                          <button
                            className="expr-more"
                            onClick={(e) => {
                              e.preventDefault();
                              setShowAllMorphs(!showAllMorphs);
                            }}
                          >
                            {showAllMorphs
                              ? `精简 (${coreCount})`
                              : `全部 (${allExprs.length})`}
                          </button>
                        )}
                      </summary>
                      <div className="expr-cats" role="group" aria-label="表情部位筛选">
                        {(
                          [
                            [0, "全部"],
                            [1, "眉"],
                            [2, "眼"],
                            [3, "嘴"],
                            [4, "其他"],
                          ] as const
                        ).map(([cat, label]) => (
                          <button
                            key={cat}
                            className={morphCat === cat ? "chosen" : ""}
                            onClick={() => setMorphCat(cat)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      <label className="row">
                        表情
                        <select
                          aria-label="MMD 表情"
                          value={p.expression}
                          onChange={(e) => apply({ expression: +e.target.value })}
                        >
                          <option value={-1}>
                            {p.expressionPreset ? "不额外叠加" : "默认状态"}
                          </option>
                          {visibleExprs.map(({ raw, i }) => {
                            const unsafe = d.asset.mmd!.unsafePresetIndices.has(i);
                            const label = morphLabel(raw, i);
                            return (
                              <option
                                key={i}
                                value={i}
                                title={
                                  unsafe
                                    ? `${raw || label}（原模睫毛与眼皮位移比例异常）`
                                    : raw || undefined
                                }
                              >
                                {unsafe ? `${label}（原模错位）` : label}
                              </option>
                            );
                          })}
                        </select>
                      </label>
                      {(p.expression >= 0 || p.expressionPreset !== "") &&
                        slider("strength", "强度")}
                    </details>
                  </>
                )}
              </article>
            );
          })()}
          {advancedUi && d?.asset.mmd && (
            <label className="wind-show" title="青色为身体，橙色为裙摆，绿色为气流吹向。仅预览。">
              <input type="checkbox" checked={wire} onChange={e=>setWire(e.target.checked)}/>
              物理碰撞体线框
            </label>
          )}
          {d?.asset.mmd && (
            <WindCard cfg={wind} playing={turnState==="running" || (turnState!=="paused" && (p.idle || physicsOnly || trace === "running"))}
              canSimulate={d.asset.mmd.getPhysicsParts().categories.some(c => c.id !== "chest")}
              onChange={next => {
                setWind(next);
                s?.setWindConfig(next);
              }}/>
          )}
          {d?.asset.mmd && (() => {
            const parts = d.asset.mmd.getPhysicsParts();
            if (!parts.categories.length) return null;
            const activeCat = parts.categories.some((c) => c.id === physCat)
              ? physCat
              : parts.categories[0].id;
            const catChains = parts.chains.filter((c) => c.category === activeCat);
            const activeChain =
              physChain && catChains.some((c) => c.key === physChain)
                ? physChain
                : null;
            const activeChainMeta = activeChain
              ? catChains.find((c) => c.key === activeChain)
              : undefined;
            const feel = resolveFeel(physCfg, activeCat, activeChain ?? undefined);
            const targets = activeChainMeta ? [activeChainMeta] : catChains;
            const percent = (v: number) => Math.round(v * 100) + "%";
            const physSlider = (
              field: keyof PartFeel,
              label: string,
              min: number,
              max: number,
              step: number,
              loHint: string,
              hiHint: string,
              fmt: (v: number) => string,
            ) => (
              <div className="phys-slider">
                <label className="slider">
                  {label}
                  <input
                    type="range"
                    min={min}
                    max={max}
                    step={step}
                    value={feel[field]}
                    onChange={(e) => updatePhysFeel({ [field]: +e.target.value })}
                  />
                  <output>{fmt(feel[field])}</output>
                </label>
                <div className="phys-hints">
                  <span>{loHint}</span>
                  <span>{hiHint}</span>
                </div>
              </div>
            );
            return (
              <article className="phys-card">
                <h3>
                  <SlidersHorizontal />
                  衣服与头发手感
                  <div className="spacer" />
                  <button
                    className={smartPick ? "phys-pick active" : "phys-pick"}
                    aria-pressed={smartPick}
                    title="开启后可切换自动或单件，按 Esc 退出"
                    onClick={toggleSmartPick}
                  >
                    <MousePointerClick />
                    {smartPick ? "退出点选" : "智能点选"}
                  </button>
                </h3>
                <div className="phys-cats" role="group" aria-label="摆动部位">
                  {parts.categories.map((c) => (
                    <button
                      key={c.id}
                      className={activeCat === c.id ? "chosen" : ""}
                      onClick={() => {
                        setPhysCat(c.id);
                        setPhysChain(null);
                        setPhysHighlight("cat:" + c.id);
                        setPhysPillActive(true);
                        setLastHitSlot(null);
                        selectSlot(null);
                        setPhysNote("");
                      }}
                    >
                      {CATEGORY_LABELS[c.id]}
                    </button>
                  ))}
                </div>
                {activeCat === "chest" && (
                  <div className="phys-active-tag">
                    <span>
                      {chestLink
                        ? "当前：左右胸联动"
                        : activeChainMeta
                          ? `当前单独调：${activeChainMeta.label}`
                          : "当前：左右胸分开调"}
                    </span>
                    <button onClick={toggleChestLink}>
                      {chestLink ? "分开调左右" : "切回联动"}
                    </button>
                    {physHighlight && (
                      <button
                        onClick={() => {
                          setPhysHighlight(null);
                          setPhysNote("");
                        }}
                      >
                        清除高亮
                      </button>
                    )}
                  </div>
                )}
                {activeCat !== "chest" && (activeChainMeta || physHighlight) && (
                  <div className="phys-active-tag">
                    <span>
                      {activeChainMeta ? (
                        <>
                          当前单独调：<b>{activeChainMeta.label}</b>
                        </>
                      ) : (
                        <>
                          当前整类高亮：<b>{CATEGORY_LABELS[activeCat]}</b>
                        </>
                      )}
                    </span>
                    {activeChainMeta && (
                      <button
                        onClick={() => {
                          setPhysChain(null);
                          setPhysHighlight("cat:" + activeCat);
                        }}
                      >
                        切回整类
                      </button>
                    )}
                    {physHighlight && (
                      <button
                        onClick={() => {
                          setPhysHighlight(null);
                          setPhysNote("");
                        }}
                      >
                        清除高亮
                      </button>
                    )}
                  </div>
                )}
                <details className="fold-sub motion-test">
                  <summary>动态测试与轨迹</summary>
                  <label>
                    <input type="checkbox" checked={physicsOnly}
                      onChange={e => {
                        setPhysicsOnly(e.target.checked);
                        s?.setPhysicsOnly(e.target.checked);
                      }} />
                    暂停待机时仍模拟物理
                  </label>
                  <p>慢转 1 秒、快转 0.3 秒，均转 90°。左右换向持续 1.6 秒。停下观察 2 秒后自动复位。</p>
                  <div className="phys-presets">
                    {(["慢转", "快转", "左右"] as const).map(kind => (
                      <button key={kind} onClick={() => s?.startProbe(kind, targets)}>
                        {kind}
                      </button>
                    ))}
                    <button disabled={trace !== "running"} onClick={() => s?.stopProbe()}>停止</button>
                  </div>
                  {trace === "running" ? <p role="status">测试中，结束后显示轨迹。调整参数会停止测试。</p>
                    : trace ? <TracePlot trace={trace} /> :
                    <p>选单链可测指定部位，整类默认测骨骼段数最多的一条路径。</p>}
                </details>
                <div className="phys-presets" role="group" aria-label="手感预设">
                  {FEEL_PRESETS.map((pr) => (
                    <button
                      key={pr.id}
                      title={pr.hint}
                      onClick={() => applyPhysPreset(pr.feel)}
                    >
                      {pr.label}
                    </button>
                  ))}
                </div>
                {physSlider(
                  "steady",
                  "稳重程度",
                  0,
                  1,
                  0.02,
                  "软弹像果冻",
                  "利落像真布料",
                  (v) => Math.round(v * 100) + "%",
                )}
                {physSlider(
                  "swing",
                  "摆动大小",
                  0.2,
                  2.0,
                  0.05,
                  "稳一点",
                  "飘得开",
                  (v) => Math.round(v * 100) + "%",
                )}
                <details
                  className="fold-sub"
                  open={advancedUi || !!activeChainMeta}
                >
                  <summary>更多手感细节</summary>
                  {catChains.length > 1 && (
                    <label className="row phys-scope">
                      调节范围
                      <select
                        aria-label="调节范围"
                        value={activeChain ?? ""}
                        onChange={(e) => {
                          const val = e.target.value || null;
                          setPhysChain(val);
                          setPhysHighlight(val);
                          if (activeCat === "chest") {
                            setChestLink(!val);
                            if (val) setLastChestSide(val);
                          }
                          setPhysNote("");
                        }}
                      >
                        <option value="">这一整类（{catChains.length} 处一起调）</option>
                        {catChains.map((ch) => (
                          <option key={ch.key} value={ch.key} title={ch.rawName}>
                            只调：{ch.label}
                            {physCfg.chains[ch.key] ? " *" : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {activeCat !== "chest" &&
                    physSlider("windSens", "受风灵敏度", 0, 2, 0.05, "不受风", "更敏感", percent)}
                  {physSlider(
                    "snappy",
                    "回弹快慢",
                    0.5,
                    1.8,
                    0.05,
                    "慢悠悠",
                    "收得快",
                    (v) => Math.round(v * 100) + "%",
                  )}
                  {physSlider(
                    "weight",
                    "下垂重量",
                    0,
                    2.0,
                    0.05,
                    "轻飘飘",
                    "沉甸甸",
                    (v) => Math.round(v * 100) + "%",
                  )}
                  {targets.some(chain => chain.supportsLag) && <>
                    {targets.some(chain => chain.supportsOrbit) && <>
                      {physSlider("orbit", "绕身惯性", 0, 1.5, 0.05, "基础", "甩开", percent)}
                      {physSlider("fanOut", "转身外展", 0, 1, 0.05, "原样", "向外散开", percent)}
                    </>}
                    {physSlider("tipLag", "末端滞后", 0, 2, 0.05, "紧随", "拖尾", percent)}
                    {physSlider("shape", "造型保持", 0.25, 1.5, 0.05, "柔弯", "挺括", percent)}
                  </>}
                  {["hair", "hanging", "cloth"].includes(activeCat) &&
                    physSlider("verticalDamping", "垂直抑制", 0, 2, 0.05, "自由起伏", "抑制起伏", percent)}
                  {targets.some(chain => chain.supportsDrape) && <>
                    {physSlider("drape", "静态下垂", 0, 1.5, 0.05, "少下垂", "向下垂", percent)}
                    {physSlider("spread", "横向展开", 0, 1.5, 0.05, "收拢", "向外", percent)}
                  </>}
                  {activeCat === "hanging" &&
                    physSlider("wave", "行波幅度", 0, 2, 0.05, "关闭", "明显", percent)}
                  {activeCat === "cloth" &&
                    physSlider(
                      "link",
                      "整片贴合",
                      0,
                      2.0,
                      0.05,
                      "各自飘褶",
                      "整片联动",
                      (v) => Math.round(v * 100) + "%",
                    )}
                  {activeCat !== "chest" &&
                    physSlider(
                      "breeze",
                      "待机微风",
                      0,
                      2.0,
                      0.05,
                      "几乎不动",
                      "风大一点",
                      (v) => Math.round(v * 100) + "%",
                    )}
                </details>
                <div className="phys-actions">
                  <button className="phys-save" onClick={saveCurrentPhys}>
                    保存配置
                  </button>
                  <button onClick={exportCurrentPhys} title="保存成一个小文件方便备份或发给别人">
                    导出
                  </button>
                  <button onClick={() => physFile.current?.click()} title="读取以前导出的手感文件">
                    导入
                  </button>
                  <button onClick={resetCurrentPhys} title="恢复当前选中部位或这一类的默认手感">
                    重置当前
                  </button>
                  <button
                    className="phys-reset-all"
                    onClick={resetAllPhys}
                    title="清空当前模型全部自定义手感，恢复出厂默认"
                  >
                    全部恢复默认
                  </button>
                </div>
                {physNote && <div className="phys-note">{physNote}</div>}
              </article>
            );
          })()}
          <article>
            <h3>
              <Layers />
              {advancedUi ? "风格预设" : "画面风格"}
              <div className="spacer" />
              <div className="segments mode" role="group" aria-label="渲染模式">
                {[false, true].map((real) => (
                  <button
                    key={String(real)}
                    className={real === studio ? "chosen" : ""}
                    aria-pressed={real === studio}
                    onClick={() => {
                      if (real !== studio) switchMode();
                    }}
                  >
                    {real ? <Camera /> : <PenTool />}
                    {real ? "写实" : "动漫"}
                  </button>
                ))}
              </div>
            </h3>
            <div className={studio ? "styles studio" : "styles"}>
              {Object.entries(styles).map(
                ([k, label], i) =>
                  isStudio(k as Style) === studio && (
                    <button
                      key={k}
                      className={p.preset === k ? "selected" : ""}
                      onClick={() => apply(style(p, k as Style))}
                    >
                      <span className={"sample s" + i} />
                      {label}
                    </button>
                  ),
              )}
            </div>
            {suggestCinematic && (
              <button
                className="preset-hint"
                onClick={() => apply(style(p, "anime_cinematic"))}
              >
                <Sparkles />
                {advancedUi
                  ? `推荐：厚涂强对比（检测到 ${miCount} 个 MI_ 材质）`
                  : "推荐：厚涂强对比（更贴合这类模型）"}
              </button>
            )}
          </article>
          <article>
            <h3>
              <Sun />
              {studio
                ? advancedUi
                  ? "摄影棚灯光"
                  : "棚拍打光"
                : advancedUi
                  ? "光影"
                  : "光线与明暗"}
              <div className="spacer" />
              {!studio && advancedUi && options("bands", { 2: "二阶", 3: "三阶" })}
            </h3>
            {studio ? (
              <>
                {slider("exposure", advancedUi ? "曝光 EV" : "画面亮度", 0.05)}
                {slider("light", advancedUi ? "主光角度" : "灯光方向", 1)}
                {slider("key", advancedUi ? "主光强度" : "主灯亮度")}
                {slider("fill", advancedUi ? "环境补光" : "暗处提亮")}
                {advancedUi && (
                  <>
                    {slider("selfShadow", "投影强度")}
                    {slider("roughBias", "粗糙度微调")}
                  </>
                )}
              </>
            ) : (
              <>
                {portraitMode && (
                  <>
                    <div
                      className="segments"
                      role="group"
                      aria-label="灯光方向"
                    >
                      {["左侧光", "正面光", "右侧光", "背光"].map((name, i) => {
                        const light = (i - 1) * 90;
                        const chosen =
                          p.light === light ||
                          (light === 180 && p.light === -180);
                        return (
                          <button
                            key={name}
                            aria-pressed={chosen}
                            className={chosen ? "chosen" : ""}
                            onClick={() => apply({ light })}
                          >
                            {name}
                          </button>
                        );
                      })}
                    </div>
                    {slider("light", advancedUi ? "主光角度" : "光从哪边来", 1)}
                  </>
                )}
                {slider("threshold", advancedUi ? "分界阈值" : "明暗分界")}
                {slider("shadow", advancedUi ? "阴影强度" : "阴影深浅")}
                {!p.preset.endsWith("clay") &&
                  d?.m.reports.some(
                    (m) => m.surface !== "standard" && !(p.mtoon && m.native),
                  ) &&
                  slider("skinSoftness", advancedUi ? "皮肤柔光" : "肤色柔和")}
                {!advancedUi && !p.preset.endsWith("clay") && slider("reflect", "反光亮度")}
                {advancedUi && (
                  <>
                    {slider("soft", "过渡柔度", 0.005)}
                    {slider("rim", "边缘光")}
                    {portraitMode && (
                      <>
                        {d?.m.hasHair && slider("hairColor", "发色保留")}
                        {d?.m.hasHair &&
                          d.m.hasLines &&
                          slider("fringeReveal", "眉睫透显")}
                        <p className="portrait-tip">
                          {!d?.m.hasHair
                            ? "没有可单独调整的头发材质，保留原有材质分区。"
                            : !d.m.hasLines
                              ? "没有可单独透显的眉睫或刘海，仅调整发色和光照。"
                              : "仅透显刘海遮住的眉睫，转到侧面自动减弱。"}
                        </p>
                      </>
                    )}
                    {!p.preset.endsWith("clay") && (
                      <>
                        {slider("reflect", "金属/反射")}
                        {(d?.m.reports.some((m) => m.mmdMetal) || p.metalEdits) &&
                          slider("metalBoost", "金属增强")}
                        {slider("roughBias", "粗糙度微调")}
                      </>
                    )}
                    <details>
                      <summary>更多光照参数</summary>
                      {!portraitMode && slider("light", "主光角度", 1)}
                      {slider("warm", "冷暖偏移")}
                      {slider("shine", "高光强度")}
                    </details>
                    {p.preset.endsWith("clay") && toggle("ao", "接触阴影")}
                  </>
                )}
              </>
            )}
            {advancedUi && !!d?.m.reports.length && (
              <details className="materials" ref={metalList}>
                <summary>
                  材质检查 · {d.m.reports.length}
                  {editMetal && `　金属启用 ${activeMetals}`}
                </summary>
                {editMetal && (
                  <div className="metal-tools">
                    {toggle("inferMetal", "识别无球图金属与局部金银饰")}
                    <label className="row">
                      显示金属范围
                      <input
                        type="checkbox"
                        checked={inspectMetal}
                        onChange={(e) => {
                          d.m.inspectMetal = e.target.checked;
                          setInspectMetal(e.target.checked);
                          if (e.target.checked) {
                            setPhysHighlight(null);
                            setPhysPillActive(false);
                            s?.setPickedPart(null);
                          } else if (!smartPick) selectSlot(null);
                          s?.invalidate();
                        }}
                      />
                    </label>
                    <p>
                      {inspectMetal
                        ? "绿色为生效范围。点击模型定位材质，导出保留原色。"
                        : "点右侧工具栏箭头可在模型上直接选中部位并切换发光/金属。"}
                      {(p.metalEdits || p.glowEdits) && (
                        <button
                          onClick={() =>
                            apply({ metalEdits: null, glowEdits: null })
                          }
                        >
                          清除修正
                        </button>
                      )}
                    </p>
                  </div>
                )}
                <ul>
                  {d.m.reports.map((m, index) => {
                    const edit = p.metalEdits?.slots[index];
                    const glowOn = !!m.glowApplied;
                    const label = materialLabel(m, p, !!d.asset.mmd, index);
                    const zhName = materialNameLabel(m.name, index);
                    return (
                      <li
                        key={index}
                        className={
                          editMetal && pickedSlot === index ? "picked" : ""
                        }
                      >
                        <span
                          style={editMetal ? { cursor: "pointer" } : undefined}
                          title={
                            editMetal
                              ? `点击高亮并选中该部位（原名：${m.name}）`
                              : zhName !== m.name
                                ? `原名：${m.name}`
                                : undefined
                          }
                          onClick={() => {
                            if (editMetal)
                              selectSlot(pickedSlot === index ? null : index);
                          }}
                        >
                          {editMetal && `${index + 1} · `}
                          {zhName}
                        </span>
                        <small>{label}</small>
                        {editMetal &&
                          (m.mode === "blend" ? (
                            <small>透明保护</small>
                          ) : (
                            <select
                              aria-label={`金属修正 ${index + 1} ${m.name}`}
                              value={
                                glowOn
                                  ? "glow"
                                  : p.glowEdits?.slots[index] === "off" &&
                                      !edit
                                    ? "off"
                                    : (edit ?? "auto")
                              }
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val === "glow") {
                                  updateSlot(index, "glow", "off");
                                } else {
                                  const nextGlow =
                                    m.mmdGlow || p.glowEdits?.slots[index]
                                      ? val === "auto"
                                        ? "auto"
                                        : "off"
                                      : "auto";
                                  updateSlot(
                                    index,
                                    nextGlow,
                                    val as MetalEdit | "auto",
                                  );
                                }
                              }}
                            >
                              <option value="auto">自动</option>
                              <option value="glow">银白发光</option>
                              <option value="gold">金色区</option>
                              <option value="silver">银灰区</option>
                              <option value="full">整槽金属</option>
                              <option value="off">原样</option>
                            </select>
                          ))}
                      </li>
                    );
                  })}
                </ul>
              </details>
            )}
          </article>
          {!studio && (
            <article>
              <h3>
                <PenTool />
                {advancedUi ? "描边" : "外轮廓画线"}
              </h3>
              {advancedUi ? (
                options("outline", {
                  screen: "屏幕空间",
                  hull: "反向壳",
                  off: "关闭",
                })
              ) : (
                <div className="segments">
                  <button
                    className={p.outline !== "off" ? "chosen" : ""}
                    onClick={() =>
                      apply({ outline: p.outline === "off" ? "screen" : p.outline })
                    }
                  >
                    开启
                  </button>
                  <button
                    className={p.outline === "off" ? "chosen" : ""}
                    onClick={() => apply({ outline: "off" })}
                  >
                    关闭
                  </button>
                </div>
              )}
              {p.outline !== "off" && (
                <>
                  {slider("width", advancedUi ? "线宽" : "线条粗细", 0.05)}
                  {swatch("ink", "线条颜色")}
                  {advancedUi && p.outline === "screen" && (
                    <details>
                      <summary>边缘检测</summary>
                      {slider("depth", "深度阈值", 0.001)}
                      {slider("crease", "法线阈值")}
                      {slider("fade", "距离衰减")}
                    </details>
                  )}
                </>
              )}
            </article>
          )}
          {advancedUi && (
            <article>
              <h3>
                <Camera />
                相机与模型
              </h3>
              {options("projection", {
                perspective: "透视 80 mm",
                ortho: "正交",
              })}
              {slider("frontYaw", "正面旋转", 1)}
              {toggle("double", "强制双面")}
              {!studio && toggle("mtoon", "保留原生 MToon")}
            </article>
          )}
          <article>
            <h3>
              <Picture />
              背景
            </h3>
            {options("background", {
              solid: "纯色",
              gradient: "渐变",
              transparent: "透明",
            })}
            {p.background !== "transparent" && swatch("bg", "背景色")}
            {p.background === "gradient" && swatch("bg2", "底部颜色")}
          </article>
          <article className="scene-card" aria-label="3D 场景">
            <h3>
              <Layers />
              3D 场景
            </h3>
            <div className="segments">
              <button
                onClick={() => sceneInput.current?.click()}
                disabled={!!busy}
              >
                {sceneName ? "更换场景" : "导入场景"}
              </button>
              {sceneName && (
                <>
                  <button
                    className={sceneTf.visible ? "chosen" : ""}
                    aria-pressed={sceneTf.visible}
                    onClick={() => updateSceneTf({ visible: !sceneTf.visible })}
                  >
                    {sceneTf.visible ? "隐藏场景" : "显示场景"}
                  </button>
                  <button onClick={clearScene}>清空场景</button>
                </>
              )}
            </div>
            {sceneName ? (
              <>
                <p className="simple-tip">当前场景：{sceneName}</p>
                <label className="slider">
                  <span>缩放</span>
                  <input
                    type="range"
                    min={0.1}
                    max={5}
                    step={0.05}
                    value={sceneTf.scale}
                    onChange={(e) =>
                      updateSceneTf({ scale: Number(e.target.value) })
                    }
                  />
                  <output>{sceneTf.scale.toFixed(2)}×</output>
                </label>
                <label className="slider">
                  <span>高度 Y</span>
                  <input
                    type="range"
                    min={-3}
                    max={3}
                    step={0.05}
                    value={sceneTf.y}
                    onChange={(e) =>
                      updateSceneTf({ y: Number(e.target.value) })
                    }
                  />
                  <output>{sceneTf.y.toFixed(2)}</output>
                </label>
                <label className="slider">
                  <span>左右 X</span>
                  <input
                    type="range"
                    min={-5}
                    max={5}
                    step={0.05}
                    value={sceneTf.x}
                    onChange={(e) =>
                      updateSceneTf({ x: Number(e.target.value) })
                    }
                  />
                  <output>{sceneTf.x.toFixed(2)}</output>
                </label>
                <label className="slider">
                  <span>前后 Z</span>
                  <input
                    type="range"
                    min={-5}
                    max={5}
                    step={0.05}
                    value={sceneTf.z}
                    onChange={(e) =>
                      updateSceneTf({ z: Number(e.target.value) })
                    }
                  />
                  <output>{sceneTf.z.toFixed(2)}</output>
                </label>
                <label className="slider">
                  <span>旋转 Y</span>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    step={1}
                    value={sceneTf.yawDeg}
                    onChange={(e) =>
                      updateSceneTf({ yawDeg: Number(e.target.value) })
                    }
                  />
                  <output>{Math.round(sceneTf.yawDeg)}°</output>
                </label>
                <button
                  className="ghost"
                  onClick={() => updateSceneTf({ ...DEFAULT_SCENE_TRANSFORM })}
                >
                  重置变换
                </button>
              </>
            ) : (
              <p className="simple-tip">
                可导入 GLB / glTF / FBX / OBJ 作为背景舞台，与人物同框渲染且不拉偏镜头。
              </p>
            )}
          </article>
          <article>
            <h3>
              <Aperture />
              {advancedUi ? "导出尺寸" : "出图清晰度"}
            </h3>
            <div className="segments">
              {[512, 768, 1024, 2048].map((n) => (
                <button
                  key={n}
                  onClick={() => apply({ resolution: n })}
                  className={p.resolution === n ? "chosen" : ""}
                >
                  {n}
                </button>
              ))}
            </div>
            {!advancedUi && (
              <p className="simple-tip">
                数字越大越清晰（512 最快，1024 推荐）。需要材质明细、投影方式或更多微调，点右上角「高级」。
              </p>
            )}
            {q === "lite" && p.resolution === 2048 && (
              <p>2048 px 将逐张渲染，耗时较长。</p>
            )}
          </article>
        </fieldset>
      </aside>
      {!!pending.length && (
        <div className="choose">
          <section role="dialog" aria-label="选择主模型" aria-modal="true">
            <h3>
              选择主模型
              <div className="spacer" />
              {icon("取消", <X />, () => setPending([]))}
            </h3>
            {pending
              .filter(isModel)
              .sort((a, b) => b.size - a.size)
              .map((f, i) => (
                <button
                  key={i}
                  onClick={() =>
                    open(pending.filter((o) => !isModel(o) || o === f))
                  }
                >
                  <Box />
                  <span>{f.webkitRelativePath || f.name}</span>
                  <small>{(f.size / 1048576).toFixed(2)} MB</small>
                </button>
              ))}
          </section>
        </div>
      )}
      {drag && (
        <div className="drag">
          <Upload />
          松开以导入
        </div>
      )}
    </main>
  );
}


function TracePlot({trace}: {trace: MotionTrace}) {
  const {samples, stop, duration} = trace;
  const peaks = [0, 1, 2].map(i => Math.max(...samples.map(row => row[i])));
  const peakFrames = peaks.map((peak, i) => samples.findIndex(row => row[i] === peak));
  const lagMs = Math.round((peakFrames[2] - peakFrames[1]) * 1000 / 60);
  const scale = 64 / Math.max(0.1, ...peaks);
  const x = (index:number) => 280 * index / (samples.length - 1);
  const colors = ["#566478", "#a35105", "#007870"];
  return <div className="trace-plot">
    <strong>上次测试 · {trace.label}</strong>
    <svg viewBox="0 0 280 74" role="img" aria-label="根部、中段、末端随时间变化的水平位移">
      <path d={`M${x(stop)} 0 V72`} stroke="#8594a3" strokeDasharray="3 3" />
      {colors.map((color, i) => <polyline key={color} fill="none" stroke={color}
        strokeWidth="1.6" points={samples.map((row,j) => x(j)+","+(70-row[i]*scale)).join(" ")} />)}
    </svg>
    <div className="phys-hints">{["根部", "中段", "末端"].map((name, i) =>
      <span key={name} style={{color:colors[i]}}>{name} {peaks[i].toFixed(2)}%</span>)}</div>
    {peaks[1] >= 0.1 && peaks[2] >= 0.1 &&
      <p>末端与中段峰值时间差 {lagMs > 0 ? "+" : ""}{lagMs} ms</p>}
    <p>横轴 0–{duration.toFixed(1)} 秒，虚线为停转。数值为相对起始姿态的水平位移峰值，占模型高度的比例。短链采样点可能重合。</p>
  </div>;
}
