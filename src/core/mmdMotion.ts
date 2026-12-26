import * as T from "three";
import type {
  GroupMorph,
  MaterialMorph,
  Pmd,
  Pmx,
  PmxBoneInfo,
  VertexMorph,
} from "@noname0310/mmd-parser";
import {
  CATEGORY_ORDER,
  chainDisplayLabel,
  defaultPhysicsConfig,
  resolveFeel,
  sanitizePhysicsConfig,
  type PhysicsCategory,
  type PhysicsConfig,
  type PhysicsPartInfo,
  type PickedPhysicsPart,
} from "./physicsConfig";

type VertDelta = { index: number; dx: number; dy: number; dz: number };
type MatDelta = { index: number; mul: boolean; alpha: number };
type CompiledMorph = {
  name: string;
  panel: number;
  isEye: boolean;
  verts: VertDelta[];
  mats: MatDelta[];
};

type BoneRest = {
  bone: T.Bone;
  pos: T.Vector3;
  quat: T.Quaternion;
  parentRestWorldQuat: T.Quaternion;
  grant?: {
    parentIndex: number;
    ratio: number;
    affectRotation: boolean;
    affectPosition: boolean;
    isLocal: boolean;
  };
};

type RigRefs = {
  upperBody?: number;
  upperBody2?: number;
  upperBody3?: number;
  neck?: number;
  head?: number;
  eyes?: number;
  leftEye?: number;
  rightEye?: number;
  leftShoulder?: number;
  rightShoulder?: number;
  leftArm?: number;
  rightArm?: number;
  leftElbow?: number;
  rightElbow?: number;
  leftWrist?: number;
  rightWrist?: number;
  leftEyeDrivenByGrant: boolean;
  rightEyeDrivenByGrant: boolean;
};

type HangingRoot = {
  index: number;
  parentIndex: number;
  weight: number;
  restParentWorldQuat: T.Quaternion;
  outAxis: T.Vector3;
  tangAxis: T.Vector3;
  angOut: number;
  angTang: number;
  velOut: number;
  velTang: number;
};

type VerletCategory = "hanging" | "tail" | "bangs" | "hair" | "cloth";

type VerletParticle = {
  boneIndex: number; // -1 for virtual tail tip
  parentParticle: number; // -1 for root
  childParticles: number[];
  chainId: number;
  chainKey: string;
  category: VerletCategory;
  depth: number;
  u: number; // normalized [0, 1] from root to tip
  isRoot: boolean;
  isVirtualTip: boolean;
  isLowerSkirt: boolean;
  restLen: number;
  restLocalDir: T.Vector3; // rest bone direction in own unbent local space
  restWorldPos: T.Vector3;
  prevRestWorldPos: T.Vector3;
  targetRestWorldPos: T.Vector3;
  preSolvePos: T.Vector3;
  curr: T.Vector3;
  prev: T.Vector3;
  baseLocalQuat: T.Quaternion;
  restDirW: T.Vector3; // snapshot world direction from parent -> self
  drapeDirW?: T.Vector3;
  inwardLockDir: T.Vector3; // bangs only: head-out XZ direction in rest root space
  baseGravityScale: number;
  baseFreq: number;
  baseRd: number;
  baseMaxConeRad: number;
  baseBreezeA: number;
  baseBreezeB: number;
  gravityScale: number; // scaled down for flatter puff skirts to avoid collapse
  freq: number; // natural frequency omega_n (rad/s)
  damp: number; // damping rate (1/s)
  maxConeRad: number;
  breezeA: number;
  breezeB: number;
  breezeFreq: number;
  breezePhase: number;
  restHeadDist: number;
  restTorsoDist: number;
  restLegDist: number[];
  restArmDist: number[];
  outDirW: T.Vector3; // rest horizontal outward direction (in root local space)
};

type LateralEdge = {
  a: number;
  b: number;
  restLen: number;
  baseStiffness: number;
  stiffness: number;
  isNative: boolean;
};

type SphereCollider = {
  boneIndex: number;
  localOffset: T.Vector3;
  radius: number;
  worldCenter: T.Vector3;
};

type CapsuleCollider = {
  boneA: number;
  boneB: number;
  radius: number;
  worldA: T.Vector3;
  worldB: T.Vector3;
};

type ChestNode = {
  index: number;
  axisA: T.Vector3;
  axisB: T.Vector3;
  angA: number;
  angB: number;
  velA: number;
  velB: number;
};

type ChestGroup = {
  label: string;
  chainKey: string;
  driverBone: number;
  nodes: ChestNode[];
  baseStiffness: number;
  baseRd: number;
  baseLinGain: number;
  stiffness: number;
  damping: number;
  linGain: number;
  minA: number;
  maxA: number;
  minB: number;
  maxB: number;
  swingScale: number;
  weightSag: number;
  weightGain: number;
  prevPos: T.Vector3;
  prevVel: T.Vector3;
  hasPrev: boolean;
};

export type SpringSummary = {
  chest: string[];
  bangs: string[];
  hair: string[];
  cloth: string[];
  tail: string[];
  hanging: string[];
  skipped: string[];
  maxAngleDeg: number;
  maxVel: number;
  verletParticles: number;
  lateralNative: number;
  lateralGeo: number;
  maxStretchErr: number;
  maxLegPen: number;
  drapeHair: number;
  drapeTrim: number;
  maxDrapePen: number;
  colliders: {
    headR: number;
    torsoR: number;
    thighLR: number;
    thighRR: number;
    calfLR: number;
    calfRR: number;
  };
};

export type MotionOptions = {
  idle: boolean;
  standPose: boolean;
  lookAt: boolean;
  blink: boolean;
  strength: number;
};

export type MorphController = {
  expressions: string[];
  panels: number[];
  hasBlink: boolean;
  setCombo: (weights: { index: number; weight: number }[], scale: number) => void;
  setManual: (index: number, amount: number) => void;
  setAutoBlink: (amount: number) => void;
  apply: () => void;
  reset: () => void;
  dispose: () => void;
};

export type MmdMotionController = {
  readonly bones: number;
  readonly expressions: string[];
  readonly panels: number[];
  readonly rigSummary: {
    spine: boolean;
    head: boolean;
    eyes: boolean;
    shoulders: boolean;
    arms: boolean;
    grants: number;
    blink: boolean;
  };
  readonly isActive: boolean;
  setCombo: (weights: { index: number; weight: number }[], scale: number) => void;
  set: (index: number, amount: number) => void;
  update: (dt: number, opts: MotionOptions, camera: T.Camera, root: T.Object3D) => boolean;
  setPointer: (nx: number, ny: number, active: boolean) => void;
  addImpulse: (dx: number, dy: number) => void;
  setSpinOmega: (omega: number) => void;
  setSpinActive: (active: boolean) => void;
  setTime: (seconds: number) => void;
  resetSecondary: () => void;
  resetPose: () => void;
  getHeadBasis: (
    outCenter: T.Vector3,
    outForward: T.Vector3,
  ) => { span: number } | null;
  getSpringSummary: () => SpringSummary;
  getPhysicsParts: () => PhysicsPartInfo;
  pickPhysicsBone: (boneIndex: number) => PickedPhysicsPart | null;
  getChainBoneIndices: (chainKey: string) => number[];
  getCategoryBoneIndices: (category: PhysicsCategory) => number[];
  setPhysicsConfig: (cfg: PhysicsConfig) => void;
  getPhysicsConfig: () => PhysicsConfig;
  dispose: () => void;
};

const EYE_MORPH_RE =
  /まばたき|ウィンク|ｳｨﾝｸ|笑い|なごみ|じと目|ジト目|瞳小|びっくり|驚かす|悲しむ|怒り目|ｷﾘｯ|喜び|慈愛|blink|wink|eye ?close/i;

function normName(name: string) {
  return name.normalize("NFKC").replace(/[\s_.-]+/g, "").toLowerCase();
}

function pickMorphIndex(entries: CompiledMorph[], patterns: RegExp[]) {
  for (const re of patterns) {
    const i = entries.findIndex((e) => re.test(normName(e.name)));
    if (i >= 0) return i;
  }
  return -1;
}

export function createMorphController(
  d: Pmd | Pmx,
  geo: T.BufferGeometry,
  mats: T.MeshStandardMaterial[],
): MorphController {
  const attr = geo.getAttribute("position") as T.BufferAttribute;
  const initial = (attr.array as Float32Array).slice();
  const initialOpacity = mats.map((m) => m.opacity);
  const pmd = d.metadata.format === "pmd";

  const rawEntries = d.morphs
    .map((m, i) => ({ m, i }))
    .filter(({ m, i }) => (pmd ? i !== 0 : [0, 1, 8].includes(m.type)));

  function compile(morphIdx: number): { verts: VertDelta[]; mats: MatDelta[] } {
    const vMap = new Map<number, [number, number, number]>();
    const mList: MatDelta[] = [];
    const visited = new Set<number>();
    const walk = (idx: number, w: number) => {
      if (visited.has(idx) || !d.morphs[idx] || Math.abs(w) < 1e-6) return;
      visited.add(idx);
      const m = d.morphs[idx];
      if (!pmd && m.type === 0) {
        for (const item of m.elements as GroupMorph[])
          walk(item.index, item.ratio * w);
      } else if (!pmd && m.type === 8) {
        for (const item of m.elements as MaterialMorph[]) {
          const mul = item.type === 0;
          const alpha = item.diffuse[3];
          if (item.index === -1) {
            mats.forEach((_, mi) =>
              mList.push({ index: mi, mul, alpha: mul ? 1 + w * (alpha - 1) : alpha * w }),
            );
          } else if (item.index >= 0 && item.index < mats.length) {
            mList.push({
              index: item.index,
              mul,
              alpha: mul ? 1 + w * (alpha - 1) : alpha * w,
            });
          }
        }
      } else if (pmd || m.type === 1) {
        for (const v of m.elements as VertexMorph[]) {
          const j = pmd ? d.morphs[0].elements[v.index]?.index : v.index;
          if (j == null || j < 0 || j >= attr.count) continue;
          const dx = v.position[0] * w;
          const dy = v.position[1] * w;
          const dz = v.position[2] * w;
          const prev = vMap.get(j);
          if (prev) {
            prev[0] += dx;
            prev[1] += dy;
            prev[2] += dz;
          } else vMap.set(j, [dx, dy, dz]);
        }
      }
      visited.delete(idx);
    };
    walk(morphIdx, 1);
    const verts: VertDelta[] = [];
    for (const [index, [dx, dy, dz]] of vMap) {
      if (dx || dy || dz) verts.push({ index, dx, dy, dz });
    }
    return { verts, mats: mList };
  }

  const entries: CompiledMorph[] = rawEntries.map(({ m, i }) => {
    const compiled = compile(i);
    const panel = !pmd && "panel" in m ? m.panel : m.type;
    return {
      name: m.name,
      panel,
      isEye: panel === 2 || EYE_MORPH_RE.test(m.name),
      ...compiled,
    };
  });

  // 优先标准眨眼表情。无合并眨眼时回退到左右单眼眨眼组合。
  const blinkMain = pickMorphIndex(entries, [/^まばたき$/, /^blink$/]);
  const winkLeft = pickMorphIndex(entries, [
    /^ウィンク$/,
    /^ウィンク2$/,
    /^wink(?:left|l)?$/,
  ]);
  const winkRight = pickMorphIndex(entries, [
    /^ウィンク右$/,
    /^ウィンク2右$/,
    /^wink(?:right|r)$/,
  ]);
  const blinkIndices: number[] =
    blinkMain >= 0
      ? [blinkMain]
      : winkLeft >= 0 && winkRight >= 0
        ? [winkLeft, winkRight]
        : [];

  let manualCombo: { index: number; weight: number }[] = [];
  let comboScale = 1;
  let manualIndex = -1;
  let manualAmount = 0;
  let blinkAmount = 0;
  let lastSig = "";
  let dirtyVerts = false;
  let dirtyMats = false;

  const activeWeights = new Map<number, number>();
  const posArr = attr.array as Float32Array;

  function apply() {
    activeWeights.clear();
    let comboClosesEyes = false;
    for (const item of manualCombo) {
      const w = T.MathUtils.clamp(item.weight * comboScale, 0, 1);
      if (!entries[item.index] || w <= 1e-4) continue;
      activeWeights.set(
        item.index,
        Math.max(activeWeights.get(item.index) ?? 0, w),
      );
      if (entries[item.index].isEye && w > 0.05) comboClosesEyes = true;
    }
    if (manualIndex >= 0 && entries[manualIndex] && Math.abs(manualAmount) > 1e-4)
      activeWeights.set(manualIndex, manualAmount);
    const manualClosesEyes =
      comboClosesEyes ||
      (manualIndex >= 0 &&
        entries[manualIndex]?.isEye &&
        Math.abs(manualAmount) > 0.05);
    if (!manualClosesEyes && blinkIndices.length && blinkAmount > 1e-4) {
      for (const bi of blinkIndices)
        activeWeights.set(bi, Math.max(activeWeights.get(bi) ?? 0, blinkAmount));
    }

    let sig = "";
    for (const [k, v] of activeWeights) sig += `${k}:${v.toFixed(4)}|`;
    if (sig === lastSig) return;
    lastSig = sig;

    if (!activeWeights.size) {
      if (dirtyVerts) {
        posArr.set(initial);
        attr.needsUpdate = true;
        dirtyVerts = false;
      }
      if (dirtyMats) {
        mats.forEach((mat, i) => {
          mat.opacity = initialOpacity[i];
          mat.visible = mat.opacity > 0.001;
        });
        dirtyMats = false;
      }
      return;
    }

    let hasVerts = false;
    let hasMats = false;
    for (const [idx] of activeWeights) {
      if (entries[idx].verts.length) hasVerts = true;
      if (entries[idx].mats.length) hasMats = true;
    }

    if (hasVerts || dirtyVerts) {
      posArr.set(initial);
      for (const [idx, w] of activeWeights) {
        const verts = entries[idx].verts;
        for (let k = 0; k < verts.length; k++) {
          const v = verts[k];
          const p = v.index * 3;
          posArr[p] += v.dx * w;
          posArr[p + 1] += v.dy * w;
          posArr[p + 2] += v.dz * w;
        }
      }
      attr.needsUpdate = true;
      dirtyVerts = hasVerts;
    }

    if (hasMats || dirtyMats) {
      mats.forEach((mat, i) => {
        mat.opacity = initialOpacity[i];
      });
      for (const [idx, w] of activeWeights) {
        for (const md of entries[idx].mats) {
          const mat = mats[md.index];
          mat.opacity = T.MathUtils.clamp(
            md.mul
              ? mat.opacity * (1 + w * (md.alpha - 1))
              : mat.opacity + md.alpha * w,
            0,
            1,
          );
        }
      }
      mats.forEach((mat) => {
        mat.visible = mat.opacity > 0.001;
      });
      dirtyMats = hasMats;
    }
  }

  return {
    expressions: entries.map((e) => e.name),
    panels: entries.map((e) => e.panel),
    hasBlink: blinkIndices.length > 0,
    setCombo(weights, scale) {
      manualCombo = weights;
      comboScale = T.MathUtils.clamp(scale, 0, 1.5);
    },
    setManual(index, amount) {
      manualIndex = index;
      manualAmount = amount;
    },
    setAutoBlink(amount) {
      blinkAmount = T.MathUtils.clamp(amount, 0, 1);
    },
    apply,
    reset() {
      manualCombo = [];
      comboScale = 1;
      manualIndex = -1;
      manualAmount = 0;
      blinkAmount = 0;
      apply();
    },
    dispose() {
      activeWeights.clear();
    },
  };
}

function findBone(bones: T.Bone[], patterns: RegExp[]) {
  for (const re of patterns) {
    const idx = bones.findIndex((b) => re.test(normName(b.name)));
    if (idx >= 0) return idx;
  }
  return undefined;
}

function buildGrantOrder(rests: BoneRest[]) {
  const n = rests.length;
  const state = new Uint8Array(n); // 0=unvisited, 1=visiting, 2=done
  const order: number[] = [];
  const visit = (i: number) => {
    if (state[i] === 2 || state[i] === 1) return;
    const g = rests[i].grant;
    if (!g) return;
    state[i] = 1;
    if (g.parentIndex >= 0 && g.parentIndex < n && rests[g.parentIndex].grant)
      visit(g.parentIndex);
    state[i] = 2;
    order.push(i);
  };
  for (let i = 0; i < n; i++) if (rests[i].grant) visit(i);
  return order;
}

function scaleQuat(q: T.Quaternion, ratio: number, out: T.Quaternion) {
  let x = q.x;
  let y = q.y;
  let z = q.z;
  let w = q.w;
  if (w < 0) {
    x = -x;
    y = -y;
    z = -z;
    w = -w;
  }
  const sinHalf = Math.hypot(x, y, z);
  if (sinHalf < 1e-7 || Math.abs(ratio) < 1e-7) return out.identity();
  const angle = 2 * Math.atan2(sinHalf, Math.min(1, w)) * ratio;
  const half = angle * 0.5;
  const s = Math.sin(half) / sinHalf;
  return out.set(x * s, y * s, z * s, Math.cos(half));
}

function blinkEnvelope(localTime: number) {
  // 闭眼快（65ms）、短停顿（30ms）、睁眼略缓（125ms），避免机械正弦波。
  if (localTime < 0) return 0;
  if (localTime < 0.065) {
    const u = localTime / 0.065;
    return u * u;
  }
  if (localTime < 0.095) return 1;
  if (localTime < 0.22) {
    const u = (localTime - 0.095) / 0.125;
    return 1 - u * (2 - u);
  }
  return 0;
}

function hash01(seed: number) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function breathWave(t: number, lagSec = 0) {
  // 非对称 4s 呼吸周期：吸气快（36%）、呼气缓（48%）、呼末短停（16%），C1 连续且 t=0 从 0 起吸。
  const period = 4.0;
  let u = ((t - lagSec) % period) / period;
  if (u < 0) u += 1;
  if (u < 0.36) {
    const k = u / 0.36;
    return 0.5 - 0.5 * Math.cos(Math.PI * k);
  }
  if (u < 0.84) {
    const k = (u - 0.36) / 0.48;
    return 0.5 + 0.5 * Math.cos(Math.PI * k);
  }
  return 0;
}

const CHEST_RE = /(?:胸|乳|bust|breast|boob|oppai|chichi|mune)/i;
const CHEST_EXCLUDE_RE =
  /(?:飾|饰|orn|acc|pin|brooch|ribbon|bow|flower|花|宝石|jewel|gem|tie|ネクタイ|蝶)/i;
const HEAD_EXCLUDE_RE =
  /(?:耳环|耳環|耳羽|eardrop|earring|发饰|髮飾|饰枝|飾枝|hat|帽|crown|冠|orn|acc)/i;
const BANGS_KW_RE =
  /(?:前髪|前髮|前发|刘海|劉海|bangs?|fringe|ahoge|アホ毛|呆毛|hairfront|hairf\d|cf_?\d)/i;
const TAIL_RE = /(?:tail|尾|しっぽ|尻尾|fox|kitsune)/i;
const SLEEVE_RE = /(?:袖|sleeve)/i;
const HAIR_RE =
  /(?:髪|髮|发|hair|braid|辫|辮|pony|twin|side|tail|尾|耳|リボン|ribbon|piao|pd|飘带|飄帶|mimi|もみあげ|ツインテ|ポニテ|ヘア|サイド|ふさ|房|tassel|流苏|流蘇|绳|繩|cord|丝带|絲帶|缎带|緞帶|头纱|頭紗|纱|紗|veil|stole|scarf|スカーフ|headband|tie|ネクタイ|hem)/i;
const CLOTH_RE =
  /(?:スカート|裙|skirt|cloth|dress|coat|cape|披风|披風|マント|ケープ|袖|sleeve|hem|frill|lace|apron|flap|backorn|wing|feather|後紗|后纱|q_?\d)/i;
const LOWER_CLOTH_RE = /(?:紗|纱|veil|skirt|スカート|裙|cloth|hem|q_?\d|backorn|后|後)/i;
const HAIR_NOT_BANGS_RE = /(?:back|後|后|long|长|長|braid|辫|辮|耳|mimi)/i;
const SOFT_TRIM_RE =
  /(?:リボン|ribbon|tassel|cord|scarf|stole|veil|headband|hem|piao|飘带|飄帶|丝带|絲帶|绸带|綢帶|缎带|緞帶|发带|髮帶|头纱|頭紗|流苏|流蘇|绳|繩)/i;
const SHORT_OR_RIGID_RE =
  /(?:耳|(?:^|[^a-z])ear(?:s|ring)?(?:[^a-z]|$)|foxear|catear|mimi|horn|角|weapon|sword|武器|翅|wing|(?:^|[^a-z])hat(?:[^a-z]|$)|帽|crown|冠|metal|gem|jewel|金属|金屬|宝石|寶石)/i;
const HAIR_SURFACE_RE = /(?:hair|髪|髮|发|辫|辮)/i;
const HEAD_TRIM_SURFACE_RE = /(?:头饰|頭飾|头飾|頭饰|head.?accessory|hair.?accessory|hair.?ornament)/i;
const ANKLE_RE = /(?:足首|つま先|ankle|foot|toe)/i;
const HEAD_BONE_RE = /^(?:頭|头|head)$/;
const LOWER_BONE_RE = /^(?:下半身|lowerbody|pelvis|hips)$/;
const DUMMY_WEIGHT_RE = /(?:錘|锤|_pivot$|pivot$)/i;
const MAT_NON_BODY_RE =
  /(?:髪|髮|发|hair|裙|skirt|纱|紗|veil|披|cape|袖|sleeve|羽|wing|tail|尾|帽|hat|饰|飾|orn|acc|ear|耳|bow|リボン|ribbon|shoe|鞋|靴|belt|带|帶|metal|金|gem|宝石|flower|花|lace|frill|dress|coat|cloth|衣|服|piao)/i;
const MAT_BODY_SKIN_RE =
  /(?:顔|顏|脸|face|skin|肌|肤|膚|body|体|體|体肌|素体|首|neck|腿|leg|thigh|foot|足|袜|sock|tights|丝)/i;

function percentile(arr: number[], p: number) {
  if (!arr.length) return NaN;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * p)))];
}

function pointToSegDistSq(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  outClosest?: T.Vector3,
) {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const lenSq = abx * abx + aby * aby + abz * abz;
  let t = 0;
  if (lenSq > 1e-8) {
    t = ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  const cz = az + abz * t;
  if (outClosest) outClosest.set(cx, cy, cz);
  const dx = px - cx;
  const dy = py - cy;
  const dz = pz - cz;
  return dx * dx + dy * dy + dz * dz;
}

function azimuthDiffDeg(a: number, b: number) {
  let diff = Math.abs(a - b) * (180 / Math.PI);
  if (diff > 180) diff = 360 - diff;
  return diff;
}

function evalBlink(t: number) {
  // 确定性伪随机间隔（2.7s ~ 4.8s），偶发双连眨眼，便于测试与录制复现；
  // 超过一小时按周期回绕，避免长时间开启后停止眨眼。
  const bt = t >= 3600 ? t % 3600 : t;
  let cursor = 0.9;
  for (let i = 0; i < 10000; i++) {
    const single = blinkEnvelope(bt - cursor);
    if (single > 0) return single;
    const isDouble = hash01(i + 17.3) < 0.18;
    if (isDouble) {
      const second = blinkEnvelope(bt - (cursor + 0.3));
      if (second > 0) return second;
    }
    if (cursor > bt + 0.5) break;
    cursor += (isDouble ? 0.36 : 0) + 2.7 + hash01(i + 3.1) * 2.1;
  }
  return 0;
}

export function createMmdMotion(
  d: Pmd | Pmx,
  bones: T.Bone[],
  morphs: MorphController,
): MmdMotionController {
  const pmd = d.metadata.format === "pmd";
  const rests: BoneRest[] = bones.map((bone, i) => {
    const parentRestWorldQuat = new T.Quaternion();
    bone.parent?.getWorldQuaternion(parentRestWorldQuat);
    const info = !pmd ? (d.bones[i] as PmxBoneInfo) : undefined;
    const g = info?.grant;
    const grant =
      g &&
      (g.affectRotation || g.affectPosition) &&
      g.parentIndex >= 0 &&
      g.parentIndex < bones.length &&
      g.parentIndex !== i &&
      Math.abs(g.ratio) > 1e-6
        ? {
            parentIndex: g.parentIndex,
            ratio: g.ratio,
            affectRotation: g.affectRotation,
            affectPosition: g.affectPosition,
            isLocal: g.isLocal,
          }
        : undefined;
    return {
      bone,
      pos: bone.position.clone(),
      quat: bone.quaternion.clone(),
      parentRestWorldQuat,
      grant,
    };
  });

  const grantOrder = buildGrantOrder(rests);
  const rig: RigRefs = {
    upperBody: findBone(bones, [/^上半身$/, /^upperbody$/, /^spine$/]),
    upperBody2: findBone(bones, [/^上半身2$/, /^upperbody2$/, /^chest$/]),
    upperBody3: findBone(bones, [/^上半身3$/, /^upperbody3$/]),
    neck: findBone(bones, [/^首$/, /^neck$/]),
    head: findBone(bones, [/^頭$/, /^头$/, /^head$/]),
    eyes: findBone(bones, [/^両目$/, /^双目$/, /^双眼$/, /^botheyes$/, /^eyes$/]),
    leftEye: findBone(bones, [/^左目$/, /^左眼$/, /^lefteye$/, /^eyel$/]),
    rightEye: findBone(bones, [/^右目$/, /^右眼$/, /^righteye$/, /^eyer$/]),
    leftShoulder: findBone(bones, [/^左肩$/, /^leftshoulder$/, /^shoulderl$/]),
    rightShoulder: findBone(bones, [/^右肩$/, /^rightshoulder$/, /^shoulderr$/]),
    leftArm: findBone(bones, [/^左腕$/, /^leftarm$/, /^upperarml$/]),
    rightArm: findBone(bones, [/^右腕$/, /^rightarm$/, /^upperarmr$/]),
    leftElbow: findBone(bones, [/^左ひじ$/, /^左肘$/, /^leftelbow$/, /^lowerarml$/]),
    rightElbow: findBone(bones, [/^右ひじ$/, /^右肘$/, /^rightelbow$/, /^lowerarmr$/]),
    leftWrist: findBone(bones, [/^左手首$/, /^leftwrist$/, /^handl$/]),
    rightWrist: findBone(bones, [/^右手首$/, /^rightwrist$/, /^handr$/]),
    leftEyeDrivenByGrant: false,
    rightEyeDrivenByGrant: false,
  };
  // 构建骨骼子树、动态刚体集合，供「裙摆避让下垂角」与「长垂直飘带重力抵消」通用复用。
  const boneChildren: number[][] = Array.from({ length: bones.length }, () => []);
  d.bones.forEach((b, i) => {
    const p = b.parentIndex;
    if (p >= 0 && p < bones.length) boneChildren[p].push(i);
  });
  const markSubtree = (rootIdx: number, out: Set<number>) => {
    const stack = [rootIdx];
    while (stack.length) {
      const u = stack.pop()!;
      if (out.has(u)) continue;
      out.add(u);
      for (const ch of boneChildren[u]) stack.push(ch);
    }
  };
  const dynBones = new Set<number>();
  if (Array.isArray(d.rigidBodies)) {
    for (const rb of d.rigidBodies as { boneIndex?: number; type?: number }[]) {
      if (
        rb &&
        typeof rb.boneIndex === "number" &&
        rb.boneIndex >= 0 &&
        rb.boneIndex < bones.length &&
        (rb.type === 1 || rb.type === 2)
      )
        dynBones.add(rb.boneIndex);
    }
  }
  const vTmpA = new T.Vector3();
  const vTmpB = new T.Vector3();
  let minFootY = 0;
  let hasFoot = false;
  bones.forEach((b) => {
    if (/足首|ankle|foot/i.test(normName(b.name))) {
      const y = b.getWorldPosition(vTmpA).y;
      if (!hasFoot || y < minFootY) {
        minFootY = y;
        hasFoot = true;
      }
    }
  });
  const refArmIdx = rig.leftArm ?? rig.rightArm;
  const refArmY =
    refArmIdx !== undefined ? bones[refArmIdx].getWorldPosition(vTmpA).y : 0;
  const bodyH =
    refArmIdx !== undefined
      ? Math.max(0.5, (refArmY - (hasFoot ? minFootY : 0)) * 1.25)
      : 1;

  // 通用避让：基于真实顶点分布计算裙摆/髋部外缘，动态收窄手臂下垂角，防止蓬裙与手臂穿模。
  // 排除双臂与头颈整棵子树（兜底纯数字/脏命名头发链），再补常见多语言布料配饰关键词。
  const nonBodyRe =
    /(?:髪|髮|发|hair|tail|尾|wing|羽|翼|ribbon|piao|pd|sleeve|袖|cape|披风|后纱|頭紗|飘带|飄帶|weapon|sword|bow|弓|剑|剣|マント|ケープ|リボン|スカーフ|ヘア|サイド|ツインテ|ポニテ|ウイング|テイル)/i;
  const nonBodyBones = new Set<number>();
  if (rig.leftArm !== undefined) markSubtree(rig.leftArm, nonBodyBones);
  if (rig.rightArm !== undefined) markSubtree(rig.rightArm, nonBodyBones);
  if (rig.neck !== undefined) markSubtree(rig.neck, nonBodyBones);
  if (rig.head !== undefined) markSubtree(rig.head, nonBodyBones);
  bones.forEach((b, i) => {
    if (nonBodyRe.test(b.name)) markSubtree(i, nonBodyBones);
  });
  const armDropAngle = (
    armIdx?: number,
    elbowIdx?: number,
    wristIdx?: number,
  ) => {
    if (armIdx === undefined || elbowIdx === undefined) return 0;
    const pa = bones[armIdx].getWorldPosition(new T.Vector3());
    const pe = bones[elbowIdx].getWorldPosition(new T.Vector3());
    const dx = Math.abs(pe.x - pa.x);
    const dy = pe.y - pa.y;
    const curDown = Math.atan2(-dy, dx || 1e-4);
    const targetDeg = 66;
    const curDeg = (curDown * 180) / Math.PI;
    if (curDeg >= targetDeg) return 0;
    const upperLen = pa.distanceTo(pe);
    const lowerLen =
      wristIdx !== undefined
        ? pe.distanceTo(bones[wristIdx].getWorldPosition(vTmpB))
        : upperLen * 1.05;
    const armLen = upperLen + lowerLen;
    const minY = pa.y - armLen * 1.05;
    const maxY = pa.y - bodyH * 0.14;
    const zBand = bodyH * 0.085;
    const pad = bodyH * 0.05;
    const obs: [number, number][] = [];
    for (let vi = 0; vi < d.vertices.length; vi++) {
      const v = d.vertices[vi];
      const py = v.position[1];
      if (py < minY || py > maxY) continue;
      if (Math.abs(v.position[2] - pa.z) > zBand) continue;
      let wNon = 0;
      for (let k = 0; k < 4; k++) {
        const bi = v.skinIndices[k];
        if (bi >= 0 && nonBodyBones.has(bi)) wNon += v.skinWeights[k] ?? 0;
      }
      if (wNon >= 0.35) continue;
      obs.push([Math.abs(v.position[0]), py]);
    }
    let safeDeg = Math.max(curDeg, targetDeg);
    if (obs.length) {
      for (let deg = targetDeg; deg >= Math.floor(curDeg); deg--) {
        const rad = (deg * Math.PI) / 180;
        const sinR = Math.max(1e-4, Math.sin(rad));
        const cosR = Math.cos(rad);
        let ok = true;
        for (let oi = 0; oi < obs.length; oi++) {
          const sDist = (pa.y - obs[oi][1]) / sinR;
          if (sDist < bodyH * 0.08 || sDist > armLen * 1.05) continue;
          if (Math.abs(pa.x) + sDist * cosR - pad < obs[oi][0]) {
            ok = false;
            break;
          }
        }
        if (ok) {
          safeDeg = deg;
          break;
        }
      }
    }
    return T.MathUtils.clamp(((safeDeg - curDeg) * Math.PI) / 180, 0, (42 * Math.PI) / 180);
  };
  const symDrop = Math.min(
    armDropAngle(rig.leftArm, rig.leftElbow, rig.leftWrist),
    armDropAngle(rig.rightArm, rig.rightElbow, rig.rightWrist),
  );
  const leftDrop = symDrop;
  const rightDrop = symDrop;

  // 通用物理重力补偿：无 Bullet 物理时，挂在手臂/肘部下的长垂落动态飘带按父骨实时旋转反向抵消，
  // 保持顶端贴合衣袖、飘带本体自然垂落，避免下垂双臂导致飘带交叉刺穿大腿。
  const armParents = new Set<number>();
  for (const ai of [rig.leftArm, rig.rightArm, rig.leftElbow, rig.rightElbow]) {
    if (ai === undefined) continue;
    armParents.add(ai);
    for (const ch of boneChildren[ai]) {
      if (/腕捩|手捩|twist/i.test(normName(bones[ch].name))) armParents.add(ch);
    }
  }
  const stdArmRe =
    /(?:腕|ひじ|肘|手|親指|人指|中指|薬指|小指|ダミー|先|補助|肩|arm|elbow|wrist|hand|thumb|index|middle|ring|pinky|twist|dummy|tip)/i;
  const hangingRoots: HangingRoot[] = [];
  if (dynBones.size && armParents.size) {
    bones.forEach((b, i) => {
      const par = d.bones[i].parentIndex;
      if (
        !armParents.has(par) ||
        armParents.has(i) ||
        stdArmRe.test(normName(b.name))
      )
        return;
      const sub = new Set<number>();
      markSubtree(i, sub);
      let hasDyn = false;
      for (const u of sub) {
        if (dynBones.has(u)) {
          hasDyn = true;
          break;
        }
      }
      if (!hasDyn) return;
      b.getWorldPosition(vTmpA);
      let maxDist = 0;
      let bestDy = 0;
      for (const u of sub) {
        bones[u].getWorldPosition(vTmpB);
        const dist = vTmpA.distanceTo(vTmpB);
        if (dist > maxDist) {
          maxDist = dist;
          bestDy = vTmpB.y - vTmpA.y;
        }
      }
      const down = maxDist > 1e-4 ? -bestDy / maxDist : 0;
      const downW = T.MathUtils.smoothstep(down, 0.68, 0.92);
      const lenW = T.MathUtils.smoothstep(maxDist / bodyH, 0.1, 0.22);
      const weight = downW * lenW;
      if (weight >= 0.25) {
        hangingRoots.push({
          index: i,
          parentIndex: par,
          weight,
          restParentWorldQuat: bones[par].getWorldQuaternion(new T.Quaternion()),
          outAxis: new T.Vector3(1, 0, 0),
          tangAxis: new T.Vector3(0, 0, 1),
          angOut: 0,
          angTang: 0,
          velOut: 0,
          velTang: 0,
        });
      }
    });
  }
  if (rig.eyes !== undefined) {
    rig.leftEyeDrivenByGrant =
      rig.leftEye !== undefined &&
      rests[rig.leftEye].grant?.parentIndex === rig.eyes &&
      !!rests[rig.leftEye].grant?.affectRotation;
    rig.rightEyeDrivenByGrant =
      rig.rightEye !== undefined &&
      rests[rig.rightEye].grant?.parentIndex === rig.eyes &&
      !!rests[rig.rightEye].grant?.affectRotation;
  }

  const touched = new Set<number>();
  for (const idx of [
    rig.upperBody,
    rig.upperBody2,
    rig.upperBody3,
    rig.neck,
    rig.head,
    rig.eyes,
    rig.leftEye,
    rig.rightEye,
    rig.leftShoulder,
    rig.rightShoulder,
    rig.leftArm,
    rig.rightArm,
    rig.leftElbow,
    rig.rightElbow,
  ])
    if (idx !== undefined) touched.add(idx);
  for (const gi of grantOrder) touched.add(gi);
  for (const hr of hangingRoots) touched.add(hr.index);

  // ==================== 世界空间 Verlet PBD 次级物理 + 解析碰撞体 ====================
  const hasAncestor = (idx: number, re: RegExp, maxSteps = 40) => {
    let cur = d.bones[idx]?.parentIndex ?? -1;
    for (let k = 0; k < maxSteps && cur >= 0 && cur < bones.length; k++) {
      if (re.test(normName(bones[cur].name))) return true;
      cur = d.bones[cur].parentIndex;
    }
    return false;
  };
  const isAncestor = (anc: number, node: number) => {
    let cur = d.bones[node]?.parentIndex ?? -1;
    for (let k = 0; k < 200 && cur >= 0 && cur < bones.length; k++) {
      if (cur === anc) return true;
      cur = d.bones[cur].parentIndex;
    }
    return false;
  };
  const rbRotDamp = new Map<number, number>();
  const rbToBone: number[] = [];
  if (Array.isArray(d.rigidBodies)) {
    for (const rb of d.rigidBodies as {
      boneIndex?: number;
      type?: number;
      rotationDamping?: number;
    }[]) {
      rbToBone.push(rb && typeof rb.boneIndex === "number" ? rb.boneIndex : -1);
      if (
        rb &&
        typeof rb.boneIndex === "number" &&
        (rb.type === 1 || rb.type === 2) &&
        typeof rb.rotationDamping === "number" &&
        Number.isFinite(rb.rotationDamping)
      ) {
        rbRotDamp.set(rb.boneIndex, T.MathUtils.clamp(rb.rotationDamping, 0, 1));
      }
    }
  }

  // 统计每根骨是否携带真实网格顶点权重，用于安全过滤零权重 *錘 / *_Pivot 配重哑骨。
  const boneHasVertWeight = new Uint8Array(bones.length);
  const trimSkinWeight = new Float32Array(bones.length);
  const hairSkinWeight = new Float32Array(bones.length);
  const totalSkinWeight = new Float32Array(bones.length);
  const vertMatIdx = new Int32Array(d.vertices.length).fill(-1);
  let faceCursor = 0;
  d.materials.forEach((mat, mi) => {
    const fc = mat.faceCount ?? 0;
    for (let fi = faceCursor; fi < faceCursor + fc && fi < d.faces.length; fi++) {
      const ids = d.faces[fi].indices;
      for (let k = 0; k < 3; k++) {
        const vi = ids[k];
        if (vi >= 0 && vi < vertMatIdx.length && vertMatIdx[vi] === -1)
          vertMatIdx[vi] = mi;
      }
    }
    faceCursor += fc;
  });
  const materialNames = d.materials.map((m) => "name" in m ? m.name : "");
  for (let vi = 0; vi < d.vertices.length; vi++) {
    const v = d.vertices[vi];
    const mat = materialNames[vertMatIdx[vi]] ?? "";
    const isTrim = SOFT_TRIM_RE.test(mat) || HEAD_TRIM_SURFACE_RE.test(mat);
    const isHair = !isTrim && HAIR_SURFACE_RE.test(mat);
    for (let k = 0; k < 4; k++) {
      const bi = v.skinIndices[k];
      const weight = v.skinWeights[k] ?? 0;
      if (bi >= 0 && bi < bones.length && weight > 0.01) {
        boneHasVertWeight[bi] = 1;
        totalSkinWeight[bi] += weight;
        if (isTrim) trimSkinWeight[bi] += weight;
        if (isHair) hairSkinWeight[bi] += weight;
      }
    }
  }
  const isDummyBone = (idx: number) =>
    DUMMY_WEIGHT_RE.test(bones[idx].name) && boneHasVertWeight[idx] === 0;

  const restWorld = bones.map((b) => b.getWorldPosition(new T.Vector3()));
  const restWorldQuat = bones.map((b) =>
    b.getWorldQuaternion(new T.Quaternion()),
  );
  const lowerBodyIdx = findBone(bones, [
    /^下半身$/,
    /^lowerbody$/,
    /^pelvis$/,
    /^hips$/,
  ]);
  const centerPos = new T.Vector3();
  if (lowerBodyIdx !== undefined) centerPos.copy(restWorld[lowerBodyIdx]);
  else if (rig.upperBody !== undefined) centerPos.copy(restWorld[rig.upperBody]);
  const headRestPos = new T.Vector3();
  if (rig.head !== undefined) headRestPos.copy(restWorld[rig.head]);

  // 腿部胶囊骨（优先 PMX 变形骨 足D / ひざD / 足首D，无则回退 足 / ひざ / 足首）。
  const collectMatchingBones = (re: RegExp) => {
    const out: number[] = [];
    bones.forEach((b, i) => {
      if (re.test(normName(b.name))) out.push(i);
    });
    return out;
  };
  const lLegBone = findBone(bones, [/^左足d$/, /^左足$/, /^leftleg$/, /^thighl$/, /^uplegl$/]);
  const rLegBone = findBone(bones, [/^右足d$/, /^右足$/, /^rightleg$/, /^thighr$/, /^uplegr$/]);
  const lKneeBone = findBone(bones, [/^左ひざd$/, /^左膝d$/, /^左ひざ$/, /^左膝$/, /^leftknee$/, /^calfl$/, /^shinl$/]);
  const rKneeBone = findBone(bones, [/^右ひざd$/, /^右膝d$/, /^右ひざ$/, /^右膝$/, /^rightknee$/, /^calfr$/, /^shinr$/]);
  const lAnkleBone = findBone(bones, [/^左足首d$/, /^左足首$/, /^leftankle$/, /^footl$/]);
  const rAnkleBone = findBone(bones, [/^右足首d$/, /^右足首$/, /^rightankle$/, /^footr$/]);
  const lThighWeights = collectMatchingBones(/^(?:左足d?|leftleg|thighl|uplegl)$/);
  const rThighWeights = collectMatchingBones(/^(?:右足d?|rightleg|thighr|uplegr)$/);
  const lCalfWeights = collectMatchingBones(/^(?:左ひざd?|左膝d?|leftknee|calfl|shinl)$/);
  const rCalfWeights = collectMatchingBones(/^(?:右ひざd?|右膝d?|rightknee|calfr|shinr)$/);

  // 材质筛选：排除裙摆/发饰/鞋帽，保留皮肤/素体/袜腿，防胶囊拟合出现“水桶效应”。
  const isNonBodyMat = d.materials.map((mat) => {
    const mn = "name" in mat ? mat.name : "";
    if (
      MAT_BODY_SKIN_RE.test(mn) &&
      !/(?:裙|skirt|纱|紗|鞋|shoe|靴|bow|リボン|饰|飾|帽|hat|发|髪|髮|hair|袖|sleeve)/i.test(mn)
    )
      return false;
    return MAT_NON_BODY_RE.test(mn);
  });
  const fitLegCapsuleRadius = (
    weightBones: number[],
    boneA: number | undefined,
    boneB: number | undefined,
    minRatio: number,
    maxRatio: number,
    fallbackRatio: number,
  ) => {
    if (boneA === undefined || boneB === undefined) return bodyH * fallbackRatio;
    const wSet = new Set(weightBones);
    const pa = restWorld[boneA];
    const pb = restWorld[boneB];
    const dsFlt: number[] = [];
    const dsRaw: number[] = [];
    for (let vi = 0; vi < d.vertices.length; vi++) {
      const v = d.vertices[vi];
      let wLeg = 0;
      let wDyn = 0;
      for (let k = 0; k < 4; k++) {
        const bi = v.skinIndices[k];
        const sw = v.skinWeights[k] ?? 0;
        if (bi >= 0 && wSet.has(bi)) wLeg += sw;
        if (bi >= 0 && dynBones.has(bi)) wDyn += sw;
      }
      if (wLeg < 0.5 || wDyn >= 0.2) continue;
      const dSq = pointToSegDistSq(
        v.position[0],
        v.position[1],
        v.position[2],
        pa.x,
        pa.y,
        pa.z,
        pb.x,
        pb.y,
        pb.z,
      );
      const dist = Math.sqrt(dSq);
      dsRaw.push(dist);
      const mi = vertMatIdx[vi];
      if (mi >= 0 && !isNonBodyMat[mi]) dsFlt.push(dist);
    }
    const use = dsFlt.length >= 20 ? dsFlt : dsRaw;
    if (use.length < 8) return bodyH * fallbackRatio;
    // 取 85% 分位数并按身高比例钳制，防止腿环/靴口/蓬裙把胶囊撑粗。
    return T.MathUtils.clamp(percentile(use, 0.85), bodyH * minRatio, bodyH * maxRatio);
  };

  // 计算默认面部前向与眼距，用于刘海锁死、头球定位以及柔光更新。
  const headRestWorldQuat =
    rig.head !== undefined ? restWorldQuat[rig.head].clone() : new T.Quaternion();
  const restForward = new T.Vector3(0, 0, 1);
  const restUp = new T.Vector3(0, 1, 0);
  const qInvHeadRest = headRestWorldQuat.clone().invert();
  const headLocalFwd = restForward.clone().applyQuaternion(qInvHeadRest).normalize();
  const headLocalUp = restUp.clone().applyQuaternion(qInvHeadRest).normalize();

  // 构建解析碰撞体（头球 + 躯干胶囊 + 左右大腿/小腿胶囊）。
  const eyeSpan =
    rig.leftEye !== undefined && rig.rightEye !== undefined
      ? restWorld[rig.leftEye].distanceTo(restWorld[rig.rightEye])
      : bodyH * 0.045;
  const headCollider: SphereCollider | null = (() => {
    if (rig.head === undefined) return null;
    const hp = restWorld[rig.head];
    const ec =
      rig.leftEye !== undefined && rig.rightEye !== undefined
        ? restWorld[rig.leftEye].clone().add(restWorld[rig.rightEye]).multiplyScalar(0.5)
        : hp.clone().add(new T.Vector3(0, eyeSpan * 0.5, 0));
    const wc = new T.Vector3(hp.x, ec.y + eyeSpan * 0.14, ec.z - eyeSpan * 0.65);
    const dsFlt: number[] = [];
    const dsRaw: number[] = [];
    for (let vi = 0; vi < d.vertices.length; vi++) {
      const v = d.vertices[vi];
      let wHead = 0;
      let wDyn = 0;
      for (let k = 0; k < 4; k++) {
        const bi = v.skinIndices[k];
        const sw = v.skinWeights[k] ?? 0;
        if (bi === rig.head) wHead += sw;
        if (bi >= 0 && dynBones.has(bi)) wDyn += sw;
      }
      if (wHead < 0.5 || wDyn >= 0.2) continue;
      const dist = Math.hypot(v.position[0] - wc.x, v.position[1] - wc.y, v.position[2] - wc.z);
      dsRaw.push(dist);
      const mi = vertMatIdx[vi];
      if (mi >= 0 && !isNonBodyMat[mi]) dsFlt.push(dist);
    }
    const use = dsFlt.length >= 20 ? dsFlt : dsRaw;
    const rawR = use.length >= 10 ? percentile(use, 0.8) : bodyH * 0.068;
    const radius = T.MathUtils.clamp(
      rawR,
      Math.max(bodyH * 0.048, eyeSpan * 1.15),
      Math.min(bodyH * 0.095, eyeSpan * 1.78),
    );
    const localOffset = wc
      .clone()
      .sub(hp)
      .applyQuaternion(qInvHeadRest);
    return {
      boneIndex: rig.head,
      localOffset,
      radius,
      worldCenter: wc.clone(),
    };
  })();

  const torsoBoneA = lowerBodyIdx ?? rig.upperBody;
  const torsoBoneB = rig.neck ?? rig.upperBody2 ?? rig.upperBody;
  const torsoBoneSet = [lowerBodyIdx, rig.upperBody, rig.upperBody2, rig.upperBody3].filter(
    (x): x is number => x !== undefined,
  );
  const torsoCollider: CapsuleCollider | null =
    torsoBoneA !== undefined && torsoBoneB !== undefined && torsoBoneA !== torsoBoneB
      ? {
          boneA: torsoBoneA,
          boneB: torsoBoneB,
          radius: fitLegCapsuleRadius(torsoBoneSet, torsoBoneA, torsoBoneB, 0.052, 0.082, 0.066),
          worldA: restWorld[torsoBoneA].clone(),
          worldB: restWorld[torsoBoneB].clone(),
        }
      : null;

  const legColliders: CapsuleCollider[] = [];
  const lThighR = fitLegCapsuleRadius(lThighWeights, lLegBone, lKneeBone, 0.038, 0.058, 0.048);
  const rThighR = fitLegCapsuleRadius(rThighWeights, rLegBone, rKneeBone, 0.038, 0.058, 0.048);
  const lCalfR = fitLegCapsuleRadius(lCalfWeights, lKneeBone, lAnkleBone, 0.024, 0.044, 0.032);
  const rCalfR = fitLegCapsuleRadius(rCalfWeights, rKneeBone, rAnkleBone, 0.024, 0.044, 0.032);
  if (lLegBone !== undefined && lKneeBone !== undefined)
    legColliders.push({ boneA: lLegBone, boneB: lKneeBone, radius: lThighR, worldA: restWorld[lLegBone].clone(), worldB: restWorld[lKneeBone].clone() });
  if (rLegBone !== undefined && rKneeBone !== undefined)
    legColliders.push({ boneA: rLegBone, boneB: rKneeBone, radius: rThighR, worldA: restWorld[rLegBone].clone(), worldB: restWorld[rKneeBone].clone() });
  if (lKneeBone !== undefined && lAnkleBone !== undefined)
    legColliders.push({ boneA: lKneeBone, boneB: lAnkleBone, radius: lCalfR, worldA: restWorld[lKneeBone].clone(), worldB: restWorld[lAnkleBone].clone() });
  if (rKneeBone !== undefined && rAnkleBone !== undefined)
    legColliders.push({ boneA: rKneeBone, boneB: rAnkleBone, radius: rCalfR, worldA: restWorld[rKneeBone].clone(), worldB: restWorld[rAnkleBone].clone() });

  // 手臂/肩部胶囊碰撞体（防止甩发横扫穿肩、穿大臂/小臂）。
  const armColliders: CapsuleCollider[] = [];
  const pushArmCap = (
    boneA: number | undefined,
    boneB: number | undefined,
    minR: number,
    maxR: number,
    fallbackR: number,
  ) => {
    if (boneA === undefined || boneB === undefined || boneA === boneB) return;
    armColliders.push({
      boneA,
      boneB,
      radius: fitLegCapsuleRadius([boneA, boneB], boneA, boneB, minR, maxR, fallbackR),
      worldA: restWorld[boneA].clone(),
      worldB: restWorld[boneB].clone(),
    });
  };
  pushArmCap(rig.leftShoulder, rig.leftArm, 0.02, 0.034, 0.026);
  pushArmCap(rig.rightShoulder, rig.rightArm, 0.02, 0.034, 0.026);
  pushArmCap(rig.leftArm, rig.leftElbow, 0.018, 0.03, 0.024);
  pushArmCap(rig.rightArm, rig.rightElbow, 0.018, 0.03, 0.024);
  pushArmCap(rig.leftElbow, rig.leftWrist, 0.014, 0.024, 0.019);
  pushArmCap(rig.rightElbow, rig.rightWrist, 0.014, 0.024, 0.019);

  const modelUp = new T.Vector3(0, 1, 0);
  const modelLat = new T.Vector3(1, 0, 0);
  const projectLocalAxis = (boneIdx: number, modelAxis: T.Vector3) => {
    const qInv = restWorldQuat[boneIdx].clone().invert();
    const out = modelAxis.clone().applyQuaternion(qInv);
    if (out.lengthSq() < 1e-8) return modelAxis.clone();
    return out.normalize();
  };

  // 构建互不重叠的动态链分组（严格互斥：chest -> hanging -> tail -> bangs -> hair -> cloth）。
  const DEG = Math.PI / 180;
  const chestGroups: ChestGroup[] = [];
  const chestRoots: Record<"chestL" | "chestR", number[]> = {
    chestL: [],
    chestR: [],
  };
  const springSummary: Omit<SpringSummary, "maxDrapePen"> = {
    chest: [],
    bangs: [],
    hair: [],
    cloth: [],
    tail: [],
    hanging: [],
    skipped: [],
    maxAngleDeg: 0,
    maxVel: 0,
    verletParticles: 0,
    lateralNative: 0,
    lateralGeo: 0,
    maxStretchErr: 0,
    maxLegPen: 0,
    drapeHair: 0,
    drapeTrim: 0,
    colliders: {
      headR: headCollider ? +headCollider.radius.toFixed(3) : 0,
      torsoR: torsoCollider ? +torsoCollider.radius.toFixed(3) : 0,
      thighLR: +lThighR.toFixed(3),
      thighRR: +rThighR.toFixed(3),
      calfLR: +lCalfR.toFixed(3),
      calfRR: +rCalfR.toFixed(3),
    },
  };

  const claimedBones = new Set<number>();
  const hangingSet = new Set<number>();
  for (const hr of hangingRoots) hangingSet.add(hr.index);
  const particles: VerletParticle[] = [];
  const boneToParticle = new Int32Array(bones.length).fill(-1);
  const topoOrder: number[] = [];
  let nextChainId = 0;
  type DrapeKind = "hair" | "trim";
  const drapeChains = new Map<number, DrapeKind>();

  // 递归收集真实动态子树（跳过零权重 *錘 / *_Pivot 哑骨，不截断真实后代分支）。
  type RawTreeNode = {
    boneIndex: number;
    depth: number;
    children: RawTreeNode[];
  };
  const collectDynTree = (rootIdx: number): RawTreeNode | null => {
    if (claimedBones.has(rootIdx) || touched.has(rootIdx) && !hangingSet.has(rootIdx))
      return null;
    const seen = new Set<number>();
    const dfsChildren = (parentIdx: number, childDepth: number): RawTreeNode[] => {
      const out: RawTreeNode[] = [];
      for (const ch of boneChildren[parentIdx]) {
        if (seen.has(ch) || claimedBones.has(ch)) continue;
        if (touched.has(ch) && !hangingSet.has(ch)) continue;
        if (!dynBones.has(ch)) continue;
        seen.add(ch);
        if (isDummyBone(ch)) {
          // 跳过零权重 *錘 / *_Pivot 哑骨，但继续穿透扫描其子节点，防截断真实分支。
          const grand = dfsChildren(ch, childDepth);
          for (const g of grand) out.push(g);
          continue;
        }
        out.push({
          boneIndex: ch,
          depth: childDepth,
          children: dfsChildren(ch, childDepth + 1),
        });
      }
      return out;
    };
    seen.add(rootIdx);
    const rootNode: RawTreeNode = {
      boneIndex: rootIdx,
      depth: 0,
      children: dfsChildren(rootIdx, 1),
    };
    const markClaimed = (n: RawTreeNode) => {
      claimedBones.add(n.boneIndex);
      for (const ch of n.children) markClaimed(ch);
    };
    markClaimed(rootNode);
    return rootNode;
  };
  const treeMaxDepth = (node: RawTreeNode): number => {
    let md = node.depth + 1;
    for (const ch of node.children) {
      const dCh = treeMaxDepth(ch);
      if (dCh > md) md = dCh;
    }
    return md;
  };
  const getTreeBones = (node: RawTreeNode, out: number[] = []) => {
    out.push(node.boneIndex);
    for (const ch of node.children) getTreeBones(ch, out);
    return out;
  };

  // 先建立原生横向 joints 查找表（用于辅助孤立 tail 检测，仅计入非哑骨且跨子树的动态邻居）。
  const nativePairs: { b1: number; b2: number; dist: number; daz: number }[] = [];
  const nativeAdj = new Map<number, number[]>();
  if (Array.isArray(d.constraints)) {
    for (const c of d.constraints) {
      const b1 = rbToBone[c.rigidBodyIndex1] ?? -1;
      const b2 = rbToBone[c.rigidBodyIndex2] ?? -1;
      if (b1 < 0 || b2 < 0 || b1 === b2) continue;
      if (!dynBones.has(b1) || !dynBones.has(b2)) continue;
      if (isAncestor(b1, b2) || isAncestor(b2, b1)) continue;
      const p1 = restWorld[b1];
      const p2 = restWorld[b2];
      const dist = p1.distanceTo(p2);
      const az1 = Math.atan2(p1.x - centerPos.x, p1.z - centerPos.z);
      const az2 = Math.atan2(p2.x - centerPos.x, p2.z - centerPos.z);
      const daz = azimuthDiffDeg(az1, az2);
      nativePairs.push({ b1, b2, dist, daz });
      if (dist <= bodyH * 0.2 && daz <= 80 && !isDummyBone(b1) && !isDummyBone(b2)) {
        let l1 = nativeAdj.get(b1);
        if (!l1) { l1 = []; nativeAdj.set(b1, l1); }
        l1.push(b2);
        let l2 = nativeAdj.get(b2);
        if (!l2) { l2 = []; nativeAdj.set(b2, l2); }
        l2.push(b1);
      }
    }
  }

  // 把收集好的 DFS 树注册进世界空间 Verlet 质点数组，并给真实叶子骨补虚拟尾尖质点。
  const lowerSkirtChains = new Set<number>();
  const chainMeta: { key: string; label: string; rawName: string; category: PhysicsCategory }[] = [];
  const chestBoneToGroup = new Map<number, { chainKey: string; label: string; rawName: string }>();
  const usedChainKeys = new Set<string>();
  const allocChainKey = (cat: PhysicsCategory, rawName: string, boneIdx: number) => {
    const base = `${cat}:${rawName}`;
    if (!usedChainKeys.has(base)) {
      usedChainKeys.add(base);
      return base;
    }
    const alt = `${base}#${boneIdx}`;
    usedChainKeys.add(alt);
    return alt;
  };
  const registerVerletTree = (
    tree: RawTreeNode,
    cat: VerletCategory,
    isLowerSkirt: boolean,
    label: string,
    drape?: DrapeKind,
  ) => {
    const chainId = nextChainId++;
    if (drape) drapeChains.set(chainId, drape);
    const chainKey = allocChainKey(cat, label, tree.boneIndex);
    chainMeta.push({
      key: chainKey,
      label: chainDisplayLabel(label, cat),
      rawName: label,
      category: cat,
    });
    if (isLowerSkirt) lowerSkirtChains.add(chainId);
    const maxD = Math.max(1, treeMaxDepth(tree) - 1);
    const rd = rbRotDamp.get(tree.boneIndex) ?? 0.5;
    const rootPos = restWorld[tree.boneIndex];
    const refCenter = cat === "bangs" || cat === "hair" || drape === "trim" && hasAncestor(tree.boneIndex, HEAD_BONE_RE) ? headRestPos : centerPos;
    const outDirW = new T.Vector3(rootPos.x - refCenter.x, 0, rootPos.z - refCenter.z);
    if (outDirW.lengthSq() < 1e-6) outDirW.set(0, 0, cat === "tail" ? -1 : 1);
    outDirW.normalize();
    const basePhase = hash01(tree.boneIndex * 2.13 + 0.37) * Math.PI * 2;

    const addNode = (node: RawTreeNode, parentPIdx: number, parentWorldPos: T.Vector3) => {
      const bi = node.boneIndex;
      const wp = restWorld[bi];
      const u = T.MathUtils.clamp(node.depth / (maxD + 1), 0, 1);
      const restLen = parentPIdx >= 0 ? wp.distanceTo(parentWorldPos) : 0;
      const restDirW =
        parentPIdx >= 0 && restLen > 1e-5
          ? wp.clone().sub(parentWorldPos).normalize()
          : new T.Vector3(0, -1, 0);
      const slopeY = Math.abs(restDirW.y);
      let freq = 8;
      let zeta = 0.72;
      let gravityScale = 0.6;
      let maxConeRad = 22 * DEG;
      let breezeA = 0.03;
      let breezeB = 0.035;
      let breezeFreq = 1.25 + hash01(bi * 1.7) * 0.4;

      if (cat === "cloth") {
        // 利落布料默认：提高频率与阻尼、降低微风，彻底去掉果冻式来回颤抖。
        const flatFactor = T.MathUtils.smoothstep(slopeY, 0.35, 0.9);
        freq = T.MathUtils.lerp(13.0, 6.8, Math.pow(u, 0.85));
        zeta = 0.78;
        gravityScale = T.MathUtils.lerp(0.08, 0.68, flatFactor);
        maxConeRad = 24 * DEG;
        breezeA = 0.035 * (0.4 + 0.6 * u);
        breezeB = 0.04 * (0.4 + 0.6 * u);
      } else if (cat === "tail") {
        if (u < 0.55) {
          freq = T.MathUtils.lerp(16.5, 11.0, u / 0.55);
          zeta = 0.76;
          gravityScale = 0.06 + 0.1 * Math.pow(u / 0.55, 1.5);
        } else {
          freq = T.MathUtils.lerp(11.0, 6.4, (u - 0.55) / 0.45);
          zeta = 0.68;
          gravityScale = T.MathUtils.lerp(0.16, 0.42, (u - 0.55) / 0.45);
        }
        maxConeRad = 18 * DEG;
        breezeA = 0.035 * u;
        breezeB = 0.055 * u;
      } else if (cat === "hanging") {
        freq = T.MathUtils.lerp(10.5, 5.2, u);
        zeta = 0.68;
        gravityScale = 1.15;
        maxConeRad = 22 * DEG;
        breezeA = 0.035 * u;
        breezeB = 0.05 * u;
      } else if (cat === "hair") {
        const isEar = /(?:耳|ear|mimi)/i.test(label);
        if (isEar) {
          // 兽耳保留挺立造型，仅给微弱重力避免塌成垂耳。
          freq = T.MathUtils.lerp(11.5, 6.2, u);
          zeta = 0.74;
          gravityScale = T.MathUtils.lerp(0.12, 0.38, u);
          maxConeRad = 20 * DEG;
        } else {
          // 仅对明显斜向后翘的长发（如后马尾/发带）增强向下重力垂感；保持垂发频率与阻尼利落不面条。
          const diagFactor = 1 - T.MathUtils.smoothstep(slopeY, 0.35, 0.78);
          freq = T.MathUtils.lerp(11.6, 5.8, u);
          zeta = 0.78;
          gravityScale =
            T.MathUtils.lerp(0.2, 0.72, u) +
            diagFactor * T.MathUtils.lerp(0.8, 3.8, Math.pow(u, 0.7));
          maxConeRad = T.MathUtils.lerp(20, 26, diagFactor) * DEG;
        }
        breezeA = 0.025 * (0.3 + 0.7 * u);
        breezeB = 0.03 * (0.3 + 0.7 * u);
      } else {
        freq = T.MathUtils.lerp(14.0, 8.2, u);
        zeta = 0.82;
        gravityScale = 0.16;
        maxConeRad = 12 * DEG;
        breezeA = 0.015 * u;
        breezeB = 0.02 * u;
        breezeFreq = 1.45 + hash01(bi * 2.7) * 0.4;
      }

      if (drape) {
        // 下垂由静息曲线提供，保留较小的动态重力，避免静止和播放之间二次下沉。
        gravityScale = drape === "trim" ? 0.42 : 0.32;
        maxConeRad = (drape === "trim" ? 27 : 24) * DEG;
      }
      const damp = 2 * zeta * freq + rd * 1.1;
      const pIdx = particles.length;
      const restLocalDir = new T.Vector3(0, -1, 0);
      if (node.children.length > 0) {
        const avg = new T.Vector3();
        for (const ch of node.children) {
          const dv = restWorld[ch.boneIndex].clone().sub(wp);
          if (dv.lengthSq() > 1e-8) avg.add(dv.normalize());
        }
        if (avg.lengthSq() > 1e-6) {
          avg.normalize();
          restLocalDir.copy(avg).applyQuaternion(restWorldQuat[bi].clone().invert()).normalize();
        }
      }
      const pObj: VerletParticle = {
        boneIndex: bi,
        parentParticle: parentPIdx,
        childParticles: [],
        chainId,
        chainKey,
        category: cat,
        depth: node.depth,
        u,
        isRoot: parentPIdx < 0,
        isVirtualTip: false,
        isLowerSkirt,
        restLen,
        restLocalDir,
        restWorldPos: wp.clone(),
        prevRestWorldPos: wp.clone(),
        targetRestWorldPos: wp.clone(),
        preSolvePos: wp.clone(),
        curr: wp.clone(),
        prev: wp.clone(),
        baseLocalQuat: rests[bi].quat.clone(),
        restDirW,
        inwardLockDir: outDirW.clone(),
        baseGravityScale: gravityScale,
        baseFreq: freq,
        baseRd: rd,
        baseMaxConeRad: maxConeRad,
        baseBreezeA: breezeA,
        baseBreezeB: breezeB,
        gravityScale,
        freq,
        damp,
        maxConeRad,
        breezeA,
        breezeB,
        breezeFreq,
        breezePhase: basePhase + node.depth * 0.52,
        restHeadDist: headCollider ? wp.distanceTo(headCollider.worldCenter) : Infinity,
        restTorsoDist: torsoCollider
          ? Math.sqrt(
              pointToSegDistSq(
                wp.x,
                wp.y,
                wp.z,
                torsoCollider.worldA.x,
                torsoCollider.worldA.y,
                torsoCollider.worldA.z,
                torsoCollider.worldB.x,
                torsoCollider.worldB.y,
                torsoCollider.worldB.z,
              ),
            )
          : Infinity,
        restLegDist: legColliders.map((lc) =>
          Math.sqrt(
            pointToSegDistSq(
              wp.x,
              wp.y,
              wp.z,
              lc.worldA.x,
              lc.worldA.y,
              lc.worldA.z,
              lc.worldB.x,
              lc.worldB.y,
              lc.worldB.z,
            ),
          ),
        ),
        restArmDist: armColliders.map((ac) =>
          Math.sqrt(
            pointToSegDistSq(
              wp.x,
              wp.y,
              wp.z,
              ac.worldA.x,
              ac.worldA.y,
              ac.worldA.z,
              ac.worldB.x,
              ac.worldB.y,
              ac.worldB.z,
            ),
          ),
        ),
        outDirW: outDirW.clone(),
      };
      particles.push(pObj);
      boneToParticle[bi] = pIdx;
      topoOrder.push(pIdx);
      if (parentPIdx >= 0) particles[parentPIdx].childParticles.push(pIdx);

      if (node.children.length > 0) {
        for (const ch of node.children) addNode(ch, pIdx, wp);
      } else {
        // 真实叶子骨补 1 个虚拟尾尖质点，保证发梢、裙尾、尾尖能真实弯折。
        const tipDir =
          parentPIdx >= 0 && restLen > 1e-5
            ? wp.clone().sub(parentWorldPos).normalize()
            : new T.Vector3(0, -1, 0);
        const tipLen = T.MathUtils.clamp(
          parentPIdx >= 0 ? restLen : bodyH * 0.045,
          bodyH * 0.025,
          bodyH * 0.085,
        );
        const tipPos = wp.clone().addScaledVector(tipDir, tipLen);
        pObj.restLocalDir
          .copy(tipDir)
          .applyQuaternion(restWorldQuat[bi].clone().invert())
          .normalize();
        const tipIdx = particles.length;
        const tipFreq = Math.max(4.5, freq * 0.88);
        const tipObj: VerletParticle = {
          boneIndex: -1,
          parentParticle: pIdx,
          childParticles: [],
          chainId,
          chainKey,
          category: cat,
          depth: node.depth + 1,
          u: 1,
          isRoot: false,
          isVirtualTip: true,
          isLowerSkirt,
          restLen: tipLen,
          restLocalDir: new T.Vector3(0, -1, 0),
          restWorldPos: tipPos.clone(),
          prevRestWorldPos: tipPos.clone(),
          targetRestWorldPos: tipPos.clone(),
          preSolvePos: tipPos.clone(),
          curr: tipPos.clone(),
          prev: tipPos.clone(),
          baseLocalQuat: new T.Quaternion(),
          restDirW: tipDir.clone(),
          inwardLockDir: outDirW.clone(),
          baseGravityScale: gravityScale,
          baseFreq: tipFreq,
          baseRd: rd,
          baseMaxConeRad: maxConeRad,
          baseBreezeA: breezeA * 1.15,
          baseBreezeB: breezeB * 1.15,
          gravityScale,
          freq: tipFreq,
          damp: 2 * zeta * tipFreq + rd * 1.1,
          maxConeRad,
          breezeA: breezeA * 1.15,
          breezeB: breezeB * 1.15,
          breezeFreq,
          breezePhase: basePhase + (node.depth + 1) * 0.52,
          restHeadDist: headCollider ? tipPos.distanceTo(headCollider.worldCenter) : Infinity,
          restTorsoDist: torsoCollider
            ? Math.sqrt(
                pointToSegDistSq(
                  tipPos.x,
                  tipPos.y,
                  tipPos.z,
                  torsoCollider.worldA.x,
                  torsoCollider.worldA.y,
                  torsoCollider.worldA.z,
                  torsoCollider.worldB.x,
                  torsoCollider.worldB.y,
                  torsoCollider.worldB.z,
                ),
              )
            : Infinity,
          restLegDist: legColliders.map((lc) =>
            Math.sqrt(
              pointToSegDistSq(
                tipPos.x,
                tipPos.y,
                tipPos.z,
                lc.worldA.x,
                lc.worldA.y,
                lc.worldA.z,
                lc.worldB.x,
                lc.worldB.y,
                lc.worldB.z,
              ),
            ),
          ),
          restArmDist: armColliders.map((ac) =>
            Math.sqrt(
              pointToSegDistSq(
                tipPos.x,
                tipPos.y,
                tipPos.z,
                ac.worldA.x,
                ac.worldA.y,
                ac.worldA.z,
                ac.worldB.x,
                ac.worldB.y,
                ac.worldB.z,
              ),
            ),
          ),
          outDirW: outDirW.clone(),
        };
        particles.push(tipObj);
        topoOrder.push(tipIdx);
        pObj.childParticles.push(tipIdx);
      }
    };

    addNode(tree, -1, rootPos);
    springSummary[cat].push(label);
  };

  if (dynBones.size) {
    // 优先级 1：chest（保留角度弹簧，先占位防误入 Verlet）
    for (let i = 0; i < bones.length; i++) {
      if (!dynBones.has(i) || claimedBones.has(i) || touched.has(i)) continue;
      const par = d.bones[i].parentIndex;
      if (par >= 0 && par < bones.length && dynBones.has(par)) continue;
      const b = bones[i];
      if (
        CHEST_RE.test(b.name) &&
        !CHEST_EXCLUDE_RE.test(b.name) &&
        !hasAncestor(i, CHEST_EXCLUDE_RE, 6)
      ) {
        const wPos = restWorld[i];
        const isLeft = /^左|left|_l\b/i.test(b.name)
          ? true
          : /^右|right|_r\b/i.test(b.name)
            ? false
            : wPos.x >= centerPos.x;
        chestRoots[isLeft ? "chestL" : "chestR"].push(i);
        claimedBones.add(i);
      }
    }
    for (const side of ["chestL", "chestR"] as const) {
      const list = chestRoots[side];
      if (!list.length) continue;
      let avgRd = 0;
      const nodes: ChestNode[] = [];
      const chainKey = `chest:${side}`;
      const label = side === "chestL" ? "左胸" : "右胸";
      for (const bi of list) {
        avgRd += rbRotDamp.get(bi) ?? 0.6;
        nodes.push({
          index: bi,
          axisA: projectLocalAxis(bi, modelLat),
          axisB: projectLocalAxis(bi, modelUp),
          angA: 0,
          angB: 0,
          velA: 0,
          velB: 0,
        });
        springSummary.chest.push(bones[bi].name);
        chestBoneToGroup.set(bi, { chainKey, label, rawName: label });
        // 把真实带权重的子胸骨（如 右胸１ / 左胸上2 / BreastTop_R）一并纳入点选映射与互斥占位；
        // 物理驱动仍仅保留根骨，避免父子叠加双倍旋转。
        const chestStack = [...boneChildren[bi]];
        while (chestStack.length) {
          const ci = chestStack.pop()!;
          if (ci < 0 || ci >= bones.length || touched.has(ci)) continue;
          const cname = bones[ci].name;
          if (!CHEST_RE.test(cname) || CHEST_EXCLUDE_RE.test(cname)) continue;
          if (!chestBoneToGroup.has(ci)) {
            chestBoneToGroup.set(ci, { chainKey, label, rawName: label });
          }
          claimedBones.add(ci);
          for (const gc of boneChildren[ci]) chestStack.push(gc);
        }
      }
      avgRd /= list.length;
      chainMeta.push({ key: chainKey, label, rawName: label, category: "chest" });
      chestGroups.push({
        label: side,
        chainKey,
        driverBone: rig.upperBody2 ?? rig.upperBody ?? list[0],
        nodes,
        baseStiffness: 32,
        baseRd: avgRd,
        baseLinGain: 2.6 / bodyH,
        stiffness: 32,
        damping: 8.2 + avgRd * 0.9,
        linGain: 2.6 / bodyH,
        minA: -4.5 * DEG,
        maxA: 4.5 * DEG,
        minB: -4.2 * DEG,
        maxB: 4.2 * DEG,
        swingScale: 1,
        weightSag: 0,
        weightGain: 1,
        prevPos: new T.Vector3(),
        prevVel: new T.Vector3(),
        hasPrev: false,
      });
    }

    // 优先级 2：hanging（仅 weight >= 0.25 的手臂/肘部挂接长垂落飘带）
    for (const hr of hangingRoots) {
      const tree = collectDynTree(hr.index);
      if (tree) registerVerletTree(tree, "hanging", false, bones[hr.index].name);
    }

    // 收集剩余未被占用的动态根
    const freeRoots: number[] = [];
    for (let i = 0; i < bones.length; i++) {
      if (!dynBones.has(i) || claimedBones.has(i) || touched.has(i)) continue;
      const par = d.bones[i].parentIndex;
      if (par >= 0 && par < bones.length && dynBones.has(par) && !isDummyBone(par))
        continue;
      if (isDummyBone(i)) continue;
      freeRoots.push(i);
    }

    // 预处理：统计候选链是否位于正后方且深度 >= 8 且无对称构环邻居（识别如 w_0_1 的孤立尾巴）。
    const candidateInfos = freeRoots.map((i) => {
      const par = d.bones[i].parentIndex;
      const pname = par >= 0 && par < bones.length ? bones[par].name : "";
      const underHead = hasAncestor(i, HEAD_BONE_RE);
      const underLower = hasAncestor(i, LOWER_BONE_RE);
      const underArm = armParents.has(par) || hasAncestor(i, /^(?:左腕|右腕|左ひじ|右ひじ|leftarm|rightarm|leftelbow|rightelbow)$/, 8);
      const underAnkle =
        (pname !== "" && ANKLE_RE.test(normName(pname))) || hasAncestor(i, ANKLE_RE, 8);
      const wPos = restWorld[i];
      return { i, par, underHead, underLower, underArm, underAnkle, wPos };
    });
    const quickDepth = (rootIdx: number) => {
      let maxD = 1;
      const seen = new Set<number>();
      const dfs = (u: number, dep: number) => {
        if (dep > maxD) maxD = dep;
        for (const ch of boneChildren[u]) {
          if (seen.has(ch) || !dynBones.has(ch)) continue;
          seen.add(ch);
          dfs(ch, isDummyBone(ch) ? dep : dep + 1);
        }
      };
      seen.add(rootIdx);
      dfs(rootIdx, 1);
      return maxD;
    };
    const hasSymmetricPartner = (candIdx: number) => {
      const c = candidateInfos[candIdx];
      const cName = bones[c.i].name;
      for (let j = 0; j < candidateInfos.length; j++) {
        if (j === candIdx) continue;
        const o = candidateInfos[j];
        const oName = bones[o.i].name;
        const lrMirror =
          (/^左/.test(cName) && oName === cName.replace(/^左/, "右")) ||
          (/^右/.test(cName) && oName === cName.replace(/^右/, "左"));
        if (lrMirror) return true;
        if (
          Math.abs(o.wPos.y - c.wPos.y) < bodyH * 0.04 &&
          Math.abs(o.wPos.z - c.wPos.z) < bodyH * 0.04 &&
          Math.abs(o.wPos.x + c.wPos.x - 2 * centerPos.x) < bodyH * 0.05 &&
          Math.abs(c.wPos.x - centerPos.x) > bodyH * 0.002 &&
          Math.abs(o.wPos.x - centerPos.x) > bodyH * 0.002 &&
          (c.wPos.x - centerPos.x) * (o.wPos.x - centerPos.x) < 0
        )
          return true;
      }
      return false;
    };
    const hasSubtreeNativeLat = (rootIdx: number) => {
      const sub = new Set<number>();
      const stack = [rootIdx];
      while (stack.length) {
        const u = stack.pop()!;
        if (sub.has(u)) continue;
        sub.add(u);
        for (const ch of boneChildren[u]) if (dynBones.has(ch)) stack.push(ch);
      }
      for (const u of sub) {
        const nbrs = nativeAdj.get(u);
        if (!nbrs) continue;
        for (const v of nbrs) {
          if (!sub.has(v)) return true;
        }
      }
      return false;
    };
    const NOT_TAIL_CLOTH_RE = /(?:hem|skirt|裙|スカート|frill|lace|紗|纱|veil|sleeve|袖)/i;
    function drapeKind(root: number, underHead: boolean, underLower: boolean): DrapeKind | undefined {
      const name = bones[root].name;
      if (underLower || SHORT_OR_RIGID_RE.test(name) || BANGS_KW_RE.test(name)) return;
      if (quickDepth(root) < 4) return;
      const top = restWorld[root];
      let drop = 0, span = 0, trim = 0, hair = 0, skin = 0;
      const seen = new Set<number>([root]);
      const stack = [root];
      while (stack.length) {
        const i = stack.pop()!;
        const pos = restWorld[i];
        drop = Math.max(drop, top.y - pos.y);
        span = Math.max(span, top.distanceTo(pos));
        skin += totalSkinWeight[i];
        trim += trimSkinWeight[i];
        hair += hairSkinWeight[i];
        for (const child of boneChildren[i]) {
          if (!dynBones.has(child) || seen.has(child)) continue;
          seen.add(child);
          stack.push(child);
        }
      }
      if (skin < 8 || span < bodyH * 0.14 || drop < bodyH * 0.08 || drop < span * 0.42) return;
      if (trim > skin * 0.53 || SOFT_TRIM_RE.test(name) && hair < skin * 0.52) return "trim";
      // 前侧短发、兽耳与头冠维持作者给定的形状。蒙皮和后方挂点共同支撑匿名骨链的判断。
      if (underHead && span > bodyH * 0.19 && top.z <= headRestPos.z + bodyH * 0.012 &&
          (hair > skin * 0.45 || HAIR_SURFACE_RE.test(name))) return "hair";
    }

    // 优先级 3 -> 4 -> 5：tail -> bangs/hair -> cloth（严格单归属互斥）
    for (let ci = 0; ci < candidateInfos.length; ci++) {
      const c = candidateInfos[ci];
      const b = bones[c.i];
      if (claimedBones.has(c.i)) continue;
      if (c.underAnkle || (c.underHead && HEAD_EXCLUDE_RE.test(b.name))) {
        springSummary.skipped.push(b.name);
        continue;
      }
      const nearBackCenter =
        !c.underHead &&
        !c.underArm &&
        Math.abs(c.wPos.x - centerPos.x) < bodyH * 0.055 &&
        c.wPos.z < centerPos.z - bodyH * 0.03;
      const isTail =
        !c.underHead &&
        !c.underArm &&
        (TAIL_RE.test(b.name) ||
          (!NOT_TAIL_CLOTH_RE.test(b.name) &&
            nearBackCenter &&
            quickDepth(c.i) >= 8 &&
            !hasSubtreeNativeLat(c.i) &&
            !hasSymmetricPartner(ci)));
      if (isTail) {
        const tree = collectDynTree(c.i);
        if (tree) registerVerletTree(tree, "tail", false, b.name);
        continue;
      }

      const drape = drapeKind(c.i, c.underHead, c.underLower);
      if (drape) {
        const tree = collectDynTree(c.i);
        if (tree) registerVerletTree(tree, drape === "trim" ? "hanging" : "hair", false, b.name, drape);
        continue;
      }

      const dz = c.wPos.z - headRestPos.z;
      const isBangs =
        c.underHead &&
        (BANGS_KW_RE.test(b.name) ||
          (dz > bodyH * 0.008 && HAIR_RE.test(b.name) && !HAIR_NOT_BANGS_RE.test(b.name)));
      if (isBangs) {
        const tree = collectDynTree(c.i);
        if (tree) registerVerletTree(tree, "bangs", false, b.name);
        continue;
      }

      if (!c.underLower && HAIR_RE.test(b.name)) {
        const tree = collectDynTree(c.i);
        if (tree) registerVerletTree(tree, "hair", false, b.name);
        continue;
      }

      // 通用兜底：头骨下未命中关键词的动态长链（如命名缩写为 bf/td/f 的后发与发带）归入 hair，
      // 受 HEAD_EXCLUDE_RE 与面部五官词保护，不写死任何角色名。
      if (
        c.underHead &&
        !HEAD_EXCLUDE_RE.test(b.name) &&
        !/(?:brow|eye|lid|lash|mouth|lip|jaw|cheek|tongue|nose|眉|目|眼|口|唇|顎|舌|頬|鼻)/i.test(
          b.name,
        ) &&
        quickDepth(c.i) >= 4
      ) {
        const tree = collectDynTree(c.i);
        if (tree) registerVerletTree(tree, "hair", false, b.name);
        continue;
      }

      const isLowerCloth = c.underLower && LOWER_CLOTH_RE.test(b.name);
      const isCloth = isLowerCloth || (!c.underHead && CLOTH_RE.test(b.name)) || c.underLower;
      if (isCloth) {
        const isLowerSkirt =
          c.underLower && !c.underArm && !SLEEVE_RE.test(b.name);
        const tree = collectDynTree(c.i);
        if (tree) registerVerletTree(tree, "cloth", isLowerSkirt, b.name);
        continue;
      }

      springSummary.skipped.push(b.name);
    }
  }

  springSummary.drapeHair = [...drapeChains.values()].filter((kind) => kind === "hair").length;
  springSummary.drapeTrim = drapeChains.size - springSummary.drapeHair;
  // 每段的接触半径取自蒙皮顶点到骨轴的距离，限制离群顶点造成的过宽碰撞体。
  const clearanceRadius = new Float32Array(particles.length);
  const hairSegments: number[] = [];
  const tailSegments: number[] = [];
  const drapeIndices: number[] = [];
  if (drapeChains.size) {
    const samples: number[][] = particles.map(() => []);
    for (const v of d.vertices) {
      let dominant = -1, weight = 0.45;
      for (let i = 0; i < 4; i++) {
        const w = v.skinWeights[i] ?? 0;
        if (w <= weight) continue;
        dominant = v.skinIndices[i];
        weight = w;
      }
      const index = dominant >= 0 ? boneToParticle[dominant] : -1;
      if (!(index >= 0)) continue;
      const p = particles[index];
      if (!drapeChains.has(p.chainId) && p.category !== "tail") continue;
      const [x, y, z] = v.position;
      const a = p.restWorldPos;
      const links = p.childParticles;
      let min = Infinity, nearest = -1;
      if (p.parentParticle >= 0) {
        const b = particles[p.parentParticle].restWorldPos;
        min = pointToSegDistSq(x, y, z, a.x, a.y, a.z, b.x, b.y, b.z);
        nearest = index;
      }
      for (const ci of links) {
        const b = particles[ci].restWorldPos;
        const dist = pointToSegDistSq(x, y, z, a.x, a.y, a.z, b.x, b.y, b.z);
        if (dist < min) { min = dist; nearest = ci; }
      }
      if (nearest >= 0 && Number.isFinite(min)) samples[nearest].push(Math.sqrt(min));
    }
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      if (p.isRoot) continue;
      const kind = drapeChains.get(p.chainId);
      if (!kind && p.category !== "tail") continue;
      const list = samples[i];
      list.sort((a, b) => a - b);
      const radius = list[Math.floor((list.length - 1) * 0.95)];
      clearanceRadius[i] = T.MathUtils.clamp(
        radius ?? clearanceRadius[p.parentParticle] * 0.75,
        bodyH * (kind === "trim" ? 0.003 : 0.006),
        bodyH * (kind === "trim" ? 0.015 : 0.063),
      );
      if (kind) {
        drapeIndices.push(i);
        p.drapeDirW = new T.Vector3();
      }
      if (kind === "hair") hairSegments.push(i);
      if (p.category === "tail") tailSegments.push(i);
    }
  }

  // 构建横向布料约束（约束 #3：优先 PMX 原生 cloth<->cloth；仅无原生裙环时走下半身裙摆几何构环兜底）。
  const lateralEdges: LateralEdge[] = [];
  const addedLatPair = new Set<string>();
  const addLatEdge = (pa: number, pb: number, stiffness: number, isNative: boolean) => {
    if (pa < 0 || pb < 0 || pa === pb) return;
    const key = pa < pb ? `${pa}-${pb}` : `${pb}-${pa}`;
    if (addedLatPair.has(key)) return;
    const len = particles[pa].restWorldPos.distanceTo(particles[pb].restWorldPos);
    if (len < 1e-4) return;
    addedLatPair.add(key);
    lateralEdges.push({ a: pa, b: pb, restLen: len, baseStiffness: stiffness, stiffness, isNative });
  };
  for (const np of nativePairs) {
    if (np.dist > bodyH * 0.2 || np.daz > 80) continue;
    const pa = boneToParticle[np.b1];
    const pb = boneToParticle[np.b2];
    if (pa < 0 || pb < 0) continue;
    const p1 = particles[pa];
    const p2 = particles[pb];
    if (p1.category !== "cloth" || p2.category !== "cloth") continue;
    if (p1.chainId === p2.chainId) continue;
    addLatEdge(pa, pb, 0.38, true);
  }
  const nativeLatCount = lateralEdges.length;
  if (nativeLatCount === 0) {
    // 几何构环兜底：仅限下半身裙摆链（绝不缝入手臂袖子链），同深度优先、左右各取最近 1 邻。
    const skirtNodes: { pIdx: number; chainId: number; depth: number; r: number; y: number; az: number }[] = [];
    for (let pi = 0; pi < particles.length; pi++) {
      const p = particles[pi];
      if (!p.isLowerSkirt || p.category !== "cloth" || p.isRoot || p.isVirtualTip) continue;
      const wp = p.restWorldPos;
      skirtNodes.push({
        pIdx: pi,
        chainId: p.chainId,
        depth: p.depth,
        r: Math.hypot(wp.x - centerPos.x, wp.z - centerPos.z),
        y: wp.y,
        az: Math.atan2(wp.x - centerPos.x, wp.z - centerPos.z),
      });
    }
    const drLim = bodyH * 0.028;
    const dyLim = bodyH * 0.04;
    for (let i = 0; i < skirtNodes.length; i++) {
      const a = skirtNodes[i];
      let bestPos = -1;
      let bestPosDaz = 50;
      let bestNeg = -1;
      let bestNegDaz = 50;
      for (let j = 0; j < skirtNodes.length; j++) {
        if (i === j) continue;
        const b = skirtNodes[j];
        if (a.chainId === b.chainId || a.depth !== b.depth) continue;
        if (Math.abs(a.r - b.r) >= drLim || Math.abs(a.y - b.y) >= dyLim) continue;
        let dAng = (b.az - a.az) * (180 / Math.PI);
        while (dAng > 180) dAng -= 360;
        while (dAng < -180) dAng += 360;
        if (Math.abs(dAng) >= 50) continue;
        if (dAng >= 0 && dAng < bestPosDaz) {
          bestPosDaz = dAng;
          bestPos = b.pIdx;
        } else if (dAng < 0 && -dAng < bestNegDaz) {
          bestNegDaz = -dAng;
          bestNeg = b.pIdx;
        }
      }
      if (bestPos >= 0) addLatEdge(a.pIdx, bestPos, 0.32, false);
      if (bestNeg >= 0) addLatEdge(a.pIdx, bestNeg, 0.32, false);
    }
  }
  springSummary.verletParticles = particles.length;
  springSummary.lateralNative = nativeLatCount;
  springSummary.lateralGeo = lateralEdges.length - nativeLatCount;

  for (const pObj of particles) {
    if (pObj.boneIndex >= 0) touched.add(pObj.boneIndex);
  }
  for (const cg of chestGroups) {
    for (const n of cg.nodes) touched.add(n.index);
  }
  const chestGrantOrder = grantOrder.filter((gi) => {
    const g = rests[gi].grant;
    return !!g && chestBoneToGroup.has(g.parentIndex);
  });
  const touchedList = [...touched];

  const euler = new T.Euler(0, 0, 0, "YXZ");
  const qModel = new T.Quaternion();
  const qInvP = new T.Quaternion();
  const qLocal = new T.Quaternion();
  const qParentDelta = new T.Quaternion();
  const qScaled = new T.Quaternion();
  const vDelta = new T.Vector3();
  const vL = new T.Vector3();
  const vR = new T.Vector3();
  const vCam = new T.Vector3();
  const vRootPos = new T.Vector3();
  const qRoot = new T.Quaternion();
  const qRootInv = new T.Quaternion();
  const qHead = new T.Quaternion();
  const qEyeInv = new T.Quaternion();
  const qLiveP = new T.Quaternion();
  const qInvRestP = new T.Quaternion();
  const qSwingA = new T.Quaternion();
  const qSwingB = new T.Quaternion();
  const vDrvPos = new T.Vector3();
  const vLinVel = new T.Vector3();
  const vLinAcc = new T.Vector3();
  const vCamRight = new T.Vector3();
  const qCamW = new T.Quaternion();
  const vLag = new T.Vector3();
  const vTmp1 = new T.Vector3();
  const vTmp2 = new T.Vector3();
  const vTmp3 = new T.Vector3();
  const vTmp4 = new T.Vector3();
  const vClosest = new T.Vector3();
  const vTmpScale = new T.Vector3();
  const qTmp1 = new T.Quaternion();
  const qTmp2 = new T.Quaternion();
  const qTmp3 = new T.Quaternion();
  const vWorldFwd = new T.Vector3(0, 0, 1);
  const vWorldUp = new T.Vector3(0, 1, 0);
  const qId = new T.Quaternion();
  const qBlendBangs = new T.Quaternion();
  const qBlendHair = new T.Quaternion();
  const qBlendHanging = new T.Quaternion();
  const qBlendCloth = new T.Quaternion();

  let elapsed = 0;
  let active = false;
  let verletReady = false;
  let lastWScale = 0;
  let hasPrevRoot = false;
  let prevRootYaw = 0;
  const prevRootPos = new T.Vector3();
  let ptrX = 0;
  let ptrY = 0;
  let ptrActive = false;
  let impX = 0;
  let impY = 0;
  let rawSpinOmega = 0;
  let prevChestOmega = 0;
  let prevChestAbsOmega = 0;
  let spinActive = false;
  let lookPtrFade = 1;
  let smoothYaw = 0;
  let smoothPitch = 0;
  let smoothEyeYaw = 0;
  let smoothEyePitch = 0;

  function clearSecondary() {
    for (const cg of chestGroups) {
      for (const n of cg.nodes) {
        n.angA = 0;
        n.angB = 0;
        n.velA = 0;
        n.velB = 0;
      }
      cg.prevPos.set(0, 0, 0);
      cg.prevVel.set(0, 0, 0);
      cg.hasPrev = false;
    }
    verletReady = false;
    hasPrevRoot = false;
    prevRootYaw = 0;
    impX = 0;
    impY = 0;
    rawSpinOmega = 0;
    prevChestOmega = 0;
    prevChestAbsOmega = 0;
    spinActive = false;
    lookPtrFade = 1;
    springSummary.maxAngleDeg = 0;
    springSummary.maxVel = 0;
    springSummary.maxStretchErr = 0;
    springSummary.maxLegPen = 0;
  }

  function snapshotBaseAndColliders(root: T.Object3D): number {
    // 读取 SkinnedMesh 经 normalize(inner.scale) 后的实际世界缩放系数，防止碰撞体/横向约束尺寸错位。
    const refBone = bones[rig.head ?? rig.upperBody ?? 0];
    const wScale = refBone
      ? Math.max(1e-4, refBone.getWorldScale(vTmpScale).y)
      : 1;
    if (lastWScale > 0 && Math.abs(wScale - lastWScale) > 1e-4) {
      verletReady = false;
    }
    lastWScale = wScale;
    // 在付与親与变形骨（足D / ひざD / 足首D）完成更新后刷新碰撞体世界坐标与粒子基准位。
    if (headCollider) {
      const hb = bones[headCollider.boneIndex];
      hb.getWorldPosition(vTmp1);
      hb.getWorldQuaternion(qTmp1);
      headCollider.worldCenter
        .copy(headCollider.localOffset)
        .multiplyScalar(wScale)
        .applyQuaternion(qTmp1)
        .add(vTmp1);
    }
    if (torsoCollider) {
      bones[torsoCollider.boneA].getWorldPosition(torsoCollider.worldA);
      bones[torsoCollider.boneB].getWorldPosition(torsoCollider.worldB);
    }
    for (const lc of legColliders) {
      bones[lc.boneA].getWorldPosition(lc.worldA);
      bones[lc.boneB].getWorldPosition(lc.worldB);
    }
    for (const ac of armColliders) {
      bones[ac.boneA].getWorldPosition(ac.worldA);
      bones[ac.boneB].getWorldPosition(ac.worldB);
    }
    root.getWorldQuaternion(qRoot);
    vWorldFwd.set(0, 0, 1).applyQuaternion(qRoot);
    for (let i = 0; i < topoOrder.length; i++) {
      const p = particles[topoOrder[i]];
      if (!p.isVirtualTip) {
        const bone = bones[p.boneIndex];
        bone.getWorldPosition(p.restWorldPos);
        p.baseLocalQuat.copy(bone.quaternion);
      } else {
        const par = particles[p.parentParticle];
        if (par.parentParticle >= 0) {
          const gp = particles[par.parentParticle];
          vTmp1.copy(par.restWorldPos).sub(gp.restWorldPos);
          if (vTmp1.lengthSq() > 1e-10) vTmp1.normalize();
          else vTmp1.set(0, -1, 0);
        } else {
          // 单节骨叶子：沿自身 baseLocalQuat 对应的世界方向延伸虚拟尾尖。
          bones[par.boneIndex].getWorldQuaternion(qTmp1);
          vTmp1.copy(par.restLocalDir).applyQuaternion(qTmp1).normalize();
        }
        // 使用父子 live restLen（非首次未缩放值），防反复缩放。
        const liveTipLen =
          par.parentParticle >= 0 ? par.restLen : bodyH * wScale * 0.045;
        p.restWorldPos.copy(par.restWorldPos).addScaledVector(vTmp1, liveTipLen);
      }
      if (p.parentParticle >= 0) {
        const par = particles[p.parentParticle];
        vTmp2.copy(p.restWorldPos).sub(par.restWorldPos);
        const l = vTmp2.length();
        if (l > 1e-6) {
          p.restLen = l;
          p.restDirW.copy(vTmp2).divideScalar(l);
        }
      }
      if (!verletReady) {
        p.curr.copy(p.restWorldPos);
        p.prev.copy(p.restWorldPos);
        p.prevRestWorldPos.copy(p.restWorldPos);
        p.targetRestWorldPos.copy(p.restWorldPos);
        p.preSolvePos.copy(p.restWorldPos);
        // 在当前站姿（standPose + grants）下快照真实手臂距离，避免垂臂后首帧弹出。
        if (armColliders.length && wScale > 1e-4) {
          for (let ai = 0; ai < armColliders.length; ai++) {
            const ac = armColliders[ai];
            p.restArmDist[ai] =
              Math.sqrt(
                pointToSegDistSq(
                  p.restWorldPos.x,
                  p.restWorldPos.y,
                  p.restWorldPos.z,
                  ac.worldA.x,
                  ac.worldA.y,
                  ac.worldA.z,
                  ac.worldB.x,
                  ac.worldB.y,
                  ac.worldB.z,
                ),
              ) / wScale;
          }
        }
      }
    }
    if (drapeIndices.length) {
      // 先求长发自然静息曲线，再把软带沿发束外侧排开。原骨位和原文件始终保持不变。
      for (const kind of ["hair", "trim"] as const) {
        for (const index of drapeIndices) {
          const p = particles[index];
          if (drapeChains.get(p.chainId) !== kind) continue;
          const par = particles[p.parentParticle];
          const base = p.restDirW;
          const drape = T.MathUtils.smoothstep(p.u, 0.025, kind === "hair" ? 0.36 : 0.50);
          const down = (kind === "trim" ? 1.20 : tailSegments.length ? 0.57 : 0.92) * drape
            * Math.min(1.5, p.gravityScale / p.baseGravityScale)
            * T.MathUtils.smoothstep(base.y, -0.98, -0.56);
          vDrapeDir.copy(base);
          vDrapeDir.y -= down;
          vDrapeDir.normalize();
          vDrapeCurr.copy(p.curr);
          p.curr.copy(par.restWorldPos).addScaledVector(vDrapeDir, p.restLen);
          if (p.u > 0.06) {
            for (let k = 0; k < 5; k++) {
              pushParticleColliders(p, wScale, bodyH * wScale * 0.001);
              const contact = pushDrapeContacts(index, wScale, true);
              lockParticleLength(p, par.restWorldPos);
              if (contact < 1e-6 && k > 0) break;
            }
          }
          lockParticleLength(p, par.restWorldPos);
          p.restWorldPos.copy(p.curr);
          p.drapeDirW?.copy(p.restWorldPos).sub(par.restWorldPos).normalize();
          p.curr.copy(vDrapeCurr);
        }
        // 带子在接触前后连续转弯，取相邻段方向消除逐节推离留下的尖折。
        for (const index of drapeIndices) {
          const p = particles[index];
          if (drapeChains.get(p.chainId) !== kind || !p.drapeDirW) continue;
          const par = particles[p.parentParticle];
          vDrapeDir.copy(p.drapeDirW);
          if (kind === "trim" && p.u > 0.08 && p.childParticles.length === 1) {
            const next = particles[p.childParticles[0]].drapeDirW;
            if (next && par.drapeDirW) {
              vDrapeDir.multiplyScalar(0.44).addScaledVector(par.drapeDirW, 0.28).addScaledVector(next, 0.28).normalize();
            }
          }
          vDrapeCurr.copy(p.curr);
          p.curr.copy(par.restWorldPos).addScaledVector(vDrapeDir, p.restLen);
          if (p.u > 0.06) {
            for (let k = 0; k < 5; k++) {
              pushParticleColliders(p, wScale, bodyH * wScale * 0.001);
              const contact = pushDrapeContacts(index, wScale, true);
              lockParticleLength(p, par.restWorldPos);
              if (contact < 1e-6 && k > 0) break;
            }
          }
          p.restWorldPos.copy(p.curr);
          p.restDirW.copy(p.restWorldPos).sub(par.restWorldPos).normalize();
          // 实时积分尚未开始时，直接展示已经避让的稳定姿势。
          if (!verletReady) {
            p.prev.copy(p.restWorldPos);
            p.prevRestWorldPos.copy(p.restWorldPos);
            p.targetRestWorldPos.copy(p.restWorldPos);
            p.preSolvePos.copy(p.restWorldPos);
          } else p.curr.copy(vDrapeCurr);
        }
      }
    }
    verletReady = true;
    return wScale;
  }

  function resolveCapsulePush(
    pPos: T.Vector3,
    a: T.Vector3,
    b: T.Vector3,
    effRadius: number,
  ): number {
    const dSq = pointToSegDistSq(
      pPos.x,
      pPos.y,
      pPos.z,
      a.x,
      a.y,
      a.z,
      b.x,
      b.y,
      b.z,
      vClosest,
    );
    if (dSq >= effRadius * effRadius) return 0;
    const dist = Math.sqrt(dSq);
    const pen = effRadius - dist;
    if (dist > 1e-5) {
      const inv = pen / dist;
      pPos.x += (pPos.x - vClosest.x) * inv;
      pPos.y += (pPos.y - vClosest.y) * inv;
      pPos.z += (pPos.z - vClosest.z) * inv;
    } else {
      pPos.addScaledVector(vWorldFwd, effRadius);
    }
    return pen;
  }

  const vDrapeDir = new T.Vector3();
  const qDrapeYaw = new T.Quaternion();
  const vDrapeCurr = new T.Vector3();
  const vDrapeSide = new T.Vector3();
  const vDrapeClosest = new T.Vector3();
  const vDrapeOffset = new T.Vector3();
  function lockParticleLength(p: VerletParticle, anchor: T.Vector3) {
    vDrapeOffset.copy(p.curr).sub(anchor);
    if (vDrapeOffset.lengthSq() < 1e-12) vDrapeOffset.copy(p.restDirW);
    p.curr.copy(anchor).addScaledVector(vDrapeOffset.normalize(), p.restLen);
  }
  function pushDrapeContacts(index: number, scale: number, target: boolean, measure = false): number {
    const p = particles[index];
    if (p.u < 0.08) return 0; // 扎带根部与束口本来就贴合。
    const kind = drapeChains.get(p.chainId);
    let pen = 0;
    vDrapeSide.copy(p.outDirW).applyQuaternion(qRoot);
    // 长发避开尾巴时尽量沿既有侧向，软带接触发束时偏向发束外侧。
    if (kind === "trim") vDrapeSide.addScaledVector(vWorldFwd, -0.65);
    else {
      vDrapeSide.addScaledVector(vWorldFwd, -vDrapeSide.dot(vWorldFwd) * 0.85);
    }
    vDrapeSide.normalize();
    const test = (segments: number[]) => {
      for (const j of segments) {
        const item = particles[j];
        // 两件配饰隔着头或在身体不同侧时，不产生远距离推力。
        const a = particles[item.parentParticle][target ? "restWorldPos" : "curr"];
        const b = item[target ? "restWorldPos" : "curr"];
        const entry = kind === "trim" ? T.MathUtils.smoothstep(p.u, 0.08, 0.26) : 1;
        const radius = (clearanceRadius[j] + clearanceRadius[index] + bodyH * 0.004) * scale * entry;
        const { x, y, z } = p.curr;
        if (y < Math.min(a.y, b.y) - radius || y > Math.max(a.y, b.y) + radius ||
            x < Math.min(a.x, b.x) - radius || x > Math.max(a.x, b.x) + radius ||
            z < Math.min(a.z, b.z) - radius || z > Math.max(a.z, b.z) + radius) continue;
        const distSq = pointToSegDistSq(x, y, z, a.x, a.y, a.z, b.x, b.y, b.z, vDrapeClosest);
        if (distSq >= radius * radius) continue;
        const overlap = radius - Math.sqrt(distSq);
        pen = Math.max(pen, overlap);
        if (measure) continue;
        vDrapeOffset.copy(p.curr).sub(vDrapeClosest);
        const side = vDrapeOffset.dot(vDrapeSide);
        if (side > -radius * 0.52) {
          // 解射线和接触球的交点，以一致方向脱离，避免丝带在发束两侧来回穿越。
          const push = Math.sqrt(Math.max(0, side * side + radius * radius - distSq)) - side;
          p.curr.addScaledVector(vDrapeSide, push);
        } else if (distSq > 1e-10) {
          p.curr.addScaledVector(vDrapeOffset, overlap / Math.sqrt(distSq));
        } else {
          p.curr.addScaledVector(vDrapeSide, radius);
        }
      }
    };
    if (kind === "trim") test(hairSegments);
    test(tailSegments);
    return pen;
  }

  function pushParticleColliders(
    p: VerletParticle,
    wScale: number,
    colPad: number,
  ) {
    if (
      headCollider &&
      (p.category === "bangs" || p.category === "hair" || p.category === "hanging")
    ) {
      const effR =
        Math.min(headCollider.radius, Math.max(0, p.restHeadDist - bodyH * 0.001)) *
        wScale;
      if (effR > 1e-5) {
        const dx = p.curr.x - headCollider.worldCenter.x;
        const dy = p.curr.y - headCollider.worldCenter.y;
        const dz = p.curr.z - headCollider.worldCenter.z;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < effR * effR && dSq > 1e-12) {
          const s = effR / Math.sqrt(dSq);
          p.curr.x = headCollider.worldCenter.x + dx * s;
          p.curr.y = headCollider.worldCenter.y + dy * s;
          p.curr.z = headCollider.worldCenter.z + dz * s;
        }
      }
    }
    if (torsoCollider && p.category !== "bangs") {
      const effR =
        Math.min(torsoCollider.radius, Math.max(0, p.restTorsoDist - bodyH * 0.001)) *
        wScale;
      if (effR > 1e-5) {
        resolveCapsulePush(
          p.curr,
          torsoCollider.worldA,
          torsoCollider.worldB,
          effR,
        );
      }
    }
    if (p.category === "hair" || p.category === "bangs") {
      for (let ai = 0; ai < armColliders.length; ai++) {
        const ac = armColliders[ai];
        const effR = Math.max(
          0,
          Math.min(ac.radius * wScale, p.restArmDist[ai] * wScale - colPad),
        );
        if (effR > 1e-5) {
          resolveCapsulePush(p.curr, ac.worldA, ac.worldB, effR);
        }
      }
    }
    if (
      p.category === "cloth" ||
      p.category === "tail" ||
      p.category === "hanging" ||
      p.category === "hair"
    ) {
      for (let li = 0; li < legColliders.length; li++) {
        const lc = legColliders[li];
        const effR = Math.max(
          0,
          Math.min(lc.radius * wScale, p.restLegDist[li] * wScale - colPad),
        );
        if (effR > 1e-5) {
          resolveCapsulePush(p.curr, lc.worldA, lc.worldB, effR);
        }
      }
    }
  }

  function stepVerletAndChest(
    dt: number,
    t: number,
    amp: number,
    breathSlope: number,
    swayVal: number,
    camera: T.Camera,
    root: T.Object3D,
  ) {
    if (!particles.length && !chestGroups.length) return;
    // 在干净的 standPose + 呼吸 + grants 基准态下刷新碰撞体、缩放系数和 restWorldPos。
    const wasReady = verletReady;
    const wScale = snapshotBaseAndColliders(root);
    const scaledH = bodyH * wScale;

    const subSteps = 2;
    const subDt = dt / subSteps;
    const subDtSq = subDt * subDt;
    const maxSpeed = scaledH * 4.5;
    const maxStepDist = maxSpeed * subDt;
    const maxDistSq = maxStepDist * maxStepDist;
    const maxResetDist = scaledH * 0.85;
    const gBase = scaledH * 0.55;

    const ix = impX;
    const iy = impY;
    if (dt > 0) {
      const decay = Math.exp(-dt * 12);
      impX *= decay;
      impY *= decay;
      if (Math.abs(impX) < 1e-4) impX = 0;
      if (Math.abs(impY) < 1e-4) impY = 0;
    }
    vLag.set(0, 0, 0);
    if (Math.abs(ix) > 1e-4) {
      camera.getWorldQuaternion(qCamW);
      vCamRight.set(1, 0, 0).applyQuaternion(qCamW);
      vCamRight.y = 0;
      if (vCamRight.lengthSq() > 1e-6)
        vCamRight.normalize().multiplyScalar(-ix * scaledH * 1.4);
      vLag.copy(vCamRight);
    }

    let maxVel = 0;
    if (particles.length) {
      root.getWorldPosition(vRootPos);
      root.getWorldQuaternion(qRoot);
      vTmp1.set(0, 0, 1).applyQuaternion(qRoot);
      const currRootYaw = Math.atan2(vTmp1.x, vTmp1.z);
      let deltaYaw = 0;
      if (hasPrevRoot) {
        deltaYaw = currRootYaw - prevRootYaw;
        while (deltaYaw > Math.PI) deltaYaw -= Math.PI * 2;
        while (deltaYaw < -Math.PI) deltaYaw += Math.PI * 2;
      }
      prevRootPos.copy(vRootPos);
      prevRootYaw = currRootYaw;
      hasPrevRoot = true;

      if (wasReady && dt > 0) {
        for (let i = 0; i < topoOrder.length; i++) {
          const p = particles[topoOrder[i]];
          p.targetRestWorldPos.copy(p.restWorldPos);
        }

        // 角色自转同向随动：降低头发在快速自转时的相对惯性冲击，裙摆保留 75% 惯性以维持螺旋褶皱。
        if (Math.abs(deltaYaw) > 1e-5) {
          qBlendBangs.setFromAxisAngle(vWorldUp, deltaYaw * 0.68);
          qBlendHair.setFromAxisAngle(vWorldUp, deltaYaw * 0.52);
          qBlendHanging.setFromAxisAngle(vWorldUp, deltaYaw * 0.38);
          qBlendCloth.setFromAxisAngle(vWorldUp, deltaYaw * 0.25);
          // 互相接触的长发、绸带与尾巴保持较多共同转动，减少相对扫过另一束的速度。
          qDrapeYaw.setFromAxisAngle(vWorldUp, deltaYaw * (tailSegments.length ? 0.94 : 0.86));
          for (let i = 0; i < topoOrder.length; i++) {
            const p = particles[topoOrder[i]];
            if (p.isRoot) continue;
            const qb =
              drapeChains.has(p.chainId) || p.category === "tail" && hairSegments.length
                ? qDrapeYaw
                : p.category === "bangs"
                ? qBlendBangs
                : p.category === "hair"
                  ? qBlendHair
                  : p.category === "cloth"
                    ? qBlendCloth
                    : qBlendHanging;
            p.curr.sub(vRootPos).applyQuaternion(qb).add(vRootPos);
            p.prev.sub(vRootPos).applyQuaternion(qb).add(vRootPos);
          }
        }

        for (let s = 0; s < subSteps; s++) {
          const frac = (s + 1) / subSteps;
          // 1) 子步线性插值 restWorldPos + Verlet 积分（带阻尼、垂直抑制、造型保持力、重力与轻柔微风）
          for (let i = 0; i < topoOrder.length; i++) {
            const p = particles[topoOrder[i]];
            p.restWorldPos.lerpVectors(p.prevRestWorldPos, p.targetRestWorldPos, frac);
            if (p.isRoot) {
              p.curr.copy(p.restWorldPos);
              p.prev.copy(p.restWorldPos);
              continue;
            }
            if (
              !Number.isFinite(p.curr.x) ||
              !Number.isFinite(p.curr.y) ||
              !Number.isFinite(p.curr.z) ||
              p.curr.distanceToSquared(p.restWorldPos) > maxResetDist * maxResetDist
            ) {
              p.curr.copy(p.restWorldPos);
              p.prev.copy(p.restWorldPos);
              continue;
            }
            const damp = Math.exp(-p.damp * subDt);
            let vx = (p.curr.x - p.prev.x) * damp;
            let vy = (p.curr.y - p.prev.y) * damp;
            let vz = (p.curr.z - p.prev.z) * damp;
            if (p.category === "hair" || p.category === "bangs") {
              vy *= Math.exp(-14 * subDt);
            }
            const vLenSq = vx * vx + vy * vy + vz * vz;
            if (vLenSq > maxDistSq && vLenSq > 1e-12) {
              const kCap = maxStepDist / Math.sqrt(vLenSq);
              vx *= kCap;
              vy *= kCap;
              vz *= kCap;
            }
            const speed = Math.sqrt(Math.min(vLenSq, maxDistSq)) / Math.max(1e-5, subDt);
            if (speed > maxVel) maxVel = speed;

            p.prev.copy(p.curr);

            // 力驱动造型保持：k = ω_n²，帧率无关，且越靠梢部越柔和。
            const kRest = p.freq * p.freq;
            let ax = (p.restWorldPos.x - p.curr.x) * kRest + vLag.x;
            let ay = (p.restWorldPos.y - p.curr.y) * kRest - gBase * p.gravityScale;
            let az = (p.restWorldPos.z - p.curr.z) * kRest + vLag.z;
            if (amp > 0.01) {
              const w1 = Math.sin(t * p.breezeFreq + p.breezePhase);
              const w2 = Math.sin(t * p.breezeFreq * 1.63 + p.breezePhase * 1.3);
              const windMag = (0.55 * w1 + 0.45 * w2) * amp * scaledH;
              vTmp3.copy(p.outDirW).applyQuaternion(qRoot);
              ax += vTmp3.x * p.breezeA * (0.4 + 0.6 * Math.abs(w1)) * amp * scaledH;
              az += vTmp3.z * p.breezeA * (0.4 + 0.6 * Math.abs(w1)) * amp * scaledH;
              // 切向微风
              ax += -vTmp3.z * p.breezeB * windMag;
              az += vTmp3.x * p.breezeB * windMag;
            }
            p.curr.x += vx + ax * subDtSq;
            p.curr.y += vy + ay * subDtSq;
            p.curr.z += vz + az * subDtSq;
          }

          // 记录进入 PBD 约束迭代前的预测位置，供终轮吸收隐式约束位移、杜绝果冻弹射注能。
          for (let i = 0; i < topoOrder.length; i++) {
            const p = particles[topoOrder[i]];
            p.preSolvePos.copy(p.curr);
          }

          // 2) 每子步 4 轮 PBD 约束迭代：严格骨长 + 横向布料 + 解析碰撞体 + 相对父段锥角兜底
          for (let iter = 0; iter < 4; iter++) {
            // a) 严格骨长锁定（自上而下，杜绝拉丝）
            for (let i = 0; i < topoOrder.length; i++) {
              const p = particles[topoOrder[i]];
              if (p.isRoot) continue;
              const par = particles[p.parentParticle];
              const dx = p.curr.x - par.curr.x;
              const dy = p.curr.y - par.curr.y;
              const dz = p.curr.z - par.curr.z;
              const dist = Math.hypot(dx, dy, dz);
              if (dist > 1e-6) {
                const s = p.restLen / dist;
                p.curr.x = par.curr.x + dx * s;
                p.curr.y = par.curr.y + dy * s;
                p.curr.z = par.curr.z + dz * s;
              } else {
                p.curr.copy(p.restWorldPos);
              }
            }

            // b) 横向裙摆柔性约束（允许轻压缩形成褶皱，更积极抵抗过度撕裂拉伸）
            for (let ei = 0; ei < lateralEdges.length; ei++) {
              const e = lateralEdges[ei];
              const pa = particles[e.a];
              const pb = particles[e.b];
              const scaledRestLen = e.restLen * wScale;
              const dx = pb.curr.x - pa.curr.x;
              const dy = pb.curr.y - pa.curr.y;
              const dz = pb.curr.z - pa.curr.z;
              const dist = Math.hypot(dx, dy, dz);
              if (dist < 1e-6 || scaledRestLen < 1e-6) continue;
              const ratio = dist / scaledRestLen;
              // 提高轻度压缩刚度（0.72），保留柔和褶皱同时去掉果冻感；拉伸 >1.0 更稳固防裂片。
              const st = ratio < 1 ? e.stiffness * (ratio < 0.82 ? 0.95 : 0.72) : e.stiffness * (ratio > 1.3 ? 1.4 : 1.0);
              const corr = ((dist - scaledRestLen) / dist) * Math.min(0.85, st);
              const wa = pa.isRoot ? 0 : 1;
              const wb = pb.isRoot ? 0 : 1;
              const wSum = wa + wb;
              if (wSum === 0) continue;
              const ka = wa / wSum;
              const kb = wb / wSum;
              pa.curr.x += dx * corr * ka;
              pa.curr.y += dy * corr * ka;
              pa.curr.z += dz * corr * ka;
              pb.curr.x -= dx * corr * kb;
              pb.curr.y -= dy * corr * kb;
              pb.curr.z -= dz * corr * kb;
            }

            // c) 解析碰撞体推离（头球 + 躯干 + 手臂/肩部 + 腿部，抗起帧弹跳）
            const colPad = scaledH * 0.001;
            for (let i = 0; i < topoOrder.length; i++) {
              const p = particles[topoOrder[i]];
              if (p.isRoot) continue;
              pushParticleColliders(p, wScale, colPad);
            }
            for (const i of drapeIndices) pushDrapeContacts(i, wScale, false);

            // d) 单节最大偏角锥兜底（相对父段当前弯曲方向作为锥轴，混入 15% 静息方向防过度卷曲；刘海严守不穿脸）
            for (let i = 0; i < topoOrder.length; i++) {
              const p = particles[topoOrder[i]];
              if (p.isRoot) continue;
              const par = particles[p.parentParticle];
              vTmp1.copy(p.curr).sub(par.curr);
              const len = vTmp1.length();
              if (len < 1e-6) {
                p.curr.copy(p.restWorldPos);
                continue;
              }
              vTmp1.divideScalar(len);
              if (p.category === "bangs") {
                // 禁止刘海朝头部中心反方向（-inwardLockDir）凹入脸颊/眼睛
                vTmp3.copy(p.inwardLockDir).applyQuaternion(qRoot);
                const dCur = vTmp1.dot(vTmp3);
                const dRest = p.restDirW.dot(vTmp3);
                if (dCur < dRest) {
                  vTmp1.addScaledVector(vTmp3, dRest - dCur).normalize();
                }
              }
              if (p.depth >= 2 && par.parentParticle >= 0) {
                const gp = particles[par.parentParticle];
                vTmp2.copy(par.curr).sub(gp.curr);
                if (vTmp2.lengthSq() > 1e-10 && par.restDirW.lengthSq() > 1e-10) {
                  vTmp2.normalize();
                  qTmp1.setFromUnitVectors(par.restDirW, vTmp2);
                  vTmp4.copy(p.restDirW).applyQuaternion(qTmp1).lerp(p.restDirW, 0.15);
                  if (vTmp4.lengthSq() > 1e-10) vTmp4.normalize();
                  else vTmp4.copy(p.restDirW);
                } else {
                  vTmp4.copy(p.restDirW);
                }
              } else {
                vTmp4.copy(p.restDirW);
              }
              const cosAng = T.MathUtils.clamp(vTmp1.dot(vTmp4), -1, 1);
              const ang = Math.acos(cosAng);
              if (ang > p.maxConeRad) {
                qTmp1.setFromUnitVectors(vTmp4, vTmp1);
                qTmp2.copy(qId).slerp(qTmp1, p.maxConeRad / ang);
                vTmp1.copy(vTmp4).applyQuaternion(qTmp2).normalize();
                if (p.category === "bangs") {
                  const dAfter = vTmp1.dot(vTmp3);
                  const dRest = p.restDirW.dot(vTmp3);
                  if (dAfter < dRest) {
                    vTmp1.addScaledVector(vTmp3, dRest - dAfter).normalize();
                  }
                }
                p.curr.copy(par.curr).addScaledVector(vTmp1, p.restLen);
              } else if (p.category === "bangs") {
                p.curr.copy(par.curr).addScaledVector(vTmp1, p.restLen);
              }
            }
          }

          // 锥角截断后补做一次收尾碰撞推离，防止 maxConeRad 把头发重新转回头球/手臂/躯干内。
          const finalColPad = scaledH * 0.001;
          for (let pass = 0; pass < 2; pass++) {
            for (let i = 0; i < topoOrder.length; i++) {
              const p = particles[topoOrder[i]];
              if (p.isRoot) continue;
              const par = particles[p.parentParticle];
              const dx = p.curr.x - par.curr.x;
              const dy = p.curr.y - par.curr.y;
              const dz = p.curr.z - par.curr.z;
              const dist = Math.hypot(dx, dy, dz);
              if (dist > 1e-6) {
                const s = p.restLen / dist;
                p.curr.x = par.curr.x + dx * s;
                p.curr.y = par.curr.y + dy * s;
                p.curr.z = par.curr.z + dz * s;
              }
              if (p.category === "hair" || p.category === "bangs" || drapeChains.has(p.chainId)) {
                pushParticleColliders(p, wScale, finalColPad);
              }
            }
            for (const i of drapeIndices) pushDrapeContacts(i, wScale, false);
          }

          // 终轮严格骨长锁定（自上而下，保证骨骼写入前零拉丝）
          for (let i = 0; i < topoOrder.length; i++) {
            const p = particles[topoOrder[i]];
            if (p.isRoot) continue;
            const par = particles[p.parentParticle];
            const dx = p.curr.x - par.curr.x;
            const dy = p.curr.y - par.curr.y;
            const dz = p.curr.z - par.curr.z;
            const dist = Math.hypot(dx, dy, dz);
            if (dist > 1e-6) {
              const s = p.restLen / dist;
              p.curr.x = par.curr.x + dx * s;
              p.curr.y = par.curr.y + dy * s;
              p.curr.z = par.curr.z + dz * s;
            }
          }

          // 吸收 PBD 约束强行改写的位置偏移，避免其转化为下一子步的假弹射速度。
          for (let i = 0; i < topoOrder.length; i++) {
            const p = particles[topoOrder[i]];
            if (p.isRoot) continue;
            const cx = p.curr.x - p.preSolvePos.x;
            const cy = p.curr.y - p.preSolvePos.y;
            const cz = p.curr.z - p.preSolvePos.z;
            const absXZ = p.category === "hair" || p.category === "bangs" ? 0.78 : 0.62;
            const absY = p.category === "hair" || p.category === "bangs" ? 0.9 : 0.8;
            p.prev.x += cx * absXZ;
            p.prev.y += cy * absY;
            p.prev.z += cz * absXZ;
          }
        }

        // 恢复 restWorldPos 为本帧最终目标并更新 prevRestWorldPos 供下一帧插值。
        for (let i = 0; i < topoOrder.length; i++) {
          const p = particles[topoOrder[i]];
          p.prevRestWorldPos.copy(p.targetRestWorldPos);
          p.restWorldPos.copy(p.targetRestWorldPos);
        }
      }
    }

    // 3) 自顶向下无覆写四元数回写（约束 #1：分叉父骨按子方向平均向量算一次，再逐级刷世界矩阵）
    let maxAngleRad = 0;
    let maxStretchErr = 0;
    let maxLegPen = 0;
    if (particles.length) {
      for (let i = 0; i < topoOrder.length; i++) {
        const p = particles[topoOrder[i]];
        if (p.isVirtualTip) continue;
        if (p.childParticles.length === 0) continue;
        const bone = bones[p.boneIndex];
        const parObj = bone.parent;
        if (parObj) {
          // 若中间跨过了被跳过的零权重 *錘 / *_Pivot 哑骨，先刷新其 matrixWorld 防父旋转丢失。
          if (
            p.parentParticle >= 0 &&
            parObj !== bones[particles[p.parentParticle].boneIndex]
          ) {
            const chainUp: T.Object3D[] = [];
            let cur: T.Object3D | null = parObj;
            const stopObj = bones[particles[p.parentParticle].boneIndex];
            while (cur && cur !== stopObj) {
              chainUp.push(cur);
              cur = cur.parent;
            }
            for (let k = chainUp.length - 1; k >= 0; k--) {
              const obj = chainUp[k];
              obj.updateMatrix();
              if (obj.parent) obj.matrixWorld.multiplyMatrices(obj.parent.matrixWorld, obj.matrix);
              else obj.matrixWorld.copy(obj.matrix);
            }
          }
          parObj.getWorldQuaternion(qLiveP);
        } else {
          qLiveP.identity();
        }

        // 计算未弯折时该骨指向子节点的基准世界方向（单子直取，分叉取所有子方向平均值）
        qTmp1.copy(qLiveP).multiply(p.baseLocalQuat);
        if (p.childParticles.length === 1) {
          const ch = particles[p.childParticles[0]];
          vTmp1.copy(ch.curr).sub(p.curr);
          if (vTmp1.lengthSq() > 1e-8) vTmp1.normalize();
          else continue;
          vTmp2.copy(p.restLocalDir).applyQuaternion(qTmp1).normalize();
        } else {
          // 多子分叉父骨（如一分多后发主干）：绝不循环覆写，取所有子分支方向均值。
          vTmp1.set(0, 0, 0);
          for (let ci = 0; ci < p.childParticles.length; ci++) {
            const ch = particles[p.childParticles[ci]];
            vTmp4.copy(ch.curr).sub(p.curr);
            if (vTmp4.lengthSq() > 1e-8) vTmp1.add(vTmp4.normalize());
          }
          if (vTmp1.lengthSq() < 1e-6) continue;
          vTmp1.normalize();
          vTmp2.copy(p.restLocalDir).applyQuaternion(qTmp1).normalize();
        }
        const cosD = T.MathUtils.clamp(vTmp2.dot(vTmp1), -1, 1);
        const ang = Math.acos(cosD);
        if (ang > 1e-5) {
          qTmp2.setFromUnitVectors(vTmp2, vTmp1);
          if (p.childParticles.length >= 2 && ang > 25 * DEG) {
            qTmp2.copy(qId).slerp(qTmp2, (25 * DEG) / ang);
          }
          qTmp3.copy(qTmp2).multiply(qTmp1);
          qTmp2.copy(qLiveP).invert().multiply(qTmp3);
          bone.quaternion.copy(qTmp2);
          if (ang > maxAngleRad) maxAngleRad = ang;
        } else {
          bone.quaternion.copy(p.baseLocalQuat);
        }
        bone.updateMatrix();
        if (parObj) bone.matrixWorld.multiplyMatrices(parObj.matrixWorld, bone.matrix);
        else bone.matrixWorld.copy(bone.matrix);
      }

      // 采样诊断误差（骨长最大拉伸 + 腿部胶囊最大穿插深度）
      for (let i = 0; i < topoOrder.length; i++) {
        const p = particles[topoOrder[i]];
        if (p.isRoot) continue;
        const par = particles[p.parentParticle];
        const err = Math.abs(p.curr.distanceTo(par.curr) - p.restLen);
        if (err > maxStretchErr) maxStretchErr = err;
        if (p.category === "cloth" || p.category === "tail" || p.category === "hanging") {
          for (let li = 0; li < legColliders.length; li++) {
            const lc = legColliders[li];
            const effR = Math.max(0, Math.min(lc.radius * wScale, p.restLegDist[li] * wScale - scaledH * 0.001));
            if (effR <= 1e-5) continue;
            const dSq = pointToSegDistSq(p.curr.x, p.curr.y, p.curr.z, lc.worldA.x, lc.worldA.y, lc.worldA.z, lc.worldB.x, lc.worldB.y, lc.worldB.z);
            const pen = effR - Math.sqrt(dSq);
            if (pen > maxLegPen) maxLegPen = pen;
          }
        }
      }
    }

    // 4) 胸部短链：柔和弹性阻尼角度弹簧（响应呼吸、微晃、自转拖尾与急停冲击）
    if (chestGroups.length) {
      const maxAcc = scaledH * 6.0;
      const chestOmega = rawSpinOmega;
      let spinAlpha = 0;
      let dSpeed = 0;
      if (dt > 0) {
        const omegaFilt = T.MathUtils.lerp(
          prevChestOmega,
          chestOmega,
          1 - Math.exp(-dt * 18),
        );
        spinAlpha = T.MathUtils.clamp((omegaFilt - prevChestOmega) / dt, -24, 24);
        const absFilt = Math.abs(omegaFilt);
        dSpeed = T.MathUtils.clamp((absFilt - prevChestAbsOmega) / dt, -18, 18);
        prevChestOmega = omegaFilt;
        prevChestAbsOmega = absFilt;
      }
      const impulseDt = subDt * 60;
      for (const cg of chestGroups) {
        let targetA = 0;
        let targetB = 0;
        if (dt > 0) {
          bones[cg.driverBone].getWorldPosition(vDrvPos);
          root.worldToLocal(vDrvPos);
          if (!cg.hasPrev) {
            cg.prevPos.copy(vDrvPos);
            cg.prevVel.set(0, 0, 0);
            cg.hasPrev = true;
            vLinAcc.set(0, 0, 0);
          } else {
            vLinVel.copy(vDrvPos).sub(cg.prevPos).divideScalar(dt);
            vLinAcc.copy(vLinVel).sub(cg.prevVel).divideScalar(dt);
            const al = vLinAcc.length();
            if (al > maxAcc) vLinAcc.multiplyScalar(maxAcc / al);
            cg.prevPos.copy(vDrvPos);
            cg.prevVel.copy(vLinVel);
          }
          const scaledGain = cg.linGain / wScale;
          targetA = T.MathUtils.clamp(
            cg.weightSag +
              vLinAcc.y * scaledGain * cg.weightGain * amp * 0.09 +
              breathSlope * 0.11 * amp * cg.swingScale * cg.weightGain +
              iy * 0.24 * cg.swingScale * cg.weightGain,
            cg.minA,
            cg.maxA,
          );
          targetB = T.MathUtils.clamp(
            -vLinAcc.x * scaledGain * amp * 0.09 -
              swayVal * 0.055 * amp * cg.swingScale -
              chestOmega * 0.032 * cg.swingScale,
            cg.minB,
            cg.maxB,
          );
          if (!Number.isFinite(targetA)) targetA = 0;
          if (!Number.isFinite(targetB)) targetB = 0;
        }
        const n0 = cg.nodes[0];
        if (dt > 0) {
          for (let s = 0; s < subSteps; s++) {
            const damp = Math.exp(-cg.damping * subDt);
            n0.velB += -spinAlpha * 0.022 * cg.swingScale * impulseDt;
            // 双向竖直惯性：起转微抬（-velA）、急停微沉并回弹（+velA），加上下拖拽冲量 iy，杜绝单边钉死在 maxA。
            n0.velA +=
              (-dSpeed * 0.022 * cg.swingScale +
                iy * 1.45 * cg.swingScale * cg.weightGain) *
              impulseDt;
            n0.velA = (n0.velA + cg.stiffness * (targetA - n0.angA) * subDt) * damp;
            n0.velB = (n0.velB + cg.stiffness * (targetB - n0.angB) * subDt) * damp;
            n0.angA = T.MathUtils.clamp(n0.angA + n0.velA * subDt, cg.minA, cg.maxA);
            n0.angB = T.MathUtils.clamp(n0.angB + n0.velB * subDt, cg.minB, cg.maxB);
          }
          if (!Number.isFinite(n0.angA) || !Number.isFinite(n0.angB)) {
            n0.angA = 0;
            n0.angB = 0;
            n0.velA = 0;
            n0.velB = 0;
          }
        }
        for (let ni = 0; ni < cg.nodes.length; ni++) {
          const n = cg.nodes[ni];
          n.angA = n0.angA;
          n.angB = n0.angB;
          n.velA = n0.velA;
          n.velB = n0.velB;
          qSwingA.setFromAxisAngle(n.axisA, n.angA);
          qSwingB.setFromAxisAngle(n.axisB, n.angB);
          rests[n.index].bone.quaternion.multiply(qSwingA).multiply(qSwingB);
        }
      }
      // 同步 grant 驱动的子胸骨（覆盖而非叠加，避免与 solveGrants 双倍旋转）。
      for (let k = 0; k < chestGrantOrder.length; k++) {
        const gi = chestGrantOrder[k];
        const r = rests[gi];
        const g = r.grant!;
        const pr = rests[g.parentIndex];
        if (g.affectRotation) {
          qEyeInv.copy(pr.quat).invert();
          qParentDelta.copy(pr.bone.quaternion).multiply(qEyeInv);
          scaleQuat(qParentDelta, g.ratio, qScaled);
          r.bone.quaternion.copy(qScaled).multiply(r.quat);
        }
      }
    }

    springSummary.maxAngleDeg = (maxAngleRad * 180) / Math.PI;
    springSummary.maxVel = maxVel;
    springSummary.maxStretchErr = maxStretchErr;
    springSummary.maxLegPen = maxLegPen;
  }

  function applyDelta(index: number | undefined, pitch: number, yaw: number, roll: number) {
    if (index === undefined) return;
    const r = rests[index];
    euler.set(pitch, yaw, roll, "YXZ");
    qModel.setFromEuler(euler);
    qInvP.copy(r.parentRestWorldQuat).invert();
    qLocal.copy(qInvP).multiply(qModel).multiply(r.parentRestWorldQuat);
    r.bone.quaternion.copy(qLocal).multiply(r.quat);
  }

  function restoreBones() {
    for (const i of touchedList) {
      const r = rests[i];
      r.bone.quaternion.copy(r.quat);
      r.bone.position.copy(r.pos);
    }
  }

  function solveGrants() {
    for (const i of grantOrder) {
      const r = rests[i];
      const g = r.grant!;
      const pr = rests[g.parentIndex];
      if (g.affectRotation) {
        qEyeInv.copy(pr.quat).invert();
        qParentDelta.copy(pr.bone.quaternion).multiply(qEyeInv);
        scaleQuat(qParentDelta, g.ratio, qScaled);
        r.bone.quaternion.premultiply(qScaled);
      }
      if (g.affectPosition) {
        vDelta.copy(pr.bone.position).sub(pr.pos);
        r.bone.position.addScaledVector(vDelta, g.ratio);
      }
    }
  }

  let activePhysCfg: PhysicsConfig = defaultPhysicsConfig();
  const applyPhysicsConfig = (cfg: PhysicsConfig) => {
    activePhysCfg = sanitizePhysicsConfig(cfg);
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const feel = resolveFeel(activePhysCfg, p.category, p.chainKey);
      const swingFreqScale = T.MathUtils.lerp(
        1.32,
        0.72,
        T.MathUtils.clamp((feel.swing - 0.2) / 1.8, 0, 1),
      );
      const freq = p.baseFreq * feel.snappy * swingFreqScale;
      const zeta = T.MathUtils.lerp(0.24, 1.05, feel.steady);
      p.freq = freq;
      p.damp = 2 * zeta * freq + p.baseRd * 1.1;
      p.maxConeRad = p.baseMaxConeRad * T.MathUtils.clamp(feel.swing, 0.25, 1.85);
      p.gravityScale = p.baseGravityScale * feel.weight;
      p.breezeA = p.baseBreezeA * feel.breeze;
      p.breezeB = p.baseBreezeB * feel.breeze;
    }
    for (let ei = 0; ei < lateralEdges.length; ei++) {
      const e = lateralEdges[ei];
      const pa = particles[e.a];
      const pb = particles[e.b];
      const fa = resolveFeel(activePhysCfg, pa.category, pa.chainKey);
      const fb = resolveFeel(activePhysCfg, pb.category, pb.chainKey);
      const linkMul = 0.5 * (fa.link + fb.link);
      e.stiffness = T.MathUtils.clamp(e.baseStiffness * linkMul, 0, 0.92);
    }
    for (const cg of chestGroups) {
      const feel = resolveFeel(activePhysCfg, "chest", cg.chainKey);
      const swingSoft = T.MathUtils.lerp(
        1.22,
        0.65,
        T.MathUtils.clamp((feel.swing - 0.2) / 1.8, 0, 1),
      );
      const freqC = Math.sqrt(cg.baseStiffness) * feel.snappy * swingSoft;
      const zetaC = T.MathUtils.lerp(0.1, 0.92, feel.steady);
      cg.stiffness = freqC * freqC;
      cg.damping = 2 * zetaC * freqC + cg.baseRd * 0.9 * feel.steady;
      cg.linGain = cg.baseLinGain * feel.swing;
      cg.swingScale = feel.swing;
      const maxADeg = T.MathUtils.clamp(7.5 * feel.swing, 2.0, 16.0);
      const maxBDeg = T.MathUtils.clamp(6.5 * feel.swing, 1.8, 14.0);
      cg.minA = -maxADeg * DEG;
      cg.maxA = maxADeg * DEG;
      cg.minB = -maxBDeg * DEG;
      cg.maxB = maxBDeg * DEG;
      // 胸部下垂重量：转为克制且限幅的静态微垂角（+angA 朝下）与垂感惯性增益。
      cg.weightSag = T.MathUtils.clamp((feel.weight - 1.0) * 0.036, -0.03, 0.052);
      cg.weightGain = T.MathUtils.lerp(
        0.72,
        1.38,
        T.MathUtils.clamp(feel.weight * 0.5, 0, 1),
      );
    }
  };
  applyPhysicsConfig(activePhysCfg);

  const metaByKey = new Map(chainMeta.map((m) => [m.key, m]));
  const getPhysicsParts = (): PhysicsPartInfo => {
    const counts = new Map<PhysicsCategory, number>();
    for (const m of chainMeta) counts.set(m.category, (counts.get(m.category) ?? 0) + 1);
    return {
      categories: CATEGORY_ORDER.filter((id) => (counts.get(id) ?? 0) > 0).map((id) => ({
        id,
        count: counts.get(id)!,
      })),
      chains: chainMeta.map((m) => ({ ...m })),
    };
  };
  const pickPhysicsBone = (boneIndex: number): PickedPhysicsPart | null => {
    if (boneIndex < 0 || boneIndex >= bones.length) return null;
    const pIdx = boneToParticle[boneIndex];
    if (pIdx >= 0) {
      const p = particles[pIdx];
      const meta = metaByKey.get(p.chainKey);
      return {
        category: p.category,
        chainKey: p.chainKey,
        label: meta?.label ?? chainDisplayLabel(p.chainKey, p.category),
        rawName: meta?.rawName ?? p.chainKey,
      };
    }
    const ch = chestBoneToGroup.get(boneIndex);
    if (ch) {
      return {
        category: "chest",
        chainKey: ch.chainKey,
        label: ch.label,
        rawName: ch.rawName,
      };
    }
    return null;
  };
  const getChainBoneIndices = (chainKey: string): number[] => {
    const out: number[] = [];
    if (!chainKey) return out;
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      if (p.boneIndex >= 0 && p.chainKey === chainKey) out.push(p.boneIndex);
    }
    for (const [bi, info] of chestBoneToGroup.entries()) {
      if (info.chainKey === chainKey) out.push(bi);
    }
    return [...new Set(out)];
  };
  const getCategoryBoneIndices = (category: PhysicsCategory): number[] => {
    const out: number[] = [];
    if (category === "chest") {
      for (const bi of chestBoneToGroup.keys()) out.push(bi);
      return out;
    }
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      if (p.boneIndex >= 0 && p.category === category) out.push(p.boneIndex);
    }
    return [...new Set(out)];
  };

  function resetSecondary() {
    clearSecondary();
    for (let i = 0; i < topoOrder.length; i++) {
      const p = particles[topoOrder[i]];
      if (!p.isVirtualTip) bones[p.boneIndex].quaternion.copy(p.baseLocalQuat);
      p.curr.copy(p.restWorldPos);
      p.prev.copy(p.restWorldPos);
      p.prevRestWorldPos.copy(p.restWorldPos);
      p.targetRestWorldPos.copy(p.restWorldPos);
      p.preSolvePos.copy(p.restWorldPos);
    }
    for (const cg of chestGroups) {
      for (const n of cg.nodes) rests[n.index].bone.quaternion.copy(rests[n.index].quat);
    }
  }

  function resetPose() {
    restoreBones();
    clearSecondary();
    morphs.setAutoBlink(0);
    morphs.apply();
    elapsed = 0;
    smoothYaw = 0;
    smoothPitch = 0;
    smoothEyeYaw = 0;
    smoothEyePitch = 0;
    active = false;
  }

  return {
    bones: bones.length,
    expressions: morphs.expressions,
    panels: morphs.panels,
    rigSummary: {
      spine: rig.upperBody !== undefined || rig.upperBody2 !== undefined,
      head: rig.neck !== undefined || rig.head !== undefined,
      eyes:
        rig.eyes !== undefined ||
        (rig.leftEye !== undefined && rig.rightEye !== undefined),
      shoulders: rig.leftShoulder !== undefined && rig.rightShoulder !== undefined,
      arms: rig.leftArm !== undefined && rig.rightArm !== undefined,
      grants: grantOrder.length,
      blink: morphs.hasBlink,
    },
    get isActive() {
      return active;
    },
    setCombo(weights, scale) {
      morphs.setCombo(weights, scale);
      morphs.apply();
    },
    set(index, amount) {
      morphs.setManual(index, amount);
      morphs.apply();
    },
    setPointer(nx, ny, on) {
      ptrX = T.MathUtils.clamp(nx, -1, 1);
      ptrY = T.MathUtils.clamp(ny, -1, 1);
      ptrActive = on;
    },
    addImpulse(dx, dy) {
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
      impX = T.MathUtils.clamp(impX + dx, -1.8, 1.8);
      impY = T.MathUtils.clamp(impY + dy, -1.8, 1.8);
    },
    setSpinOmega(omega) {
      rawSpinOmega = Number.isFinite(omega) ? T.MathUtils.clamp(omega, -10, 10) : 0;
    },
    setSpinActive(on) {
      spinActive = !!on;
    },
    setTime(seconds) {
      elapsed = Math.max(0, seconds);
      verletReady = false;
      hasPrevRoot = false;
      prevChestOmega = 0;
      prevChestAbsOmega = 0;
      for (const cg of chestGroups) cg.hasPrev = false;
    },
    resetSecondary,
    resetPose,
    update(dt, opts, camera, root) {
      // 钳制单帧步长 <= 0.033s，防止切后台回来或卡顿引发大幅跃变/炸模。
      const clampedDt = T.MathUtils.clamp(dt, 0, 0.033);
      if (!opts.idle && !opts.standPose && !drapeIndices.length) {
        if (active) {
          resetPose();
          root.updateMatrixWorld(true);
          return true;
        }
        return false;
      }

      active = true;
      const move = opts.idle;
      if (move) elapsed += clampedDt;
      const amp = move ? T.MathUtils.clamp(opts.strength, 0, 1.5) : 0;
      const t = elapsed;

      // 非对称 4s 呼吸波形 + 滞后相位肩部驱动 + 错开周期躯干微晃（提供真实次级惯性激励）。
      const breath = breathWave(t, 0);
      const breathShoulder = breathWave(t, 0.28);
      const breathSlope =
        clampedDt > 0 ? (breath - breathWave(t - 0.033, 0)) / 0.033 : 0;
      const breathMod = 1 + 0.08 * Math.sin(t * 0.62);
      const bLift = breath * breathMod;
      const sway = Math.sin(t * 0.92) * 0.72 + Math.sin(t * 0.54) * 0.28;
      const swaySlow = Math.sin(t * 0.41);
      const headTurn = Math.sin(t * 0.56 + 0.9) * 0.65 + Math.sin(t * 1.13) * 0.35;
      const headTilt = Math.sin(t * 0.49 + 2.1);
      const headNod = Math.sin(t * 0.82 + 0.3);

      // 拖动旋转及惯性滑行期间平滑衰减 ptrActive 视线跟随，避免 facingWeight 变化引起自动点头。
      const suppressLook = spinActive || Math.abs(rawSpinOmega) > 0.05;
      const fadeAlpha = clampedDt === 0 ? 1 : 1 - Math.exp(-clampedDt * (suppressLook ? 14 : 6));
      lookPtrFade = T.MathUtils.lerp(lookPtrFade, suppressLook ? 0 : 1, fadeAlpha);

      // 视线跟随：相机在背面时平滑回正，避免头部反向拧转。
      let targetYaw = 0;
      let targetPitch = 0;
      let targetEyeYaw = 0;
      let targetEyePitch = 0;
      if (opts.lookAt && amp > 0.01) {
        camera.getWorldPosition(vCam);
        root.getWorldPosition(vRootPos);
        root.getWorldQuaternion(qRoot).invert();
        vCam.sub(vRootPos).applyQuaternion(qRoot);
        const horiz = Math.hypot(vCam.x, vCam.z) || 1;
        const frontDot = vCam.z / horiz;
        const facingWeight = T.MathUtils.smoothstep(frontDot, -0.35, 0.45);
        if (ptrActive) {
          targetYaw = ptrX * 0.3 * facingWeight * lookPtrFade;
          targetPitch = -ptrY * 0.19 * facingWeight * lookPtrFade;
          targetEyeYaw = ptrX * 0.14 * facingWeight * amp * lookPtrFade;
          targetEyePitch = -ptrY * 0.095 * facingWeight * amp * lookPtrFade;
        } else {
          const driftX = Math.sin(t * 0.41 + 0.5) * 0.045;
          const driftY = Math.sin(t * 0.31 + 1.8) * 0.025;
          targetEyeYaw = driftX * facingWeight * amp;
          targetEyePitch = driftY * facingWeight * amp;
        }
      }
      const headAlpha = clampedDt === 0 ? 1 : 1 - Math.exp(-clampedDt * 6);
      const eyeAlpha = clampedDt === 0 ? 1 : 1 - Math.exp(-clampedDt * 14);
      smoothYaw = T.MathUtils.lerp(smoothYaw, targetYaw, headAlpha);
      smoothPitch = T.MathUtils.lerp(smoothPitch, targetPitch, headAlpha);
      smoothEyeYaw = T.MathUtils.lerp(smoothEyeYaw, targetEyeYaw, eyeAlpha);
      smoothEyePitch = T.MathUtils.lerp(smoothEyePitch, targetEyePitch, eyeAlpha);

      restoreBones();

      const hasSpine2 = rig.upperBody2 !== undefined;
      const spinePitch = -0.056 * bLift * amp;
      const spineRoll = 0.032 * sway * amp;
      const spineYaw = 0.028 * swaySlow * amp;

      applyDelta(
        rig.upperBody,
        spinePitch * (hasSpine2 ? 0.42 : 1),
        spineYaw * 0.55,
        spineRoll * (hasSpine2 ? 0.55 : 1),
      );
      if (rig.upperBody3 !== undefined) {
        applyDelta(
          rig.upperBody3,
          spinePitch * 0.24,
          spineYaw * 0.2,
          spineRoll * 0.22,
        );
      }
      if (hasSpine2) {
        applyDelta(
          rig.upperBody2,
          spinePitch * 0.68,
          spineYaw * 0.45,
          spineRoll * 0.45,
        );
      }

      // 滞后双肩抬沉（约 2.75°）+ 手臂反向稳态（净值 >= 0 外偏，绝不压向裙摆）；站立姿态下自然垂臂并微屈肘。
      const shoulderLift = 0.048 * breathShoulder * breathMod * amp;
      applyDelta(rig.leftShoulder, 0, 0, shoulderLift);
      applyDelta(rig.rightShoulder, 0, 0, -shoulderLift);
      const armCounter = 0.02 * breathShoulder * breathMod * amp;
      const standL = opts.standPose ? leftDrop : 0;
      const standR = opts.standPose ? rightDrop : 0;
      const elbowBend = opts.standPose ? 0.1 : 0;
      applyDelta(
        rig.leftArm,
        0.012 * sway * amp + (opts.standPose ? -0.03 : 0),
        0,
        -standL - armCounter,
      );
      applyDelta(
        rig.rightArm,
        -0.012 * sway * amp + (opts.standPose ? -0.03 : 0),
        0,
        standR + armCounter,
      );
      applyDelta(rig.leftElbow, -elbowBend, 0, 0);
      applyDelta(rig.rightElbow, -elbowBend, 0, 0);

      if (hangingRoots.length) {
        root.updateMatrixWorld(true);
        root.getWorldQuaternion(qRootInv).invert();
        for (const hr of hangingRoots) {
          const r = rests[hr.index];
          bones[hr.parentIndex].getWorldQuaternion(qLiveP).premultiply(qRootInv);
          qInvRestP.copy(hr.restParentWorldQuat).invert();
          qParentDelta.copy(qLiveP).multiply(qInvRestP).invert();
          qScaled.identity().slerp(qParentDelta, hr.weight);
          qLocal.copy(qInvRestP).multiply(qScaled).multiply(hr.restParentWorldQuat);
          r.bone.quaternion.copy(qLocal).multiply(r.quat);
        }
      }

      const neckYaw = (0.024 * headTurn + smoothYaw * 0.4) * amp;
      const neckPitch = (0.028 * bLift + 0.012 * headNod + smoothPitch * 0.4) * amp;
      const neckRoll = (-0.028 * sway + 0.014 * headTilt) * amp;
      applyDelta(rig.neck, neckPitch, neckYaw, neckRoll);

      const headYaw = (0.032 * headTurn + smoothYaw * 0.6) * amp;
      const headPitch = (0.024 * bLift + 0.016 * headNod + smoothPitch * 0.6) * amp;
      const headRoll = (0.028 * headTilt - 0.012 * sway) * amp;
      applyDelta(rig.head, headPitch, headYaw, headRoll);

      const eyePitch = T.MathUtils.clamp(smoothEyePitch - headPitch * 0.15, -0.14, 0.14);
      const eyeYaw = T.MathUtils.clamp(smoothEyeYaw, -0.2, 0.2);
      if (rig.eyes !== undefined && (rig.leftEyeDrivenByGrant || rig.rightEyeDrivenByGrant)) {
        applyDelta(rig.eyes, eyePitch, eyeYaw, 0);
      } else {
        applyDelta(rig.leftEye, eyePitch, eyeYaw, 0);
        applyDelta(rig.rightEye, eyePitch, eyeYaw, 0);
      }

      solveGrants();

      if (particles.length || chestGroups.length) {
        if (move) {
          root.updateMatrixWorld(true);
          stepVerletAndChest(clampedDt, t, amp, breathSlope, sway, camera, root);
        } else {
          clearSecondary();
          if (drapeIndices.length) {
            root.updateMatrixWorld(true);
            stepVerletAndChest(0, t, 0, 0, 0, camera, root);
          }
        }
      }

      morphs.setAutoBlink(move && opts.blink ? evalBlink(t) : 0);
      morphs.apply();

      root.updateMatrixWorld(true);
      return true;
    },
    getHeadBasis(outCenter, outForward) {
      if (rig.leftEye === undefined || rig.rightEye === undefined) return null;
      bones[rig.leftEye].getWorldPosition(vL);
      bones[rig.rightEye].getWorldPosition(vR);
      const span = vL.distanceTo(vR);
      if (!(span > 0.005 && span < 0.7)) return null;
      outCenter.copy(vL).add(vR).multiplyScalar(0.5);
      if (rig.head !== undefined) {
        bones[rig.head].getWorldQuaternion(qHead);
        outForward.copy(headLocalFwd).applyQuaternion(qHead).normalize();
        const up = vL.copy(headLocalUp).applyQuaternion(qHead).normalize();
        outCenter.addScaledVector(up, 0.22 * span);
        outCenter.addScaledVector(outForward, -0.68 * span);
      } else {
        outForward.set(0, 0, 1);
      }
      return { span };
    },
    getSpringSummary() {
      let maxDrapePen = 0;
      if (verletReady) {
        for (const i of drapeIndices) {
          maxDrapePen = Math.max(maxDrapePen, pushDrapeContacts(i, lastWScale, false, true));
        }
      }
      return {
        chest: [...springSummary.chest],
        bangs: [...springSummary.bangs],
        hair: [...springSummary.hair],
        cloth: [...springSummary.cloth],
        tail: [...springSummary.tail],
        hanging: [...springSummary.hanging],
        skipped: [...springSummary.skipped],
        maxAngleDeg: springSummary.maxAngleDeg,
        maxVel: springSummary.maxVel,
        verletParticles: springSummary.verletParticles,
        lateralNative: springSummary.lateralNative,
        lateralGeo: springSummary.lateralGeo,
        maxStretchErr: springSummary.maxStretchErr,
        maxLegPen: springSummary.maxLegPen,
        drapeHair: springSummary.drapeHair,
        drapeTrim: springSummary.drapeTrim,
        maxDrapePen,
        colliders: { ...springSummary.colliders },
      };
    },
    getPhysicsParts,
    pickPhysicsBone,
    getChainBoneIndices,
    getCategoryBoneIndices,
    setPhysicsConfig: applyPhysicsConfig,
    getPhysicsConfig() {
      return sanitizePhysicsConfig(activePhysCfg);
    },
    dispose() {
      morphs.dispose();
    },
  };
}
