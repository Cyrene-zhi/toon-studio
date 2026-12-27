import * as T from "three";
import { fitTurnRig, type TurnRig, type TurnPose } from "./characterTurn";
import { ActionController } from "./actionController";
import { influence } from "./actionPresets";
import { buildArmActions } from "./armIK";
import { resolvePresetWeights } from "./morphLabel";
import { buildShoulderEnvelope } from "./shoulderEnvelope";
import { RearHair } from "./rearHair";
import { foreRest, relaxedHands, upperRest } from "./relaxedHands";
import { SkirtEnvelope } from "./skirtEnvelope";
import type {
  GroupMorph,
  MaterialMorph,
  Pmd,
  Pmx,
  PmxBoneInfo,
  VertexMorph,
} from "@noname0310/mmd-parser";
import {
  DEFAULT_WIND,
  sanitizeWindConfig,
  CATEGORY_ORDER,
  DEFAULT_CATEGORY_FEEL,
  chainDisplayLabel,
  defaultPhysicsConfig,
  resolveFeel,
  sanitizePhysicsConfig,
  type PhysicsCategory,
  type PhysicsConfig,
  type PhysicsPartInfo,
  type PickedPhysicsPart,
} from "./physicsConfig";
import type { WindConfig } from "./types";
import { WindField, WIND_EPS, WindRelease, windDirection } from "./windField";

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
  chainArcLen: number; // 原模型尺度，不随逐帧重算的 restLen 重复缩放
  windSens: number;
  windPhase: number;
  flutter: number;
  windAmount: number;
  windCone: number;
  fabricGain: number;
  category: VerletCategory;
  depth: number;
  u: number; // normalized [0, 1] from root to tip
  isRoot: boolean;
  isVirtualTip: boolean;
  isLowerSkirt: boolean;
  isArmRibbon: boolean;
  armSide?: number;
  isEarHair: boolean;
  layerSplay: number;
  coRotate: number;
  orbit: number;
  fanOut: number;
  longHair: number;
  thigh?: CapsuleCollider;
  ribbonRadius: number;
  baseZeta: number;
  yawRate: number;
  lagTime: number;
  follow: number;
  localBend: number;
  verticalDrag: number;
  drapeScale: number;
  waveScale: number;
  spread: number;
  wavePhase: number;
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
  particleResets: number;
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
  turnPose?: TurnPose;
  runActions?: boolean;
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
  unsafePresetIndices: ReadonlySet<number>;
  setCombo: (weights: { index: number; weight: number }[], scale: number) => void;
  setManual: (index: number, amount: number) => void;
  setAction: (wave: number, think: number, fold: number) => void;
  setAutoBlink: (amount: number) => void;
  apply: () => void;
  reset: () => void;
  dispose: () => void;
};

export type MmdMotionController = {
  readonly turnRig?: TurnRig;
  readonly action?: ActionController;
  readonly bones: number;
  readonly expressions: string[];
  readonly panels: number[];
  readonly unsafePresetIndices: ReadonlySet<number>;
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
  setManualEyeGaze(yaw:number,pitch:number):void;
  clearManualEyeGaze():void;
  readonly gazePending:boolean;
  stepPausedGaze(dt:number,root:T.Object3D):void;
  getEyePositions(left:T.Vector3,right:T.Vector3):boolean;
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
  setWindConfig: (cfg: WindConfig) => void;
  getWindConfig: () => WindConfig;
  readonly windReleasing: boolean;
  visitCollisionShapes(sink: {
    capsule(a:T.Vector3,b:T.Vector3,r:number):void;
    ring(x:number,y:number,z:number,r:number):void;
  }):void;
  readonly simulationTime: number;
  readonly windHeight: number;
  dispose: () => void;
};

const EYE_MORPH_RE =
  /まばたき|ウィンク|ｳｨﾝｸ|笑い|なごみ|じと目|ジト目|瞳小|びっくり|驚かす|悲しむ|怒り目|ｷﾘｯ|喜び|慈愛|blink|wink|eye ?close/i;
const LASH_MAT_RE = /jie|睫|まつ|lash/i;
const FACE_MAT_RE = /face|颜|顏|顔|skin|肌/i;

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

  // 检测“笑眼上抬但睫毛却被大幅下拽”的原模异常形态键，避免统一预设将其半权重叠加撕出黑块。
  const unsafePresetIndices = new Set<number>();
  const indexAttr = geo.getIndex();
  if (indexAttr && geo.groups.length && mats.length) {
    const vertRole = new Uint8Array(attr.count); // 1=face, 2=lash
    for (const g of geo.groups) {
      const matName = mats[g.materialIndex ?? 0]?.name ?? "";
      const role = LASH_MAT_RE.test(matName)
        ? 2
        : FACE_MAT_RE.test(matName)
          ? 1
          : 0;
      if (!role) continue;
      const end = Math.min(indexAttr.count, g.start + g.count);
      for (let k = g.start; k < end; k++) {
        const vi = indexAttr.getX(k);
        if (vi < attr.count && role > vertRole[vi]) vertRole[vi] = role;
      }
    }
    const lashDns: number[] = [];
    for (let ei = 0; ei < entries.length; ei++) {
      const entry = entries[ei];
      if (!entry.isEye || !entry.verts.length) continue;
      let skinDn = 0;
      let skinUp = 0;
      let lashDn = 0;
      for (let k = 0; k < entry.verts.length; k++) {
        const v = entry.verts[k];
        const role = vertRole[v.index];
        if (role === 1) {
          if (-v.dy > skinDn) skinDn = -v.dy;
          if (v.dy > skinUp) skinUp = v.dy;
        } else if (role === 2 && -v.dy > lashDn) {
          lashDn = -v.dy;
        }
      }
      if (!(skinDn > 1e-4) || lashDn < skinDn * 1.7 || skinUp < skinDn * 0.55)
        continue;
      lashDns.length = 0;
      const minDn = skinDn * 0.1;
      for (let k = 0; k < entry.verts.length; k++) {
        const v = entry.verts[k];
        if (vertRole[v.index] === 2 && -v.dy > minDn) lashDns.push(-v.dy);
      }
      if (lashDns.length < 20) continue;
      lashDns.sort((a, b) => a - b);
      const lashP90 = lashDns[Math.floor(lashDns.length * 0.9)];
      if (lashP90 / skinDn >= 1.32) unsafePresetIndices.add(ei);
    }
  }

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

  const names = entries.map((e) => e.name);
  const acting = ["gentle", "confused", "angry"].map((id) =>
    resolvePresetWeights(names, id, unsafePresetIndices),
  );
  const expressionMix = [0, 0, 0];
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
    if (!manualCombo.length && manualIndex < 0) {
      for (let k = 0; k < acting.length; k++) {
        const amount = expressionMix[k];
        if (amount < 1e-4) continue;
        for (const { index, weight } of acting[k]) {
          const shade = entries[index].isEye ? 1 - blinkAmount : 1;
          activeWeights.set(
            index,
            Math.min(1, (activeWeights.get(index) ?? 0) + weight * amount * shade),
          );
        }
      }
    }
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
    unsafePresetIndices,
    setCombo(weights, scale) {
      manualCombo = weights;
      comboScale = T.MathUtils.clamp(scale, 0, 1.5);
    },
    setManual(index, amount) {
      manualIndex = index;
      manualAmount = amount;
    },
    setAction(wave, think, fold) {
      expressionMix[0] = wave * 0.8;
      expressionMix[1] = think * 0.53;
      expressionMix[2] = fold * 0.33;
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

function findBone(bones: T.Bone[], patterns: RegExp[], boneNames?: string[]) {
  for (const re of patterns) {
    const idx = bones.findIndex((b, i) => re.test(normName(boneNames ? boneNames[i] : b.name)));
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
  boneNames?: string[],
): MmdMotionController {
  const bName = (i: number) => boneNames?.[i] ?? bones[i].name;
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
    upperBody: findBone(bones, [/^上半身$/, /^upperbody$/, /^spine$/], boneNames),
    upperBody2: findBone(bones, [/^上半身2$/, /^upperbody2$/, /^chest$/], boneNames),
    upperBody3: findBone(bones, [/^上半身3$/, /^upperbody3$/], boneNames),
    neck: findBone(bones, [/^首$/, /^neck$/], boneNames),
    head: findBone(bones, [/^頭$/, /^头$/, /^head$/], boneNames),
    eyes: findBone(bones, [/^両目$/, /^双目$/, /^双眼$/, /^botheyes$/, /^eyes$/], boneNames),
    leftEye: findBone(bones, [/^左目$/, /^左眼$/, /^lefteye$/, /^eyel$/], boneNames),
    rightEye: findBone(bones, [/^右目$/, /^右眼$/, /^righteye$/, /^eyer$/], boneNames),
    leftShoulder: findBone(bones, [/^左肩$/, /^leftshoulder$/, /^shoulderl$/], boneNames),
    rightShoulder: findBone(bones, [/^右肩$/, /^rightshoulder$/, /^shoulderr$/], boneNames),
    leftArm: findBone(bones, [/^左腕$/, /^leftarm$/, /^upperarml$/], boneNames),
    rightArm: findBone(bones, [/^右腕$/, /^rightarm$/, /^upperarmr$/], boneNames),
    leftElbow: findBone(bones, [/^左ひじ$/, /^左肘$/, /^leftelbow$/, /^lowerarml$/], boneNames),
    rightElbow: findBone(bones, [/^右ひじ$/, /^右肘$/, /^rightelbow$/, /^lowerarmr$/], boneNames),
    leftWrist: findBone(bones, [/^左手首$/, /^leftwrist$/, /^handl$/], boneNames),
    rightWrist: findBone(bones, [/^右手首$/, /^rightwrist$/, /^handr$/], boneNames),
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
  bones.forEach((b, i) => {
    if (/足首|ankle|foot/i.test(normName(bName(i)))) {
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
  bones.forEach((_, i) => {
    if (nonBodyRe.test(bName(i))) markSubtree(i, nonBodyBones);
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
    const targetDeg = 71;
    const curDeg = (curDown * 180) / Math.PI;
    if (curDeg >= targetDeg) return 0;
    const upperLen = pa.distanceTo(pe);
    if (upperLen < 1e-6) return 0;
    const lowerLen =
      wristIdx !== undefined
        ? pe.distanceTo(bones[wristIdx].getWorldPosition(vTmpB))
        : upperLen * 1.05;
    const armLen = upperLen + lowerLen;
    const minY = pa.y - armLen * 1.05;
    const maxY = pa.y - bodyH * 0.14;
    const zBand = bodyH * 0.085;
    const pad = bodyH * 0.032;
    const obs: [number, number, number][] = [];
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
      obs.push([Math.abs(v.position[0]), py, v.position[2]]);
    }
    let safeDeg = obs.length ? curDeg : targetDeg;
    if (obs.length) {
      for (let deg = targetDeg; deg >= Math.floor(curDeg); deg--) {
        const rad = (deg * Math.PI) / 180;
        const sinR = Math.max(1e-4, Math.sin(rad));
        const cosR = Math.cos(rad);
        let ok = true;
        for (let oi = 0; oi < obs.length; oi++) {
          const sDist = (pa.y - obs[oi][1]) / sinR;
          if (sDist < bodyH * 0.08 || sDist > armLen * 1.05) continue;
          // Only nearby cloth can block the arm. A wide bow in front of or
          // behind the forearm should not force both arms into an A pose.
          const forearm = Math.max(0, sDist - upperLen);
          const z = pa.z + sinR * (upperRest * Math.min(sDist, upperLen) + foreRest * forearm);
          const dz = Math.abs(obs[oi][2] - z);
          if (dz >= pad) continue;
          if (Math.abs(pa.x) + sDist * cosR - Math.sqrt(pad * pad - dz * dz) < obs[oi][0]) {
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
    return T.MathUtils.clamp(((safeDeg - curDeg) * Math.PI) / 180, 0, (targetDeg * Math.PI) / 180);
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
  const rbWeight = new Map<number, number>();
  const rbToBone: number[] = [];
  if (Array.isArray(d.rigidBodies)) {
    for (const rb of d.rigidBodies as {
      boneIndex?: number;
      type?: number;
      rotationDamping?: number;
      weight?: number;
    }[]) {
      if (typeof rb?.boneIndex === "number" && typeof rb.weight === "number" &&
          Number.isFinite(rb.weight) && rb.weight > 0) rbWeight.set(rb.boneIndex, rb.weight);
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
  const arms = [
    { arm: rig.leftArm, elbow: rig.leftElbow, wrist: rig.leftWrist },
    { arm: rig.rightArm, elbow: rig.rightElbow, wrist: rig.rightWrist },
  ];
  const {
    offsets: handPose,
    fingertips,
    pitch: armPitch,
    palms,
  } = relaxedHands(
    arms,
    boneChildren,
    bones.map((_, i) => normName(bName(i))),
    restWorld,
    restWorldQuat,
    symDrop,
  );
  for (const [i] of handPose) touched.add(i);
  const armActions = buildArmActions(
    arms,
    rests,
    restWorld,
    restWorldQuat,
    palms,
    bodyH,
    d.vertices,
    nonBodyBones,
    rig.head,
    d.bones.map((b) => (b as PmxBoneInfo & { fixAxis?: number[] }).fixAxis),
    touched,
  );
  const action = armActions ? new ActionController() : undefined;
  const lift = (side?: number) =>
    action && side !== undefined ? influence(action.frame.arms[side]) : 0;
  const lowerBodyIdx = findBone(bones, [
    /^下半身$/,
    /^lowerbody$/,
    /^pelvis$/,
    /^hips$/,
  ], boneNames);
  const centerPos = new T.Vector3();
  if (lowerBodyIdx !== undefined) centerPos.copy(restWorld[lowerBodyIdx]);
  else if (rig.upperBody !== undefined) centerPos.copy(restWorld[rig.upperBody]);
  const headRestPos = new T.Vector3();
  if (rig.head !== undefined) headRestPos.copy(restWorld[rig.head]);

  // 腿部胶囊骨（优先 PMX 变形骨 足D / ひざD / 足首D，无则回退 足 / ひざ / 足首）。
  const collectMatchingBones = (re: RegExp) => {
    const out: number[] = [];
    bones.forEach((_, i) => {
      if (re.test(normName(bName(i)))) out.push(i);
    });
    return out;
  };
  const lLegBone = findBone(bones, [/^左足d$/, /^左足$/, /^leftleg$/, /^thighl$/, /^uplegl$/], boneNames);
  const rLegBone = findBone(bones, [/^右足d$/, /^右足$/, /^rightleg$/, /^thighr$/, /^uplegr$/], boneNames);
  const lKneeBone = findBone(bones, [/^左ひざd$/, /^左膝d$/, /^左ひざ$/, /^左膝$/, /^leftknee$/, /^calfl$/, /^shinl$/], boneNames);
  const rKneeBone = findBone(bones, [/^右ひざd$/, /^右膝d$/, /^右ひざ$/, /^右膝$/, /^rightknee$/, /^calfr$/, /^shinr$/], boneNames);
  const lAnkleBone = findBone(bones, [/^左足首d$/, /^左足首$/, /^leftankle$/, /^footl$/], boneNames);
  const rAnkleBone = findBone(bones, [/^右足首d$/, /^右足首$/, /^rightankle$/, /^footr$/], boneNames);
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

  // The wrist alone does not cover fingertips beneath the forearm.
  for (const [wrist, tip] of fingertips) {
    if (restWorld[tip].distanceTo(restWorld[wrist]) < 0.16 * bodyH)
      pushArmCap(wrist, tip, 0.014, 0.022, 0.018);
  }
  const rearHair = new RearHair(torsoCollider, armColliders);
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
    particleResets: 0,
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
  const armRibbonIndices: number[] = [];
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
  const chainMeta: PhysicsPartInfo["chains"] = [];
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
  const ribbonWidths = new Map<number, number>();
  const narrowRibbons = new Set<number>();
  const registerVerletTree = (
    tree: RawTreeNode,
    cat: VerletCategory,
    isLowerSkirt: boolean,
    label: string,
    drape?: DrapeKind,
    isArmRibbon = false,
  ) => {
    const chainId = nextChainId++;
    if (drape) drapeChains.set(chainId, drape);
    const chainKey = allocChainKey(cat, label, tree.boneIndex);
    const isEarHair = cat === "hair" && /(?:耳|ear|mimi)/i.test(label);
    if (isLowerSkirt) lowerSkirtChains.add(chainId);
    const maxD = Math.max(1, treeMaxDepth(tree) - 1);
    const rd = rbRotDamp.get(tree.boneIndex) ?? 0.5;
    // PMX mass scales vary across exporters. Compare only within this chain.
    const anchorMass = rbWeight.get(tree.boneIndex);
    // Branching veils share a strip of material. Do not give each branch
    // the full force of a separate narrow ribbon on the common attachment.
    const count = cat === "hanging" ? getTreeBones(tree).length : maxD + 1;
    const share = Math.sqrt(Math.min(1, (maxD + 1) / count));
    // Shared veil joints average several branch directions at writeback.
    // Use broad cloth contacts there, not conflicting per-strip arm planes.
    if (cat === "hanging" && count === maxD + 1) narrowRibbons.add(chainId);
    const fabricGain = (id: number, u: number) => {
      if (!isLowerSkirt && cat !== "hanging") return 1;
      if (SHORT_OR_RIGID_RE.test(bones[id].name)) return 0.15;
      const mass = rbWeight.get(id);
      const light = mass && anchorMass
        ? T.MathUtils.clamp((anchorMass / mass) ** 0.12, 0.82, 1.24) : 1;
      const loose = T.MathUtils.smoothstep(u, 0.12, 0.92);
      return light * (isLowerSkirt ? 0.18 + loose : (0.94 + 0.09 * loose) * share);
    };
    const rootPos = restWorld[tree.boneIndex];
    const refCenter =
      cat === "bangs" ||
      cat === "hair" ||
      (drape === "trim" && hasAncestor(tree.boneIndex, HEAD_BONE_RE))
        ? headRestPos
        : centerPos;
    const outDirW = new T.Vector3(rootPos.x - refCenter.x, 0, rootPos.z - refCenter.z);
    if (outDirW.lengthSq() < 1e-6) outDirW.set(0, 0, cat === "tail" ? -1 : 1);
    outDirW.normalize();
    const basePhase = hash01(tree.boneIndex * 2.13 + 0.37) * Math.PI * 2;
    const wavePhase = hash01(tree.boneIndex * 3.17 + 0.91) * Math.PI * 2;

    // 计算子分支末端位置与斜率，使分叉发束（如羽毛状多层后发）获得独立的扇开方向、层位与相位。
    const branchTipPos = (n: RawTreeNode): T.Vector3 => {
      if (!n.children.length) return restWorld[n.boneIndex];
      let best = restWorld[n.boneIndex];
      let bestD = -1;
      for (const ch of n.children) {
        const tp = branchTipPos(ch);
        const dist = tp.distanceToSquared(restWorld[n.boneIndex]);
        if (dist > bestD) {
          bestD = dist;
          best = tp;
        }
      }
      return best;
    };

    // 用链的空间跨度筛选长发；短发、短饰品和兽耳不继承长发的环绕增益。
    const longHair = cat === "hair" && !isEarHair
      ? T.MathUtils.smoothstep(branchTipPos(tree).distanceTo(rootPos) / bodyH, 0.10, 0.27) : 0;
    chainMeta.push({
      supportsOrbit: longHair > 0,
      supportsDrape: isArmRibbon || drape === "trim",
      supportsLag: (cat === "hair" && !isEarHair) || cat === "hanging",
      key: chainKey,
      label: chainDisplayLabel(label, cat),
      rawName: label,
      category: cat,
    });
    const armSide = isArmRibbon
      ? armActions?.sideOf(d.bones[tree.boneIndex].parentIndex)
      : undefined;
    const ribbonRadius = isArmRibbon ? (ribbonWidths.get(tree.boneIndex) ?? 0.014 * bodyH) : 0;
    const thigh = isArmRibbon ? legColliders
      .filter(c => c.boneA === lLegBone || c.boneA === rLegBone)
      .sort((a,b) => rootPos.distanceToSquared(a.worldA) - rootPos.distanceToSquared(b.worldA))[0] : undefined;
    const addNode = (
      node: RawTreeNode,
      parentPIdx: number,
      parentWorldPos: T.Vector3,
      subOutDir: T.Vector3,
      subLayerSplay: number,
      subPhase: number,
      subFreqMul: number,
    ) => {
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
      let breezeFreq = (1.25 + hash01(bi * 1.7) * 0.4) * subFreqMul;
      let layerSplay = isEarHair ? 0 : subLayerSplay;
      let coRotate = 0.52;

      if (cat === "cloth") {
        // 利落布料默认：提高频率与阻尼、降低微风，彻底去掉果冻式来回颤抖。
        const flatFactor = T.MathUtils.smoothstep(slopeY, 0.35, 0.9);
        freq = T.MathUtils.lerp(13.0, 6.8, Math.pow(u, 0.85));
        zeta = 0.78;
        gravityScale = T.MathUtils.lerp(0.08, 0.68, flatFactor);
        maxConeRad = 24 * DEG;
        breezeA = 0.035 * (0.4 + 0.6 * u);
        breezeB = 0.04 * (0.4 + 0.6 * u);
        coRotate = 0.25;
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
        const flex = T.MathUtils.smoothstep(u, 0.40, 0.88);
        freq *= 1 - 0.15 * flex;
        maxConeRad = (18 + 8 * flex) * DEG;
        breezeA = 0.035 * u;
        breezeB = 0.055 * u;
        coRotate = 0.78;
      } else if (cat === "hanging") {
        if (isArmRibbon) {
          // 细长臂旁装饰绸带：柔顺水波 S 弧（不卷成钩子，忽略极端原骨 rotDamp）。
          freq = T.MathUtils.lerp(8.6, 4.0, Math.pow(u, 0.8));
          zeta = 0.56;
          gravityScale = 0.58;
          maxConeRad = T.MathUtils.lerp(18, 28, u) * DEG;
          breezeA = 0.028 * u;
          breezeB = 0.04 * u;
          coRotate = T.MathUtils.lerp(0.76, 0.38, u);
        } else {
          freq = T.MathUtils.lerp(10.5, 5.2, u);
          zeta = 0.68;
          gravityScale = 1.15;
          maxConeRad = 22 * DEG;
          breezeA = 0.035 * u;
          breezeB = 0.05 * u;
          coRotate = 0.38;
        }
      } else if (cat === "hair") {
        if (isEarHair) {
          // 兽耳保留挺立造型，仅给微弱重力避免塌成垂耳。
          freq = T.MathUtils.lerp(11.5, 6.2, u);
          zeta = 0.74;
          gravityScale = T.MathUtils.lerp(0.12, 0.38, u);
          maxConeRad = 20 * DEG;
          coRotate = 0.72;
        } else {
          // 羽毛状多层长发：内层稳、外层轻且惯性更大，旋转时逐层扇开而不粘成一整块。
          const diagFactor = 1 - T.MathUtils.smoothstep(slopeY, 0.35, 0.78);
          const uTip = T.MathUtils.smoothstep(u, 0.14, 0.68);
          const layerFreqMul = drape === "hair" ? T.MathUtils.lerp(1.04, 0.85, layerSplay) : T.MathUtils.lerp(1.02, 0.90, layerSplay);
          freq = T.MathUtils.lerp(11.6, 5.4, Math.pow(u, 0.9)) * layerFreqMul;
          zeta = T.MathUtils.lerp(0.80, 0.66, layerSplay * uTip);
          gravityScale =
            T.MathUtils.lerp(0.2, 0.72, u) +
            diagFactor * T.MathUtils.lerp(0.8, 3.8, Math.pow(u, 0.7));
          maxConeRad =
            T.MathUtils.lerp(
              T.MathUtils.lerp(20, 26, diagFactor),
              29,
              layerSplay * uTip,
            ) * DEG;
          const coOuter = drape === "hair" ? 0.44 : 0.40;
          const coInner = drape === "hair" ? 0.76 : 0.64;
          coRotate = T.MathUtils.lerp(
            0.80,
            T.MathUtils.lerp(coInner, coOuter, layerSplay),
            T.MathUtils.smoothstep(u, 0.08, 0.55),
          );
        }
        breezeA = (0.025 + 0.015 * layerSplay) * (0.3 + 0.7 * u);
        breezeB = (0.03 + 0.02 * layerSplay) * (0.3 + 0.7 * u);
      } else {
        freq = T.MathUtils.lerp(14.0, 8.2, u);
        zeta = 0.82;
        gravityScale = 0.16;
        maxConeRad = 12 * DEG;
        breezeA = 0.015 * u;
        breezeB = 0.02 * u;
        breezeFreq = 1.45 + hash01(bi * 2.7) * 0.4;
        coRotate = 0.68;
      }

      if (drape) {
        // 下垂由静息曲线提供，保留较小的动态重力，避免静止和播放之间二次下沉。
        gravityScale = drape === "trim" ? 0.42 : 0.32;
        if (drape === "trim") {
          maxConeRad = T.MathUtils.lerp(24, 32, u) * DEG;
          coRotate = T.MathUtils.lerp(0.84, 0.58, T.MathUtils.smoothstep(u, 0.14, 0.72));
        }
      }
      const effRd = isArmRibbon ? 0 : rd;
      const damp = 2 * zeta * freq + effRd * 1.1;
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
      const windPhase = subPhase + hash01(chainId * 1.731 + 0.57) * Math.PI * 2;
      const pObj: VerletParticle = {
        chainArcLen: parentPIdx < 0 ? 0 : particles[parentPIdx].chainArcLen + restLen,
        fabricGain: fabricGain(bi, u),
        windPhase, flutter: u ** 1.25, windSens: 1, windAmount: 0, windCone: maxConeRad,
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
        isArmRibbon,
        armSide,
        isEarHair,
        layerSplay,
        coRotate, longHair, thigh, ribbonRadius, orbit: 0, fanOut: 0, baseZeta: zeta, yawRate: 0, lagTime: 0, follow: coRotate,
        localBend: 0, verticalDrag: 0, drapeScale: 1, waveScale: 1, spread: 0,
        wavePhase,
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
        inwardLockDir: subOutDir.clone(),
        baseGravityScale: gravityScale,
        baseFreq: freq,
        baseRd: isArmRibbon ? 0 : rd,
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
        breezePhase: subPhase + node.depth * 0.52,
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
        outDirW: subOutDir.clone(),
      };
      particles.push(pObj);
      boneToParticle[bi] = pIdx;
      topoOrder.push(pIdx);
      if (isArmRibbon && parentPIdx >= 0) armRibbonIndices.push(pIdx);
      if (parentPIdx >= 0) particles[parentPIdx].childParticles.push(pIdx);

      if (node.children.length > 0) {
        if (node.children.length === 1) {
          addNode(node.children[0], pIdx, wp, subOutDir, subLayerSplay, subPhase, subFreqMul);
        } else {
          // 多子分叉点（如多层羽毛状后发）：为每个子分支独立计算扇开方向、层位与相位，消除黏成一块。
          node.children.forEach((ch, ci) => {
            const cTip = branchTipPos(ch);
            const cOut = new T.Vector3(cTip.x - refCenter.x, 0, cTip.z - refCenter.z);
            if (cOut.lengthSq() < 1e-6) cOut.copy(subOutDir);
            else cOut.normalize();
            const cLen = cTip.distanceTo(wp);
            const cSlope = cLen > 1e-5 ? Math.abs(cTip.y - wp.y) / cLen : 1;
            const cRad = T.MathUtils.smoothstep(
              Math.hypot(cTip.x - refCenter.x, cTip.z - refCenter.z) / bodyH,
              0.04,
              0.26,
            );
            const cTilt = 1 - T.MathUtils.smoothstep(cSlope, 0.45, 0.94);
            const cSpread = Math.min(1, subLayerSplay * 0.35 + 0.45 * cRad + 0.38 * cTilt + (ci % 2) * 0.16);
            const cPhase = basePhase + hash01(ch.boneIndex * 4.31 + ci * 1.9) * Math.PI * 2;
            const cFreqMul = 0.88 + hash01(ch.boneIndex * 2.71 + 0.5) * 0.28;
            addNode(ch, pIdx, wp, cOut, cSpread, cPhase, cFreqMul);
          });
        }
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
          chainArcLen: pObj.chainArcLen + tipLen,
          fabricGain: fabricGain(bi, 1),
          windPhase, flutter: 1, windSens: 1, windAmount: 0, windCone: maxConeRad,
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
          isArmRibbon,
          armSide,
          isEarHair,
          layerSplay,
          coRotate, longHair, thigh, ribbonRadius, orbit: 0, fanOut: 0, baseZeta: zeta, yawRate: 0, lagTime: 0, follow: coRotate,
          localBend: 0, verticalDrag: 0, drapeScale: 1, waveScale: 1, spread: 0,
          wavePhase,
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
          inwardLockDir: subOutDir.clone(),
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
          breezePhase: subPhase + (node.depth + 1) * 0.52,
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
          outDirW: subOutDir.clone(),
        };
        particles.push(tipObj);
        topoOrder.push(tipIdx);
        if (isArmRibbon) armRibbonIndices.push(tipIdx);
        pObj.childParticles.push(tipIdx);
      }
    };

    const rootTip = branchTipPos(tree);
    const rootOut = new T.Vector3(rootTip.x - refCenter.x, 0, rootTip.z - refCenter.z);
    if (rootOut.lengthSq() < 1e-6) rootOut.copy(outDirW);
    else rootOut.normalize();
    const rootSpan = rootTip.distanceTo(rootPos);
    const rootSlope = rootSpan > 1e-5 ? Math.abs(rootTip.y - rootPos.y) / rootSpan : 1;
    const initRad = T.MathUtils.smoothstep(
      Math.hypot(rootTip.x - refCenter.x, rootTip.z - refCenter.z) / bodyH,
      0.04,
      0.26,
    );
    const initTilt = 1 - T.MathUtils.smoothstep(rootSlope, 0.45, 0.94);
    const initSplay = isEarHair
      ? 0
      : T.MathUtils.clamp(0.45 * initRad + 0.40 * initTilt, 0, 1);
    const initFreqMul = isEarHair ? 1 : 0.92 + hash01(tree.boneIndex * 2.91 + 0.13) * 0.18;
    addNode(tree, -1, rootPos, rootOut, initSplay, basePhase, initFreqMul);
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

    const isSlenderArmRibbon = (rootIdx: number) => {
      if (SLEEVE_RE.test(bones[rootIdx].name) || SHORT_OR_RIGID_RE.test(bones[rootIdx].name))
        return false;
      const sub = new Set<number>([rootIdx]);
      const st: [number, number][] = [[rootIdx, 1]];
      let maxBr = 0;
      let maxDepth = 1;
      let maxSpan = 0;
      let maxDrop = 0;
      const pTop = restWorld[rootIdx];
      while (st.length) {
        const [u, dp] = st.pop()!;
        if (dp > maxDepth) maxDepth = dp;
        const up = restWorld[u];
        maxSpan = Math.max(maxSpan, up.distanceTo(pTop));
        maxDrop = Math.max(maxDrop, pTop.y - up.y);
        const kids = boneChildren[u].filter((k) => dynBones.has(k) && !isDummyBone(k));
        if (kids.length > maxBr) maxBr = kids.length;
        for (const k of kids) {
          if (!sub.has(k)) {
            sub.add(k);
            st.push([k, dp + 1]);
          }
        }
      }
      if (maxDepth < 5 || maxBr > 1 || maxSpan < bodyH * 0.15 || maxDrop < bodyH * 0.08)
        return false;
      const rads: number[] = [];
      for (let vi = 0; vi < d.vertices.length; vi++) {
        const v = d.vertices[vi];
        let dom = -1;
        let bestW = 0.4;
        for (let k = 0; k < 4; k++) {
          const w = v.skinWeights[k] ?? 0;
          if (w > bestW) {
            bestW = w;
            dom = v.skinIndices[k];
          }
        }
        if (dom < 0 || !sub.has(dom)) continue;
        const a = restWorld[dom];
        const parD = d.bones[dom].parentIndex;
        let bestSq =
          parD >= 0 && sub.has(parD)
            ? pointToSegDistSq(
                v.position[0], v.position[1], v.position[2],
                a.x, a.y, a.z,
                restWorld[parD].x, restWorld[parD].y, restWorld[parD].z,
              )
            : (v.position[0] - a.x) ** 2 + (v.position[1] - a.y) ** 2 + (v.position[2] - a.z) ** 2;
        for (const k of boneChildren[dom]) {
          if (!sub.has(k)) continue;
          const bPos = restWorld[k];
          const sq = pointToSegDistSq(
            v.position[0], v.position[1], v.position[2],
            a.x, a.y, a.z,
            bPos.x, bPos.y, bPos.z,
          );
          if (sq < bestSq) bestSq = sq;
        }
        rads.push(Math.sqrt(bestSq));
      }
      const r75 = rads.length >= 4 ? percentile(rads, 0.75) : 0;
      const r90 = rads.length >= 4 ? percentile(rads, 0.9) : 0;
      ribbonWidths.set(rootIdx, T.MathUtils.clamp(r90, bodyH * 0.008, bodyH * 0.026));
      return r75 <= bodyH * 0.042 && r90 <= bodyH * 0.06;
    };

    // 优先级 2：hanging（仅 weight >= 0.25 的手臂/肘部挂接长垂落飘带，细长单链同时启用自然垂弧与行波水波）
    for (const hr of hangingRoots) {
      const tree = collectDynTree(hr.index);
      if (tree)
        registerVerletTree(
          tree,
          "hanging",
          false,
          bones[hr.index].name,
          undefined,
          isSlenderArmRibbon(hr.index),
        );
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
        // Some rigs parent the skirt to a helper or the upper spine.
        const skirtAtHip = /裙|skirt|スカート|hem/i.test(b.name) &&
          Math.abs(restWorld[c.i].y - centerPos.y) < 0.16 * bodyH;
        const isLowerSkirt = (c.underLower || skirtAtHip) && !c.underArm &&
          !SLEEVE_RE.test(b.name) && !SHORT_OR_RIGID_RE.test(b.name);
        const tree = collectDynTree(c.i);
        if (tree) registerVerletTree(tree, "cloth", isLowerSkirt, b.name);
        continue;
      }

      // 通用兜底：挂在手臂/腕捩下的细长单链装饰绸带（非厚袖、非短硬饰件），归入 hanging 并启用自然垂弧与行波水波。
      if (c.underArm && isSlenderArmRibbon(c.i)) {
        const tree = collectDynTree(c.i);
        if (tree) registerVerletTree(tree, "hanging", false, b.name, undefined, true);
        continue;
      }

      springSummary.skipped.push(b.name);
    }
  }

  springSummary.drapeHair = [...drapeChains.values()].filter((kind) => kind === "hair").length;
  springSummary.drapeTrim = drapeChains.size - springSummary.drapeHair;
  // 每段的接触半径取自蒙皮顶点到骨轴的距离，限制离群顶点造成的过宽碰撞体。
  const clearanceRadius = new Float32Array(particles.length);
  const rearRadius = new Float32Array(particles.length);
  const hairSegments: number[] = [];
  const tailSegments: number[] = [];
  const drapeIndices: number[] = [];
  if (drapeChains.size || particles.some(p => p.longHair)) {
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
      if (!p.longHair && !drapeChains.has(p.chainId) && p.category !== "tail") continue;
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
      if (!p.longHair && !kind && p.category !== "tail") continue;
      const list = samples[i];
      list.sort((a, b) => a - b);
      // Large cards and blended tips need more space behind an arm than a
      // narrow trim does. Keep the skirt and hair-tail contact radii independent.
      if (p.longHair) {
        const high = list[Math.floor((list.length - 1) * 0.98)] ?? 0;
        rearRadius[i] = Math.min(0.105 * bodyH, Math.max(high, rearRadius[p.parentParticle] * 0.82));
      }
      if (!kind && p.category !== "tail") continue;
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
  // Refresh only pure grant descendants after physics, in the original grant order.
  const driven = new Set(chestGroups.flatMap((group) => group.nodes.map((node) => node.index)));
  for (const p of particles) if (!p.isVirtualTip) driven.add(p.boneIndex);
  const secondaryGrantOrder = grantOrder.filter((gi) => {
    const g = rests[gi].grant;
    if (!g || driven.has(gi) || !driven.has(g.parentIndex)) return false;
    driven.add(gi);
    return true;
  });
  const turnRig = fitTurnRig(rests, restWorld, d.vertices, bodyH, [
    [lLegBone, lKneeBone, lAnkleBone], [rLegBone, rKneeBone, rAnkleBone],
  ], touched);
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
  let wind: WindConfig = { ...DEFAULT_WIND };
  const shoulders = buildShoulderEnvelope(
    d, bones, restWorld, restWorldQuat, rig.neck ?? rig.upperBody2,
    [rig.leftShoulder,rig.rightShoulder,rig.leftArm,rig.rightArm],
    particles,boneToParticle,bodyH,
  );
  const shoulderNormal = new T.Vector3();
  const field = new WindField(headCollider, torsoCollider);
  const release = new WindRelease();
  const lowerCloth = particles.filter(
    (p) => p.category === "cloth" && p.isLowerSkirt && !p.isVirtualTip,
  );
  // A single loose sash does not define a skirt.
  const skirt =
    lowerBodyIdx !== undefined && new Set(lowerCloth.map((p) => p.chainId)).size >= 3
      ? new SkirtEnvelope(lowerCloth)
      : undefined;
  const skirtContact = new Set<VerletParticle>();
  let skirtPressure = 0;
  function skirtLoad(p: VerletParticle) {
    return skirtPressure * Math.min(1, p.windSens);
  }
  function touchesSkirt(p: VerletParticle) {
    return p.category === "hair" || (p.category === "hanging" && p.chainArcLen > bodyH * 0.16);
  }
  const faceNormal = new T.Vector3();
  const segmentDir = new T.Vector3();
  let simulatedStand = false;
  let frozen = false;
  let active = false;
  let verletReady = false;
  let lastSubDt = 0;
  let lastWScale = 0;
  let hasPrevRoot = false;
  let prevRootYaw = 0;
  const prevRootPos = new T.Vector3(), stepFrom = new T.Vector3(), stepTo = new T.Vector3();
  let prevHeadLead = 0;
  let yawOmegaSmooth = 0;
  let recentFan = 0;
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
  let manualGaze: { yaw: number; pitch: number } | undefined;
  let gazePending = false;
  let gazeYaw = 0,
    gazePitch = 0,
    naturalYaw = 0,
    naturalPitch = 0;
  const paired = rig.leftEye !== undefined && rig.rightEye !== undefined;
  const eyeGrants = grantOrder.filter((i) => i === rig.leftEye || i === rig.rightEye);

  function driveEyes(dt: number) {
    const yaw = manualGaze?.yaw ?? naturalYaw;
    const pitch = manualGaze?.pitch ?? naturalPitch;
    if (gazePending) {
      const k = 1 - Math.exp(-Math.min(dt, 0.05) * 22);
      gazeYaw += (yaw - gazeYaw) * k;
      gazePitch += (pitch - gazePitch) * k;
      gazePending = Math.abs(yaw - gazeYaw) + Math.abs(pitch - gazePitch) > 0.0001;
    }
    if (!gazePending) {
      gazeYaw = yaw;
      gazePitch = pitch;
    }
    if (rig.eyes !== undefined && (!paired || rig.leftEyeDrivenByGrant || rig.rightEyeDrivenByGrant))
      applyDelta(rig.eyes, gazePitch, gazeYaw, 0);
    if (!rig.leftEyeDrivenByGrant) applyDelta(rig.leftEye, gazePitch, gazeYaw, 0);
    if (!rig.rightEyeDrivenByGrant) applyDelta(rig.rightEye, gazePitch, gazeYaw, 0);
  }

  function stepPausedGaze(dt: number, root: T.Object3D) {
    if (!gazePending) return;
    // Frozen pose: only restore the two rotation grants, never re-apply all grants.
    for (const i of eyeGrants) rests[i].bone.quaternion.copy(rests[i].quat);
    driveEyes(dt);
    for (const i of eyeGrants) {
      const r = rests[i],
        g = r.grant!;
      if (!g.affectRotation) continue;
      const parent = rests[g.parentIndex];
      qParentDelta.copy(parent.bone.quaternion).multiply(qEyeInv.copy(parent.quat).invert());
      scaleQuat(qParentDelta, g.ratio, qScaled);
      r.bone.quaternion.premultiply(qScaled);
    }
    root.updateMatrixWorld(true);
  }

  function clearSecondary() {
    release.clear();
    frozen = simulatedStand = false;
    springSummary.particleResets = 0;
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
    yawOmegaSmooth = 0;
    recentFan = 0;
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
    shoulders?.prepare(qRoot,wScale);
    for (let i = 0; i < topoOrder.length; i++) {
      const p = particles[topoOrder[i]];
      if (!p.isVirtualTip) {
        const bone = bones[p.boneIndex];
        p.restWorldPos.setFromMatrixPosition(bone.matrixWorld);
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
        p.windAmount = 0;
        p.yawRate = 0;
        lastSubDt = 0;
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
          const down = (kind === "trim" ? 1.20 * p.drapeScale : tailSegments.length ? 0.57 : 0.92) * drape
            * T.MathUtils.smoothstep(base.y, -0.98, -0.56);
          vDrapeDir.copy(base);
          vDrapeDir.y -= down;
          if (kind === "trim") {
            vDrapeSide.copy(p.outDirW).applyQuaternion(qRoot);
            vDrapeDir.addScaledVector(vDrapeSide, p.spread * drape * 0.42);
          }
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
    if (armRibbonIndices.length) {
      // 细长臂旁装饰绸带静息垂弧：告别硬直尺，根部顺衔袖环、中下段受重力垂落并带柔和 S 形水波弧。
      for (const index of armRibbonIndices) {
        const p = particles[index];
        const par = particles[p.parentParticle];
        const base = p.restDirW;
        // 从袖口沿重力垂下。只改变静息方向，不把动态粒子钉在腿上。
        const relax = T.MathUtils.smoothstep(p.u, 0, 0.20);
        const h = bodyH * wScale;
        const leg = p.thigh;
        const fall = T.MathUtils.clamp(p.drapeScale * 1.35, 0, 1);
        vDrapeDir.set(0, -1, 0);
        vDrapeSide.set(1, 0, 0).applyQuaternion(qRoot);
        if (leg) {
          const {worldA: hip, worldB: knee} = leg;
          const along = T.MathUtils.clamp((hip.y - par.restWorldPos.y) / Math.max(0.01*h, hip.y - knee.y), 0, 1);
          ribbonTarget.lerpVectors(hip, knee, along);
          const side = leg.boneA === lLegBone ? 1 : -1;
          vDrapeSide.multiplyScalar(side);
          // 腿外留出带宽和活动间隙。靠近膝盖后逐渐解除引导，末端自由垂落。
          const gap = (leg.radius + Math.min(0.011 * bodyH, p.ribbonRadius)) * wScale + h * p.spread * 0.022;
          ribbonTarget.addScaledVector(vDrapeSide, gap).addScaledVector(vWorldFwd, 0.004*h);
          ribbonTarget.sub(par.restWorldPos);
          ribbonTarget.y = 0;
          ribbonTarget.clampLength(0, 0.085*h);
          vDrapeDir.addScaledVector(
            ribbonTarget,
            ((1 - lift(p.armSide)) * (1 - T.MathUtils.smoothstep(along, 0.62, 1))) / (0.09 * h),
          );
        } else {
          vDrapeSide.copy(p.outDirW).applyQuaternion(qRoot);
          vDrapeDir.addScaledVector(vDrapeSide, p.spread * 0.08);
        }
        vDrapeDir
          .normalize()
          .lerp(base, (1 - fall * (0.64 + 0.36 * relax)) * (1 - 0.82 * lift(p.armSide)));
        // 仅保留极轻柔的丝绸自然松量（不靠大振幅正弦波造假），静止贴合大腿外缘自然垂落。
        const curl = relax * (0.035 + 0.045 * p.waveScale);
        vDrapeDir.addScaledVector(vWorldFwd, curl * Math.sin(5.2*p.u + p.wavePhase));
        vDrapeDir.addScaledVector(vDrapeSide, curl * 0.65 * Math.cos(5.8*p.u - 0.35));
        vDrapeDir.normalize();
        vDrapeCurr.copy(p.curr);
        p.curr.copy(par.restWorldPos).addScaledVector(vDrapeDir, p.restLen);
        if (p.u >= 0.18) {
          pushParticleColliders(p, wScale, bodyH * wScale * 0.001);
          lockParticleLength(p, par.restWorldPos);
        }
        p.restWorldPos.copy(p.curr);
        p.restDirW.copy(p.restWorldPos).sub(par.restWorldPos).normalize();
        if (!verletReady) {
          p.prev.copy(p.restWorldPos);
          p.prevRestWorldPos.copy(p.restWorldPos);
          p.targetRestWorldPos.copy(p.restWorldPos);
          p.preSolvePos.copy(p.restWorldPos);
        } else p.curr.copy(vDrapeCurr);
      }
    }
    // Project the initial pose too, before storing its zero-velocity history.
    if (!verletReady && shoulders) {
      for (const i of topoOrder) {
        const p = particles[i];
        if (p.isRoot || p.category !== "hair") continue;
        const par = particles[p.parentParticle];
        lockParticleLength(p, par.curr);
        clearShoulderOnSphere(p, par);
        p.prev.copy(p.curr);
        p.preSolvePos.copy(p.curr);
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
    // 远离身体的风吹末梢无需做胶囊投影，先用端点包围盒排除。
    if (pPos.y > Math.max(a.y, b.y) + effRadius || pPos.y < Math.min(a.y, b.y) - effRadius ||
        pPos.x > Math.max(a.x, b.x) + effRadius || pPos.x < Math.min(a.x, b.x) - effRadius ||
        pPos.z > Math.max(a.z, b.z) + effRadius || pPos.z < Math.min(a.z, b.z) - effRadius) return 0;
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
  const ribbonTarget = new T.Vector3();
  const orbitAxis = new T.Vector3();
  const axisAtStep = new T.Vector3();
  const qResidual = new T.Quaternion();
  const vDrapeCurr = new T.Vector3();
  const vDrapeSide = new T.Vector3();
  const vDrapeClosest = new T.Vector3();
  const vDrapeOffset = new T.Vector3();
  function lockParticleLength(p: VerletParticle, anchor: T.Vector3) {
    vDrapeOffset.copy(p.curr).sub(anchor);
    if (vDrapeOffset.lengthSq() < 1e-12) vDrapeOffset.copy(p.restDirW);
    p.curr.copy(anchor).addScaledVector(vDrapeOffset.normalize(), p.restLen);
  }
  // 预存端点引用，避免每对接触反复动态查找属性和构造闭包。数组顺序与原遍历一致。
  const segmentRefs = (target: boolean) => {
    const points = particles.map(p => target ? p.restWorldPos : p.curr);
    return hairSegments.concat(tailSegments).map(j => ({
      a: points[particles[j].parentParticle], b: points[j], radius: clearanceRadius[j],
    }));
  };
  const restSegments = segmentRefs(true);
  const liveSegments = segmentRefs(false);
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
    const segments = target ? restSegments : liveSegments;
    const entry = kind === "trim" ? T.MathUtils.smoothstep(p.u, 0.08, 0.26) : 1;
    for (let j = kind === "trim" ? 0 : hairSegments.length; j < segments.length; j++) {
      const item = segments[j];
      const a = item.a, b = item.b;
      const radius = (item.radius + clearanceRadius[index] + bodyH * 0.004) * scale * entry;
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
      if (kind === "trim" && !target && distSq > 1e-10) {
        // 动态接触沿最近表面法线分离，保留切向滑动。单次修正不可把窄带推过整束头发。
        const correction = Math.min(overlap, p.restLen * 0.12);
        p.curr.addScaledVector(vDrapeOffset, correction / Math.sqrt(distSq));
      } else if (kind === "hair" && !target && distSq > 1e-10) {
        // 长发动态避尾改用限幅法向滑动分离，避免单帧沿侧向瞬移导致卡滞和弹回尖峰。
        const correction = Math.min(overlap, p.restLen * 0.42);
        p.curr.addScaledVector(vDrapeOffset, correction / Math.sqrt(distSq));
        p.curr.addScaledVector(vDrapeSide, Math.min(overlap, p.restLen * 0.12) * 0.35);
      } else if (side > -radius * 0.52) {
        // 解射线和接触球的交点，以一致方向脱离，避免丝带在发束两侧来回穿越。
        const push = Math.sqrt(Math.max(0, side * side + radius * radius - distSq)) - side;
        p.curr.addScaledVector(vDrapeSide, push);
      } else if (distSq > 1e-10) {
        p.curr.addScaledVector(vDrapeOffset, overlap / Math.sqrt(distSq));
      } else {
        p.curr.addScaledVector(vDrapeSide, radius);
      }
    }
    return pen;
  }

  function headRadius(p: VerletParticle) {
    if (!headCollider) return 0;
    const base = Math.min(headCollider.radius, Math.max(0, p.restHeadDist - bodyH * 0.001));
    if (p.category !== "bangs") return base;
    // The bone can lie inside the hair card. Preserve bind offsets without
    // allowing gusts to consume the remaining clearance against the cheek.
    return Math.max(
      base,
      Math.min(headCollider.radius + bodyH * 0.0015, p.restHeadDist + bodyH * 0.0008),
    );
  }

  function skirtWidth(p: VerletParticle, scale: number) {
    const index = p.isVirtualTip ? p.parentParticle : boneToParticle[p.boneIndex];
    return scale * (clearanceRadius[index] || p.ribbonRadius || 0);
  }

  function backStrand(p: VerletParticle) {
    return p.longHair > 0 || (p.category === "hanging" && p.chainArcLen > 0.09 * bodyH && narrowRibbons.has(p.chainId));
  }

  function hairWidth(p: VerletParticle, scale: number) {
    if (p.category === "hanging") return skirtWidth(p, scale);
    const i = p.isVirtualTip ? p.parentParticle : boneToParticle[p.boneIndex];
    return rearRadius[i] * scale;
  }

  function solveContacts(p: VerletParticle, wScale: number, colPad: number) {
    // Only apply the moving skirt in PBD. The static drape pass also calls
    // pushParticleColliders while constructing the unforced rest pose.
    if (skirt && touchesSkirt(p) && skirt.push(p, skirtLoad(p), skirtWidth(p, wScale)))
      skirtContact.add(p);
    pushParticleColliders(p, wScale, colPad);
    if (backStrand(p) && p.windAmount) rearHair.push(p, hairWidth(p, wScale));
    if (shoulders && p.category === "hair") {
      const move = shoulders.correction(p, shoulderNormal);
      if (move > 0) p.curr.addScaledVector(shoulderNormal, move);
    }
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
      const effR = headRadius(p) * wScale;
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
    if (p.category === "hair" || p.category === "bangs" || (p.isArmRibbon && p.u >= 0.2)) {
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

  function ribbonRoll(p: VerletParticle) {
    // 扭转侧翻主要来自真实角速度滞后与横向偏移（仅留极微弱自然布面垂感）。
    const amount = T.MathUtils.smoothstep(p.u, 0.05, 0.88);
    const latDefl =
      (p.curr.x - p.restWorldPos.x) * p.outDirW.x +
      (p.curr.z - p.restWorldPos.z) * p.outDirW.z;
    const dynTwist = 0.52 * Math.tanh(p.yawRate / 3.4) + 0.32 * Math.tanh(latDefl * 12);
    return amount * (0.16 * Math.sin(4.8 * p.u + p.wavePhase) + dynTwist);
  }

  // 在单位球面上裁切法线分量。简单投影后 normalize 会再次越过边界。
  function limitDirection(dir: T.Vector3, normal: T.Vector3, minDot: number) {
    const d = dir.dot(normal);
    if (d >= minDot) return;
    dir.addScaledVector(normal, -d);
    if (dir.lengthSq() < 1e-12) {
      dir.set(1, 0, 0);
      if (Math.abs(normal.x) > 0.9) dir.set(0, 0, 1);
      dir.addScaledVector(normal, -dir.dot(normal));
    }
    dir.setLength(Math.sqrt(Math.max(0, 1 - minDot * minDot))).addScaledVector(normal, minDot);
  }

  // 最终锁长可能把已推开的长带拉回腿内。沿骨长球滑到胶囊边界，避免再次伸长骨段。
  function clearLegOnSphere(p: VerletParticle, par: VerletParticle, scale: number, h: number) {
    for (let li = 0; li < legColliders.length; li++) {
      const lc = legColliders[li];
      const r = Math.min(lc.radius * scale, p.restLegDist[li] * scale - h * 0.001);
      if (r <= 1e-5 || p.restLen < 1e-6) continue;
      const a = lc.worldA, b = lc.worldB;
      for (let iter = 0; iter < 3; iter++) {
        const { x, y, z } = p.curr;
        if (pointToSegDistSq(x, y, z, a.x, a.y, a.z, b.x, b.y, b.z, vClosest) >= r * r) break;
        vTmp2.subVectors(par.curr, vClosest);
        const d = vTmp2.length();
        if (d < 1e-6) break;
        const cosine = (r * r - d * d - p.restLen ** 2) / (2 * d * p.restLen);
        vTmp1.subVectors(p.curr, par.curr).normalize();
        limitDirection(vTmp1, vTmp2.divideScalar(d), Math.min(1, cosine + 0.001));
        p.curr.copy(par.curr).addScaledVector(vTmp1, p.restLen);
      }
    }
  }

  function clearShoulderOnSphere(p: VerletParticle, par: VerletParticle) {
    if (!shoulders || p.restLen < 1e-6) return;
    const move = shoulders.correction(p, shoulderNormal);
    if (move <= 0) return;
    vTmp1.subVectors(p.curr, par.curr).normalize();
    const dot = vTmp1.dot(shoulderNormal) + move / p.restLen;
    limitDirection(vTmp1, shoulderNormal, Math.min(0.98, dot));
    p.curr.copy(par.curr).addScaledVector(vTmp1, p.restLen);
  }

  function limitTipStep(p: VerletParticle, par: VerletParticle, h: number, dt: number) {
    // 接触或锥角投影可能沿长链累积。将位移上限与骨长球求交，防止尾端跳过数节。
    // Back locks retain more tip speed than fabric when sliding off an arm.
    const step = (p.longHair ? 2.6 : 2.1) * h * dt;
    if (p.curr.distanceToSquared(p.prev) > step * step) {
      vTmp2.subVectors(p.prev, par.curr);
      const r = vTmp2.length();
      if (r > 1e-6) {
        const cos = (p.restLen ** 2 + r ** 2 - step ** 2) / (2 * p.restLen * r);
        vTmp1.subVectors(p.curr, par.curr).normalize();
        limitDirection(vTmp1, vTmp2.divideScalar(r), Math.min(1, cos));
        p.curr.copy(par.curr).addScaledVector(vTmp1, p.restLen);
      }
    }
  }

  function windGuard(p: VerletParticle, par: VerletParticle) {
    vTmp1.subVectors(p.curr, par.curr).normalize();
    if (p.isLowerSkirt) {
      // Root panels keep their shape. The hem can lift, never invert.
      const hem = T.MathUtils.smoothstep(p.u, 0.15, 0.92);
      limitDirection(vTmp1, p.restDirW, Math.cos((5 + 15 * hem + 5 * hem * p.windAmount) * DEG));
      const maxY = Math.max(p.restDirW.y, (0.92 - 0.42 * hem) * p.restDirW.y);
      limitDirection(vTmp1, vTmp3.set(0, -1, 0), -maxY);
    } else {
      vTmp3.copy(p.inwardLockDir).applyQuaternion(qRoot);
      limitDirection(vTmp1, vTmp3, p.restDirW.dot(vTmp3));
      if (headCollider && p.restLen > 1e-6) {
        // Use the actual segment rather than the branch tip to find the local
        // supporting plane. Rotate on the length sphere, never translate a bone.
        faceNormal.subVectors(p.restWorldPos, headCollider.worldCenter).normalize();
        segmentDir.subVectors(p.restWorldPos, par.curr);
        const close = 1 - T.MathUtils.smoothstep(p.restHeadDist / headCollider.radius, 1.08, 1.46);
        const exposure = Math.max(
          p.windAmount,
          T.MathUtils.smoothstep(Math.max(Math.abs(rawSpinOmega), Math.abs(yawOmegaSmooth)), 0, 0.32),
        );
        const margin = Math.min(p.restLen * 0.13, lastWScale * bodyH * 0.0016) * exposure * close;
        if (close > 0) {
          // Near the eyelids the whole card rotates around the joint. Constrain
          // the lever arm as well as its centre so the inner edge cannot dive.
          limitDirection(vTmp1, p.restDirW, Math.cos((2.5 + 15 * (1 - close) + 3 * p.u) * DEG));
          const front = vTmp2.copy(p.restWorldPos).sub(headCollider.worldCenter).dot(vWorldFwd);
          if (front > 0) {
            // A small lift follows lateral travel across the curved forehead.
            const slide = vTmp1.distanceTo(p.restDirW) * close;
            limitDirection(
              vTmp1,
              vWorldFwd,
              Math.min(1, p.restDirW.dot(vWorldFwd) + margin / p.restLen + 1.05 * slide),
            );
          }
        }
        const near = T.MathUtils.clamp((segmentDir.dot(faceNormal) + margin) / p.restLen, -1, 1);
        limitDirection(vTmp1, faceNormal, near);
        const r = headRadius(p) * lastWScale;
        faceNormal.subVectors(par.curr, headCollider.worldCenter);
        const d = faceNormal.length();
        if (d > 1e-6)
          limitDirection(
            vTmp1,
            faceNormal.divideScalar(d),
            T.MathUtils.clamp((r * r - d * d - p.restLen * p.restLen) / (2 * d * p.restLen), -1, 1),
          );
      }
    }
    p.curr.copy(par.curr).addScaledVector(vTmp1, p.restLen);
  }

  function stepVerletAndChest(
    dt: number,
    t: number,
    amp: number,
    breathSlope: number,
    swayVal: number,
    camera: T.Camera,
    root: T.Object3D,
    turn?: TurnPose,
  ) {
    if (!particles.length && !chestGroups.length) return;
    // 在干净的 standPose + 呼吸 + grants 基准态下刷新碰撞体、缩放系数和 restWorldPos。
    const wasReady = verletReady;
    const wScale = snapshotBaseAndColliders(root);
    // Scrubbing leaves simulation time unchanged. Carry each particle's
    // residual displacement to its new anchor without introducing velocity.
    if (action?.seeking) {
      for (const i of topoOrder) {
        const p = particles[i];
        vTmp1.subVectors(p.restWorldPos, p.prevRestWorldPos);
        p.curr.add(vTmp1);
        if (p.parentParticle >= 0) {
          pushParticleColliders(p, wScale, bodyH * wScale * 0.001);
          lockParticleLength(p, particles[p.parentParticle].curr);
        }
        p.prev.copy(p.curr);
        p.preSolvePos.copy(p.curr);
        p.prevRestWorldPos.copy(p.restWorldPos);
        p.targetRestWorldPos.copy(p.restWorldPos);
      }
      for (const cg of chestGroups) cg.hasPrev = false;
    }
    const scaledH = bodyH * wScale;
    if (skirt && lowerBodyIdx !== undefined) {
      skirt.center.setFromMatrixPosition(bones[lowerBodyIdx].matrixWorld);
      if (!wasReady) skirtPressure=0;
      skirt.fit(scaledH, !wasReady);
    }

    // 30/60/120 Hz 分别用 4/2/1 子步，变帧时按步长修正 Verlet 位移。
    const subSteps = Math.max(1, Math.min(6, Math.ceil(dt * 120 - 1e-6)));
    const subDt = dt / subSteps;
    const subDtSq = subDt * subDt;
    const velocityRatio = lastSubDt > 1e-6 ? Math.min(2, subDt / lastSubDt) : 1;
    if (dt > 0) lastSubDt = subDt;
    const maxSpeed = scaledH * 4.5;
    const maxStepDist = maxSpeed * subDt;
    const maxDistSq = maxStepDist * maxStepDist;
    const flow = release.source(wind, wasReady && dt > 0);
    const windy = flow.strength > WIND_EPS;
    const windingDown = windy && wind.strength <= WIND_EPS;
    const power = flow.strength * release.pressure(0.8);
    const breezeMix = 1 - T.MathUtils.smoothstep(power, 0, 0.35);
    const worldWind = flow.space === "world" && power > 0.2;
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
      if (torsoCollider) orbitAxis.lerpVectors(torsoCollider.worldA, torsoCollider.worldB, 0.48);
      else if (rig.upperBody !== undefined) bones[rig.upperBody].getWorldPosition(orbitAxis);
      else orbitAxis.copy(vRootPos);
      // Translate current and previous positions together. An offset from a
      // long train or tail must not become an impulse when the pivot moves.
      if (!hasPrevRoot || dt === 0) prevRootPos.copy(vRootPos);
      stepFrom.copy(prevRootPos);
      const headLead = turn ? turn.lead + turn.chest : 0;
      const headRate = turn && dt > 0 && hasPrevRoot
        ? T.MathUtils.clamp((headLead - prevHeadLead) / dt, -5, 5) : 0;
      prevHeadLead = headLead;
      if (!wasReady) prevRootPos.copy(vRootPos);
      prevRootYaw = currRootYaw;
      hasPrevRoot = true;
      const instOmega = dt > 1e-4 ? T.MathUtils.clamp(deltaYaw / dt, -8, 8) : 0;
      const oAlpha = dt > 0 ? 1 - Math.exp(-dt * 12) : 0;
      yawOmegaSmooth += (instOmega - yawOmegaSmooth) * oAlpha;

      if (wasReady && dt > 0) {
        if (windy) {
          field.prepare(flow, qRoot, scaledH, wScale);
          rearHair.prepare(vWorldFwd, windDirection(vTmp1, flow, qRoot), scaledH, wScale);
        }
        for (let i = 0; i < topoOrder.length; i++) {
          const p = particles[topoOrder[i]];
          p.targetRestWorldPos.copy(p.restWorldPos);
        }

        // 大幅瞬移只同步姿态，惯性仅取限速后的部分。延迟响应保留方向，急停后自然衰减。
        const stepYaw = deltaYaw / subSteps;
        const spinSq = Math.min(36, yawOmegaSmooth * yawOmegaSmooth);
        const fanTurn = T.MathUtils.smoothstep(spinSq, 0.2, 32);
        const fanStep = -Math.expm1(-20 * subDt);
        // 只在明显外展后的减速段吸收回摆，避免拖慢轻转和待机时的发梢。
        recentFan = Math.max(fanTurn, recentFan - dt * 1.25);
        const fanSettle = Math.abs(instOmega) < Math.abs(yawOmegaSmooth)
          ? 6 * T.MathUtils.smoothstep(recentFan, 0.08, 0.42) * (1 - T.MathUtils.smoothstep(spinSq, 1, 16))
          : 0;

        for (let s = 0; s < subSteps; s++) {
          if (windingDown) release.advance(subDt);
          const skirtLoadFactor = release.pressure(0.72);
          const ribbonLoadFactor = release.pressure(1.1);
          const otherLoadFactor = release.pressure(0.64);
          const frac = (s + 1) / subSteps;
          const windTime = t - (subSteps - 1 - s) * subDt;
          const invDt = (s === 0 ? velocityRatio : 1) / subDt;
          // 包围盒中心可能因尾巴严重偏离脊柱。先同步场景旋转，滞后只绕躯干计算。
          qResidual.setFromAxisAngle(vWorldUp, deltaYaw * (frac - 1));
          stepTo.lerpVectors(prevRootPos, vRootPos, frac);
          axisAtStep.copy(orbitAxis).sub(vRootPos).applyQuaternion(qResidual).add(stepTo);
          qResidual.setFromAxisAngle(vWorldUp, stepYaw);
          // 1) 子步线性插值 restWorldPos + Verlet 积分（带阻尼、垂直抑制、造型保持力、重力与轻柔微风）
          for (let i = 0; i < topoOrder.length; i++) {
            const p = particles[topoOrder[i]];
            p.restWorldPos.lerpVectors(p.prevRestWorldPos, p.targetRestWorldPos, frac);
            if (p.isRoot) {
              p.curr.copy(p.restWorldPos);
              p.prev.copy(p.restWorldPos);
              continue;
            }
            const maxResetDist = Math.max(scaledH * 0.85, p.chainArcLen * 2.15 * wScale);
            if (
              !Number.isFinite(p.prev.x + p.prev.y + p.prev.z) ||
              !Number.isFinite(p.curr.x) ||
              !Number.isFinite(p.curr.y) ||
              !Number.isFinite(p.curr.z) ||
              p.curr.distanceToSquared(p.restWorldPos) > maxResetDist * maxResetDist
            ) {
              springSummary.particleResets++;
              p.curr.copy(p.restWorldPos);
              p.prev.copy(p.restWorldPos);
              continue;
            }
            const hem = turn && p.isLowerSkirt && p.depth > 1 ? p.u * p.u : 0;
            const trail = turn ? p.orbit * T.MathUtils.smoothstep(p.chainArcLen / bodyH, .1, .33) : 0;
            const lagTime = p.lagTime + hem * .135 + trail * (.04 + .17 * (1 - T.MathUtils.smoothstep(spinSq, 1, 18)));
            const alpha = lagTime > 0 ? -Math.expm1(-subDt / lagTime) : 1;
            const driveRate = T.MathUtils.clamp(instOmega + p.longHair * headRate * .48, -8, 8);
            p.yawRate += (driveRate - p.yawRate) * alpha;
            const fade = p.category === "hanging" ? ribbonLoadFactor :
              p.isLowerSkirt ? skirtLoadFactor : otherLoadFactor;
            const w = p.windAmount = windy && !p.isEarHair
              ? flow.strength * Math.min(1, p.windSens) * fade : 0;
            const widen = p.category === "hanging" ? 0.4 : p.category === "hair" ? 0.3 : 0;
            p.windCone = p.maxConeRad * (1 + widen * w);
            const follow = worldWind && (p.category === "hair" || p.category === "hanging")
              ? p.follow * (1 - 0.45 * w) : p.follow;
            const lag = (1 - follow + hem * .28 + trail * .06) * p.yawRate * subDt;
            const carry = stepYaw - lag;
            if (p.longHair > 0 || p.isArmRibbon || turn) {
              const blend = turn || p.isArmRibbon ? 1 : p.longHair;
              const amount = p.isArmRibbon ? 1.05 : 1 + p.orbit * (0.18 + 0.40 * p.layerSplay);
              qTmp1.setFromAxisAngle(vWorldUp, -lag * amount);
              vTmp2.lerpVectors(stepTo, axisAtStep, blend);
              p.curr.sub(stepFrom).applyQuaternion(qResidual).add(stepTo).sub(vTmp2).applyQuaternion(qTmp1).add(vTmp2);
              p.prev.sub(stepFrom).applyQuaternion(qResidual).add(stepTo).sub(vTmp2).applyQuaternion(qTmp1).add(vTmp2);
            } else if (Math.abs(carry) > 1e-8) {
              qTmp1.setFromAxisAngle(vWorldUp, carry);
              p.curr.sub(vRootPos).applyQuaternion(qTmp1).add(vRootPos);
              p.prev.sub(vRootPos).applyQuaternion(qTmp1).add(vRootPos);
            }
            const settle = p.fanOut * fanSettle + (p.category === "hanging" ? 5 * w : 0);
            const damp = Math.exp(-(p.damp + settle) * subDt) * (s === 0 ? velocityRatio : 1);
            let vx = (p.curr.x - p.prev.x) * damp;
            let vy = (p.curr.y - p.prev.y) * damp;
            let vz = (p.curr.z - p.prev.z) * damp;
            const hair = p.category === "hair" || p.category === "bangs";
            const dragY = hair ? p.verticalDrag * (1 - (9.5 / 14) * w)
              : p.isArmRibbon ? p.verticalDrag * (1 - 0.78 * w)
              : p.isLowerSkirt ? p.verticalDrag * (1 - 0.58 * w * p.u * p.u)
              : p.verticalDrag;
            vy *= Math.exp(-dragY * subDt);
            const vLenSq = vx * vx + vy * vy + vz * vz;
            if (vLenSq > maxDistSq && vLenSq > 1e-12) {
              const kCap = maxStepDist / Math.sqrt(vLenSq);
              vx *= kCap;
              vy *= kCap;
              vz *= kCap;
            }
            const speed = Math.sqrt(Math.min(vLenSq, maxDistSq)) / Math.max(1e-5, subDt);
            if (speed > maxVel) maxVel = speed;

            // 在覆盖 prev 前采样相对速度。外力只进积分，后面仍执行全部 PBD 约束。
            const air = windy && fade > 0 && p.windSens > 0
              ? field.acceleration(p, particles[p.parentParticle].curr, windTime, invDt) : null;
            p.prev.copy(p.curr);

            // 力驱动造型保持：k = ω_n²，帧率无关，且越靠梢部越柔和。
            const guarded = p.category === "bangs" || (p.category === "tail" && p.u < 0.55);
            const skirtAnchor = p.isLowerSkirt && p.depth === 1;
            const kRest = p.freq * p.freq * (skirtAnchor ? 1 + 0.55 * w :
              Math.max(guarded ? 0.75 : 0.42, 1 - 0.58 * w * p.u));
            let ax = (p.restWorldPos.x - p.curr.x) * kRest + vLag.x;
            let ay = (p.restWorldPos.y - p.curr.y) * kRest - gBase * p.gravityScale;
            let az = (p.restWorldPos.z - p.curr.z) * kRest + vLag.z;
            // Air drag on a trailing lock opposes the tangential velocity
            // of the back of the head. Keep this in the force pass, before
            // length, cone and contact projection. Release with the tip rate.
            if (trail > 0) {
              const rate = T.MathUtils.clamp(p.yawRate, -6, 6);
              const drag = rate * Math.abs(rate) * trail * scaledH * (.39 + .19 * p.layerSplay) * (1 - .54 * w);
              ax += vWorldFwd.z * drag;
              az -= vWorldFwd.x * drag;
            }
            if (hem > 0) {
              const outward = Math.min(32, p.yawRate ** 2) * .84 * hem;
              ax += (p.curr.x - axisAtStep.x) * outward;
              az += (p.curr.z - axisAtStep.z) * outward;
            }
            if (air) {
              if (windingDown) air.multiplyScalar(fade);
              if (skirt && touchesSkirt(p))
                skirt.deflect(p,air);
              if (backStrand(p)) rearHair.deflect(p, hairWidth(p, wScale), air);
              // 细带两端的张力抑制短波折返，保留随空间风压传播的长波。
              if (p.category === "hanging" && p.childParticles.length === 1 && w > 0) {
                const next = particles[p.childParticles[0]];
                const par = particles[p.parentParticle];
                const sum = p.restLen + next.restLen;
                if (sum > 1e-6) {
                  vTmp1.lerpVectors(par.curr, next.curr, p.restLen / sum).sub(p.curr);
                  air.addScaledVector(vTmp1, 480 * w);
                }
              }
              ax += air.x;
              ay += air.y;
              az += air.z;
            }
            // 横向恢复力在原造型和父段带动的局部静息向量间插值，避免整束同步回正。
            if (p.localBend > 0) {
              const par = particles[p.parentParticle];
              ax += (par.curr.x - par.restWorldPos.x) * p.localBend * kRest;
              az += (par.curr.z - par.restWorldPos.z) * p.localBend * kRest;
            }
            // 减速时余下的角速度沿当前切线释放；匀速时该项为零。
            if (p.orbit > 0 && p.yawRate * (p.yawRate - instOmega) > 0) {
              const unwind = T.MathUtils.clamp(p.yawRate - instOmega, -6.0, 6.0);
              const tangent = unwind * p.orbit * 5.8;
              ax += (p.curr.z - axisAtStep.z) * tangent;
              az -= (p.curr.x - axisAtStep.x) * tangent;
            }
            if (p.waveScale > 0) {
              // 臂旁绸带以真实重力与惯性为主导，仅叠加微弱呼吸/运动跟随微澜，不靠固定正弦波伪造主动态。
              const wPhase1 = 2 * Math.PI * 1.45 * p.u - t * 2.35 + p.wavePhase;
              const wPhase2 = 2 * Math.PI * 2.35 * p.u - t * 3.8 + p.wavePhase * 1.4;
              const drive = p.isArmRibbon
                ? Math.min(0.65, 0.03 * amp + Math.abs(p.yawRate) * 0.14)
                : 0.45 + 0.3 * amp;
              const waveEnv = Math.pow(p.u, 1.1) * drive * scaledH * p.waveScale;
              const waveA = (0.72 * Math.sin(wPhase1) + 0.28 * Math.sin(wPhase2)) * 0.95 * waveEnv;
              const waveB =
                (0.65 * Math.cos(wPhase1 * 0.92 + 0.7) + 0.35 * Math.sin(wPhase2 + 1.1)) *
                0.7 *
                waveEnv;
              vTmp3.copy(p.outDirW).applyQuaternion(qRoot);
              ax += vTmp3.x * waveA + vWorldFwd.x * waveB;
              az += vTmp3.z * waveA + vWorldFwd.z * waveB;
            }
            if (amp > 0.01 || p.category === "hair") {
              const w1 = Math.sin(t * p.breezeFreq + p.breezePhase);
              const w2 = Math.sin(t * p.breezeFreq * 1.63 + p.breezePhase * 1.3);
              const windMag = (0.55 * w1 + 0.45 * w2) * amp * scaledH;
              vTmp3.copy(p.outDirW).applyQuaternion(qRoot);
              ax += vTmp3.x * p.breezeA * breezeMix * (0.4 + 0.6 * Math.abs(w1)) * amp * scaledH;
              az += vTmp3.z * p.breezeA * breezeMix * (0.4 + 0.6 * Math.abs(w1)) * amp * scaledH;
              // 切向微风
              ax += -vTmp3.z * p.breezeB * breezeMix * windMag;
              az += vTmp3.x * p.breezeB * breezeMix * windMag;
              // 旋转离心分层外张（仅水平 XZ，零额外上下果冻抖）：外层羽束甩得更开形成多层羽毛状。
              if (p.category === "hair" && !p.isEarHair && spinSq > 0.2) {
                const rx = p.curr.x - axisAtStep.x;
                const rz = p.curr.z - axisAtStep.z;
                const rLen = Math.hypot(rx, rz);
                // 直线回正力会把绕行中的发束拉向身体内部，补偿其径向分量。
                if (rLen > 0.03 * scaledH && p.orbit > 0) {
                  const nx = rx / rLen, nz = rz / rLen;
                  const dx = p.restWorldPos.x - axisAtStep.x, dz = p.restWorldPos.z - axisAtStep.z;
                  const lostRadius = Math.min(0.16 * scaledH, Math.hypot(dx, dz) - nx*dx - nz*dz);
                  const outward = kRest * lostRadius * Math.min(1.2, p.orbit) * Math.min(1, spinSq/7.5);
                  ax += nx * outward;
                  az += nz * outward;
                }
                const radial = 0.38 + 0.56 * p.longHair;
                const dirX = rLen > 1e-4 ? vTmp3.x * (1-radial) + (rx / rLen) * radial : vTmp3.x;
                const dirZ = rLen > 1e-4 ? vTmp3.z * (1-radial) + (rz / rLen) * radial : vTmp3.z;
                const dNorm = Math.hypot(dirX, dirZ) || 1;
                const centMag =
                  spinSq *
                  (0.024 + 0.17 * p.orbit) *
                  scaledH *
                  (0.45 + 0.55 * p.layerSplay) *
                  Math.pow(p.u, 1.12);
                ax += (dirX / dNorm) * centMag;
                az += (dirZ / dNorm) * centMag;
              }
            }
            p.curr.x += vx + ax * subDtSq;
            p.curr.y += vy + ay * subDtSq;
            // 骨长锁定会把横向位移转成抬升。以动画基准高度为软目标，快转长发适当放开以允许绕身扇开。
            if (p.verticalDrag > 0 && p.category !== "bangs" && !p.isEarHair) {
              const rate = p.category === "hanging" ? (p.isArmRibbon ? 0.85 : 0.08) : p.category === "cloth" ? 1.3 : 0.34;
              const release = p.isArmRibbon ? 0.85 : 0.38 * p.longHair;
              const stiffness = Math.max(0.22, 1 + 0.32 * p.longHair - (release + .84 * trail + .54 * hem) * Math.min(1, spinSq / 18));
              p.curr.y += (p.restWorldPos.y - p.curr.y) * -Math.expm1(-rate * stiffness * dragY * (p.isArmRibbon ? 1 - w : 1) * subDt);
            }
            p.curr.z += vz + az * subDtSq;
            // 沿躯干径向给长发一个随转速变化的软目标。同步平移 Verlet 前一位置，
            // 避免把外展当成额外的甩动速度，随后仍求解骨长、锥角和身体碰撞。
            if ((p.fanOut > 0 || trail > 0) && spinSq > 0.2) {
              const rx = p.curr.x - axisAtStep.x, rz = p.curr.z - axisAtStep.z;
              const radius = Math.hypot(rx, rz);
              if (radius > 0.03 * scaledH) {
                const restR = Math.hypot(p.restWorldPos.x - axisAtStep.x, p.restWorldPos.z - axisAtStep.z);
                const extra = scaledH * (0.14 * p.fanOut + .31 * trail * (.65 + .35 * p.layerSplay)) * fanTurn;
                const shift = T.MathUtils.clamp(restR + extra - radius, 0, extra)
                  * fanStep / radius;
                p.curr.x += rx * shift;
                p.curr.z += rz * shift;
                p.prev.x += rx * shift;
                p.prev.z += rz * shift;
              }
            }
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

            if (skirt && iter === 0) {
              // Ease in extra hair-card clearance. A preset change must not
              // teleport the tips by the full card width in a single substep.
              skirtPressure += (flow.strength * skirtLoadFactor - skirtPressure) * -Math.expm1(-subDt*14);
              skirtContact.clear();
              skirt.fit(scaledH);
            }
            // c) 解析碰撞体推离（头球 + 躯干 + 手臂/肩部 + 腿部，抗起帧弹跳）
            const colPad = scaledH * 0.001;
            for (let i = 0; i < topoOrder.length; i++) {
              const p = particles[topoOrder[i]];
              if (p.isRoot) continue;
              solveContacts(p, wScale, colPad);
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
                  // 带面能侧翻，碰撞按薄边留量。对连续多段的折返再限制总弯曲。
                  vTmp4.copy(p.restDirW).applyQuaternion(qTmp1).lerp(p.restDirW, p.isArmRibbon ? 0.26 : 0.15);
                  if (vTmp4.lengthSq() > 1e-10) vTmp4.normalize();
                  else vTmp4.copy(p.restDirW);
                } else {
                  vTmp4.copy(p.restDirW);
                }
              } else {
                vTmp4.copy(p.restDirW);
              }
              const ribbonCap = -0.12 + 0.44 * p.windAmount;
              if (p.isArmRibbon && vTmp1.y > ribbonCap && p.restDirW.y < -0.35) {
                vTmp1.y = ribbonCap;
                vTmp1.normalize();
                p.curr.copy(par.curr).addScaledVector(vTmp1, p.restLen);
              }
              const cosAng = T.MathUtils.clamp(vTmp1.dot(vTmp4), -1, 1);
              const ang = Math.acos(cosAng);
              if (ang > p.windCone) {
                qTmp1.setFromUnitVectors(vTmp4, vTmp1);
                qTmp2.copy(qId).slerp(qTmp1, p.windCone / ang);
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
              solveContacts(p, wScale, finalColPad);
            }
            for (const i of drapeIndices) pushDrapeContacts(i, wScale, false);
          }

          // 终轮严格骨长锁定（自上而下，保证骨骼写入前零拉丝）
          for (let i = 0; i < topoOrder.length; i++) {
            const p = particles[topoOrder[i]];
            if (p.isRoot) continue;
            const par = particles[p.parentParticle];
            if (p.category === "bangs" || (p.windAmount > 0 && p.isLowerSkirt)) {
              windGuard(p, par);
              if (turn && p.isLowerSkirt) clearLegOnSphere(p, par, wScale, scaledH);
              continue;
            }
            // 接触修正可能使薄带连续翻折。末轮按段限制抬升，同时允许旋转时顺滑脱离大腿外侧。
            if (p.isArmRibbon && p.restDirW.y < -0.55) {
              vTmp1.copy(p.curr).sub(par.curr);
              const horizontal = Math.hypot(vTmp1.x, vTmp1.z);
              const slope = T.MathUtils.lerp(0.50 - Math.min(0.28, Math.abs(p.yawRate) * 0.045),
                -0.32, p.windAmount * (0.4 + 0.6 * p.u));
              const maxRise = -slope * horizontal / Math.sqrt(1 - slope * slope);
              if (vTmp1.y > maxRise) p.curr.y = par.curr.y + maxRise;
            }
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
            const capTip = (p.category === "hanging" || p.longHair > 0) &&
              (p.windAmount > 0 || windingDown) && p.restLen > 1e-6;
            if (capTip) limitTipStep(p, par, scaledH, subDt);
            if (p.windAmount > 0 && (p.category === "hanging" || p.category === "hair")) {
              if (skirt && skirtContact.has(p)) {
                // The final bone-length projection must not undo the skirt contact.
                vTmp1.copy(p.curr);
                if (skirt.push(p,skirtLoad(p),skirtWidth(p,wScale))) {
                  vTmp2.subVectors(p.curr,skirt.center);
                  vTmp2.y=0;
                  vTmp2.normalize();
                  const minDot = vTmp3.subVectors(p.curr,par.curr).dot(vTmp2)/p.restLen;
                  vTmp1.sub(par.curr).normalize();
                  limitDirection(vTmp1,vTmp2,Math.min(0.98,minDot));
                  p.curr.copy(par.curr).addScaledVector(vTmp1,p.restLen);
                }
              }
              clearLegOnSphere(p, par, wScale, scaledH);
              if (backStrand(p) && p.restLen > 1e-6) {
                const gap = rearHair.gap(p, hairWidth(p, wScale));
                if (gap < 0) {
                  vTmp1.subVectors(p.curr, par.curr).normalize();
                  limitDirection(vTmp1, vTmp2.copy(vWorldFwd).negate(),
                    Math.min(1, -vTmp1.dot(vWorldFwd) - gap / p.restLen));
                  p.curr.copy(par.curr).addScaledVector(vTmp1, p.restLen);
                }
              }
            }
            if (turn && (p.category === "cloth" || p.category === "tail" || p.category === "hanging" || p.longHair > 0))
              clearLegOnSphere(p, par, wScale, scaledH);
            if (p.category === "hair") clearShoulderOnSphere(p, par);
          }

          stepFrom.copy(stepTo);
          if (s === subSteps - 1) prevRootPos.copy(vRootPos);
          // 吸收 PBD 约束强行改写的位置偏移，避免其转化为下一子步的假弹射速度。
          for (let i = 0; i < topoOrder.length; i++) {
            const p = particles[topoOrder[i]];
            if (p.isRoot) continue;
            const cx = p.curr.x - p.preSolvePos.x;
            const cy = p.curr.y - p.preSolvePos.y;
            const cz = p.curr.z - p.preSolvePos.z;
            const onSkirt = skirt && skirtContact.has(p);
            const absXZ = onSkirt ? 0.96 : p.isArmRibbon
              ? 0.36
              : p.category === "hair"
                ? p.longHair > 0
                  ? T.MathUtils.lerp(0.76, 0.52, p.longHair * p.u * (0.45 + 0.55 * p.layerSplay))
                  : T.MathUtils.lerp(0.78, 0.58, p.layerSplay * Math.min(1, p.u * 1.4))
                : p.category === "bangs"
                  ? 0.78
                  : 0.62;
            const absY = onSkirt ? 0.95 : p.isArmRibbon
              ? 0.68
              : p.category === "hair" || p.category === "bangs"
                ? 0.9 - 0.18 * p.windAmount
                : 0.8;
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
          parObj.matrixWorld.decompose(vTmpA, qLiveP, vTmpScale);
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
        // 沿切线施加有限扭转。只写入相邻两段的差值，避免按骨骼数累积。
        const twist = p.isArmRibbon && p.parentParticle >= 0 && p.childParticles.length === 1
          ? ribbonRoll(p) - ribbonRoll(particles[p.parentParticle]) : 0;
        if (ang > 1e-5 || Math.abs(twist) > 1e-6) {
          qTmp2.setFromUnitVectors(vTmp2, vTmp1);
          if (twist) qTmp2.premultiply(qTmp3.setFromAxisAngle(vTmp1, twist));
          if (p.childParticles.length >= 2 && ang > 25 * DEG) {
            // Preserve the target quaternion at the cone limit. Copying
            // identity into the target first snaps the entire fork to rest.
            qTmp2.slerp(qId, 1 - (25 * DEG) / ang);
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
    }
    for (const gi of secondaryGrantOrder) {
      const r = rests[gi],
        g = r.grant!,
        parent = rests[g.parentIndex];
      if (g.affectRotation) {
        qParentDelta.copy(parent.bone.quaternion).multiply(qEyeInv.copy(parent.quat).invert());
        scaleQuat(qParentDelta, g.ratio, qScaled);
        r.bone.quaternion.copy(qScaled).multiply(r.quat);
      }
      if (g.affectPosition) {
        vDelta.copy(parent.bone.position).sub(parent.pos);
        r.bone.position.copy(r.pos).addScaledVector(vDelta, g.ratio);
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
      const hair = p.category === "hair" && !p.isEarHair;
      const ribbon = p.category === "hanging";
      const cloth = p.category === "cloth";
      const strand = hair || ribbon;
      const tip = T.MathUtils.smoothstep(p.u, 0.12, 1);
      const layer = hair ? p.layerSplay : 1;
      const freq = p.baseFreq * feel.snappy * swingFreqScale *
        (strand ? Math.sqrt(feel.shape) : 1) *
        (hair && p.longHair > 0 ? T.MathUtils.lerp(1.0, 0.88, p.longHair * tip * tip) : 1);
      // 长发由根到梢连续放软，既保留停转后的延续与回摆，又在 1s 内干净收敛。
      const hairTargetZeta = p.longHair > 0
        ? T.MathUtils.lerp(p.baseZeta, T.MathUtils.lerp(0.64, 0.50, layer), p.longHair * tip)
        : p.baseZeta;
      const zeta = strand
        ? T.MathUtils.clamp(
            (ribbon ? p.baseZeta + 0.08 : hairTargetZeta) +
              (feel.steady - DEFAULT_CATEGORY_FEEL[p.category].steady) * 0.81,
            0.22,
            1.15,
          )
        : T.MathUtils.lerp(0.24, 1.05, feel.steady);
      p.follow = p.category === "tail" ? (hairSegments.length ? 0.8 : 0.78)
        : cloth ? p.coRotate + 0.10 * tip
        : ribbon ? T.MathUtils.clamp(p.coRotate + (1 - p.coRotate) * (0.48 - 0.16 * feel.tipLag) * tip, 0.18, 0.95)
        : hair ? T.MathUtils.clamp(p.coRotate + tip * (0.04 - 0.18 * feel.tipLag * (0.4 + 0.6 * layer)), 0.14, 0.95)
        : p.coRotate;
      p.lagTime = strand ? feel.tipLag * tip * tip * (ribbon ? 0.11 : 0.062 + layer * 0.056) : 0;
      p.orbit = p.longHair * tip * feel.orbit;
      p.fanOut = hair ? (feel.fanOut ?? 0) * p.longHair * tip * (0.55 + 0.45 * layer) : 0;
      p.localBend = strand ? tip * (ribbon ? 0.32 : 0.18 + 0.24 * p.longHair) : 0;
      p.verticalDrag = p.category === "bangs" ? 14 :
        feel.verticalDamping * (p.category === "hair" ? 14 : ribbon ? (p.isArmRibbon ? 11 : 6) : cloth ? 12 : 0);
      // 贴发软带有独立的发束接触约束，以原始轮廓为展开中点。
      // 臂旁丝带无此支撑，需额外横向弧度和更强的垂直抑制。
      p.drapeScale = p.isArmRibbon ? feel.drape : feel.drape * (1.05 / 0.68);
      p.spread = p.isArmRibbon ? feel.spread : (feel.spread - 0.35) * 0.5;
      p.waveScale = ribbon ? feel.wave * (p.isArmRibbon ? 1 : 0.38) : 0;
      const rdScale = hair && p.longHair > 0 ? T.MathUtils.lerp(1.0, 0.44, p.longHair * tip) : 1;
      p.freq = freq;
      p.damp = 2 * zeta * freq + p.baseRd * 1.1 * rdScale;
      p.maxConeRad = p.baseMaxConeRad * T.MathUtils.clamp(feel.swing, 0.25, 1.85);
      p.gravityScale = p.baseGravityScale * feel.weight;
      // The weight slider already scales gravity. Bound its secondary effect
      // on fabric acceleration so a zero-weight preset stays finite.
      const fabric = ribbon || p.isLowerSkirt;
      const weightScale = fabric ? T.MathUtils.clamp(
        Math.sqrt((DEFAULT_CATEGORY_FEEL[p.category].weight + 0.4) / (feel.weight + 0.4)),
        0.75, 1.3,
      ) : 1;
      p.windSens = feel.windSens * weightScale;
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
    if (action) {
      action.reset();
      morphs.setAction(0, 0, 0);
    }
    restoreBones();
    clearSecondary();
    morphs.setAutoBlink(0);
    morphs.apply();
    elapsed = 0;
    smoothYaw = 0;
    smoothPitch = 0;
    smoothEyeYaw = 0;
    smoothEyePitch = 0;
    gazeYaw=gazePitch=naturalYaw=naturalPitch=0;
    gazePending=!!manualGaze;
    active = false;
  }

  return {
    action,
    turnRig,
    bones: bones.length,
    expressions: morphs.expressions,
    panels: morphs.panels,
    unsafePresetIndices: morphs.unsafePresetIndices,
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
    setManualEyeGaze(yaw, pitch) {
      if (!Number.isFinite(yaw) || !Number.isFinite(pitch) || (!paired && rig.eyes === undefined)) return;
      manualGaze = {
        yaw: T.MathUtils.clamp(yaw, -0.22, 0.22),
        pitch: T.MathUtils.clamp(pitch, -0.16, 0.16),
      };
      gazePending = true;
    },
    clearManualEyeGaze() {
      if (!manualGaze) return;
      manualGaze = undefined;
      gazePending = true;
    },
    get gazePending() {
      return gazePending;
    },
    stepPausedGaze,
    getEyePositions(left, right) {
      if (rig.leftEye === undefined || rig.rightEye === undefined) return false;
      bones[rig.leftEye].getWorldPosition(left);
      bones[rig.rightEye].getWorldPosition(right);
      return true;
    },
    setSpinOmega(omega) {
      rawSpinOmega = Number.isFinite(omega) ? T.MathUtils.clamp(omega, -10, 10) : 0;
    },
    setSpinActive(on) {
      spinActive = !!on;
    },
    setTime(seconds) {
      release.clear();
      frozen = simulatedStand = false;
      elapsed = Math.max(0, seconds);
      verletReady = false;
      hasPrevRoot = false;
      yawOmegaSmooth = 0;
      recentFan = 0;
      prevChestOmega = 0;
      prevChestAbsOmega = 0;
      for (const cg of chestGroups) cg.hasPrev = false;
    },
    resetSecondary,
    resetPose,
    update(dt, opts, camera, root) {
      // 钳制单帧步长 <= 0.05s，防止切后台回来或卡顿引发大幅跃变/炸模。
      if (!opts.standPose && action?.active) {
        action.reset();
        morphs.setAction(0, 0, 0);
      }
      const seeking = !!action?.seeking;
      const clampedDt = seeking ? 0 : T.MathUtils.clamp(dt, 0, 0.05);
      // 暂停时保持整套局部姿态，包括站姿、视线、布料和发梢。相机、材质及表情仍可单独调整。
      if (!seeking && !opts.idle && opts.standPose && simulatedStand) {
        frozen = true;
        stepPausedGaze(clampedDt, root);
        morphs.apply();
        root.updateMatrixWorld(true);
        return true;
      }
      if (frozen && opts.idle && hasPrevRoot) {
        // 定格时可能转过人物或在导出期间归正舞台。同步世界空间历史，避免恢复时追赶旧位置。
        root.getWorldQuaternion(qRoot);
        vTmp1.set(0, 0, 1).applyQuaternion(qRoot);
        const yaw = Math.atan2(vTmp1.x, vTmp1.z);
        if (Math.abs(yaw - prevRootYaw) > 1e-8) {
          root.getWorldPosition(vRootPos);
          qResidual.setFromAxisAngle(vWorldUp, yaw - prevRootYaw);
          for (const p of particles) {
            p.curr.sub(vRootPos).applyQuaternion(qResidual).add(vRootPos);
            p.prev.sub(vRootPos).applyQuaternion(qResidual).add(vRootPos);
            p.prevRestWorldPos.sub(vRootPos).applyQuaternion(qResidual).add(vRootPos);
          }
          prevRootYaw = yaw;
        }
      }
      frozen = false;
      if (!opts.idle && !opts.standPose && !manualGaze && !gazePending && !drapeIndices.length && !armRibbonIndices.length) {
        if (active) {
          resetPose();
          root.updateMatrixWorld(true);
          return true;
        }
        return false;
      }

      active = true;
      const move = opts.idle || seeking;
      if (opts.standPose && move && opts.runActions !== false) action?.advance(clampedDt);
      const wave = action?.frame.face.wave ?? 0,
        think = action?.frame.face.think ?? 0,
        fold = action?.frame.face.fold ?? 0;
      simulatedStand = move && opts.standPose && (clampedDt > 0 || simulatedStand);
      if (move) elapsed += clampedDt;
      const amp = move
        ? T.MathUtils.clamp(opts.strength, 0, 1.5) *
          (action?.breathing === false ? 1 - wave - think - fold : 1)
        : 0;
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
      targetYaw *= 1 - think;
      targetPitch *= 1 - think;
      const headAlpha = clampedDt === 0 ? 1 : 1 - Math.exp(-clampedDt * 6);
      const eyeAlpha = clampedDt === 0 ? 1 : 1 - Math.exp(-clampedDt * 14);
      smoothYaw = T.MathUtils.lerp(smoothYaw, targetYaw, headAlpha);
      smoothPitch = T.MathUtils.lerp(smoothPitch, targetPitch, headAlpha);
      smoothEyeYaw = T.MathUtils.lerp(smoothEyeYaw, targetEyeYaw, eyeAlpha);
      smoothEyePitch = T.MathUtils.lerp(smoothEyePitch, targetEyePitch, eyeAlpha);

      restoreBones();

      const turn = opts.turnPose;
      if (turn) {
        for (const [index, rotation] of turn.rotations) {
          const r = rests[index];
          qInvP.copy(r.parentRestWorldQuat).invert();
          r.bone.quaternion.copy(qInvP).multiply(rotation).multiply(r.parentRestWorldQuat).multiply(r.quat);
        }
      }
      const hasSpine2 = rig.upperBody2 !== undefined;
      const spinePitch = -0.056 * bLift * amp + .046 * (turn?.sink ?? 0);
      const spineRoll = 0.032 * sway * amp + 0.031 * wave - 0.025 * think + (turn?.lean ?? 0);
      const spineYaw = 0.028 * swaySlow * amp + 0.074 * wave - 0.053 * fold + (turn?.chest ?? 0);

      applyDelta(
        rig.upperBody,
        spinePitch * (hasSpine2 ? 0.42 : 1),
        spineYaw * 0.55 + (!hasSpine2 && turn ? 0.45 * turn.chest : 0),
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
      const shoulderLift = 0.048 * breathShoulder * breathMod * amp * (1 - 0.84 * (think + fold));
      applyDelta(rig.leftShoulder, 0, 0, shoulderLift);
      applyDelta(rig.rightShoulder, 0, 0, -shoulderLift);
      const armCounter = 0.02 * breathShoulder * breathMod * amp;
      const swing = turn?.swing ?? 0, spread = turn?.spread ?? 0;
      const standL = opts.standPose ? leftDrop : 0;
      const standR = opts.standPose ? rightDrop : 0;
      applyDelta(
        rig.leftArm,
        0.012 * sway * amp + (opts.standPose ? armPitch[0] : 0) - swing * (1 - lift(0)),
        0,
        -standL - armCounter + spread * (1 - lift(0)),
      );
      applyDelta(
        rig.rightArm,
        -0.012 * sway * amp + (opts.standPose ? armPitch[1] : 0) + swing * (1 - lift(1)),
        0,
        standR + armCounter - spread * (1 - lift(1)),
      );
      if (opts.standPose) {
        for (const [i, q] of handPose) bones[i].quaternion.multiply(q);
        if (action?.active) armActions?.apply(action.frame);
      }

      if (hangingRoots.length) {
        root.updateMatrixWorld(true);
        root.getWorldQuaternion(qRootInv).invert();
        for (const hr of hangingRoots) {
          const r = rests[hr.index];
          bones[hr.parentIndex].getWorldQuaternion(qLiveP).premultiply(qRootInv);
          qInvRestP.copy(hr.restParentWorldQuat).invert();
          qParentDelta.copy(qLiveP).multiply(qInvRestP).invert();
          const raised = lift(armActions?.sideOf(hr.parentIndex));
          qScaled.identity().slerp(qParentDelta, hr.weight * (1 - raised));
          qLocal.copy(qInvRestP).multiply(qScaled).multiply(hr.restParentWorldQuat);
          r.bone.quaternion.copy(qLocal).multiply(r.quat);
        }
      }

      // Keep a hand at the chin close to the cheek during a thinking pose.
      const lead = (turn?.lead ?? 0) * (1 - .86 * think);
      const tracking = 1 - (turn?.weight ?? 0);
      const neckYaw = (0.024 * headTurn + smoothYaw * 0.4 * tracking) * amp + lead * .4;
      const neckPitch = (0.028 * bLift + 0.012 * headNod + smoothPitch * 0.4) * amp;
      const neckRoll = (-0.028 * sway + 0.014 * headTilt) * amp;
      applyDelta(rig.neck, neckPitch, neckYaw, neckRoll);

      const headYaw = (0.032 * headTurn + smoothYaw * 0.6 * tracking) * amp + lead * (rig.neck === undefined ? 1 : .6);
      const headPitch = (0.024 * bLift + 0.016 * headNod + smoothPitch * 0.6) * amp;
      const headRoll = (0.028 * headTilt - 0.012 * sway) * amp;
      applyDelta(
        rig.head,
        headPitch + 0.066 * think - 0.043 * fold + .038 * (turn?.sink ?? 0),
        headYaw - 0.08 * think - 0.046 * wave,
        headRoll + 0.104 * think + 0.088 * wave,
      );

      naturalPitch = T.MathUtils.clamp(smoothEyePitch - headPitch * 0.15, -0.14, 0.14);
      naturalYaw = T.MathUtils.clamp(smoothEyeYaw, -0.2, 0.2);
      naturalYaw = T.MathUtils.lerp(naturalYaw, 0.115, think);
      naturalPitch = T.MathUtils.lerp(naturalPitch, -0.113, think);
      if (turn) naturalYaw = naturalYaw * tracking + turn.gaze;
      driveEyes(clampedDt);

      solveGrants();

      if (particles.length || chestGroups.length) {
        if (move) {
          root.updateMatrixWorld(true);
          stepVerletAndChest(clampedDt, t, amp, breathSlope, sway, camera, root, turn);
        } else {
          if (!opts.standPose) clearSecondary();
          else verletReady = false; // 首次静态站姿需要按新肩臂位置计算垂落，定格帧已在 update 入口返回。
          if (drapeIndices.length || armRibbonIndices.length) {
            root.updateMatrixWorld(true);
            stepVerletAndChest(0, t, 0, 0, 0, camera, root);
          }
        }
      }

      if (action) {
        action.seeking = false;
        if (action.expression) morphs.setAction(wave, think, fold);
        else morphs.setAction(0, 0, 0);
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
        particleResets: springSummary.particleResets,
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
    setWindConfig(cfg) { wind = sanitizeWindConfig(cfg); },
    getWindConfig() { return { ...wind }; },
    get windReleasing() { return wind.strength <= WIND_EPS && release.active; },
    visitCollisionShapes(sink) {
      const scale = bones[rig.head ?? rig.upperBody ?? 0]?.getWorldScale(vTmpScale).y ?? 1;
      if (skirt && lowerBodyIdx !== undefined) {
        // Frozen poses may still be turned for inspection. Recenter without
        // advancing the simulation or invalidating the previous Verlet state.
        const pelvis = vTmp1.setFromMatrixPosition(bones[lowerBodyIdx].matrixWorld);
        if (verletReady) skirt.visit(sink, pelvis);
        else {
          const display = new SkirtEnvelope(
            lowerCloth.map((p) => {
              const curr = new T.Vector3().setFromMatrixPosition(bones[p.boneIndex].matrixWorld);
              return { curr, restWorldPos: curr };
            }),
          );
          display.center.copy(pelvis);
          display.fit(bodyH * scale);
          display.visit(sink, pelvis);
        }
      }
      if (headCollider) {
        vTmp1.copy(headCollider.localOffset).applyMatrix4(bones[headCollider.boneIndex].matrixWorld);
        sink.capsule(vTmp1, vTmp1, headCollider.radius * scale);
      }
      for (const cap of [torsoCollider, ...armColliders, ...legColliders])
        if (cap) {
          vTmp1.setFromMatrixPosition(bones[cap.boneA].matrixWorld);
          vTmp2.setFromMatrixPosition(bones[cap.boneB].matrixWorld);
          sink.capsule(vTmp1, vTmp2, cap.radius * scale);
        }
    },
    get simulationTime() { return elapsed; },
    get windHeight() { return bodyH * lastWScale; },
    getPhysicsConfig() {
      return sanitizePhysicsConfig(activePhysCfg);
    },
    dispose() {
      morphs.dispose();
    },
  };
}
