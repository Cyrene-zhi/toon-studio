import * as T from "three";
import type { Pmx, PmxBoneInfo } from "@noname0310/mmd-parser";
import type { VRM, VRMHumanBoneName } from "@pixiv/three-vrm";
import { createMmdMotion, type MmdMotionController, type MorphController } from "./mmdMotion";

export type GenericRigSummary = {
  source: "vrm" | "skinned";
  boneCount: number;
  mappedHumanoid: number;
  dynamicBoneCount: number;
  morphCount: number;
};

const VRM_TO_MMD: Partial<Record<VRMHumanBoneName, string>> = {
  hips: "下半身",
  spine: "上半身",
  chest: "上半身2",
  upperChest: "上半身3",
  neck: "首",
  head: "頭",
  leftEye: "左目",
  rightEye: "右目",
  leftShoulder: "左肩",
  rightShoulder: "右肩",
  leftUpperArm: "左腕",
  rightUpperArm: "右腕",
  leftLowerArm: "左ひじ",
  rightLowerArm: "右ひじ",
  leftHand: "左手首",
  rightHand: "右手首",
  leftUpperLeg: "左足",
  rightUpperLeg: "右足",
  leftLowerLeg: "左ひざ",
  rightLowerLeg: "右ひざ",
  leftFoot: "左足首",
  rightFoot: "右足首",
};

const HUMANOID_NAME_RULES: [RegExp, string][] = [
  [/^(?:hips|pelvis|lowerbody|下半身)$/, "下半身"],
  [/^(?:spine|spine01|spine1|upperbody|上半身)$/, "上半身"],
  [/^(?:chest|spine02|spine2|upperbody2|上半身2)$/, "上半身2"],
  [/^(?:upperchest|spine03|spine3|upperbody3|上半身3)$/, "上半身3"],
  [/^(?:neck|neck01|首)$/, "首"],
  [/^(?:head|頭|头)$/, "頭"],
  [/^(?:lefteye|eyel|左目|左眼)$/, "左目"],
  [/^(?:righteye|eyer|右目|右眼)$/, "右目"],
  [/^(?:leftshoulder|shoulderl|claviclel|leftclavicle|左肩)$/, "左肩"],
  [/^(?:rightshoulder|shoulderr|clavicler|rightclavicle|右肩)$/, "右肩"],
  [/^(?:leftarm|leftupperarm|upperarml|arml|左腕)$/, "左腕"],
  [/^(?:rightarm|rightupperarm|upperarmr|armr|右腕)$/, "右腕"],
  [/^(?:leftforearm|leftlowerarm|lowerarml|forearml|leftelbow|elbowl|左ひじ|左肘)$/, "左ひじ"],
  [/^(?:rightforearm|rightlowerarm|lowerarmr|forearmr|rightelbow|elbowr|右ひじ|右肘)$/, "右ひじ"],
  [/^(?:lefthand|handl|leftwrist|wristl|左手首)$/, "左手首"],
  [/^(?:righthand|handr|rightwrist|wristr|右手首)$/, "右手首"],
  [/^(?:leftupleg|leftupperleg|uplegl|thighl|leftthigh|左足)$/, "左足"],
  [/^(?:rightupleg|rightupperleg|uplegr|thighr|rightthigh|右足)$/, "右足"],
  [/^(?:leftleg|leftlowerleg|lowerlegl|calfl|shinl|leftcalf|leftknee|左ひざ|左膝)$/, "左ひざ"],
  [/^(?:rightleg|rightlowerleg|lowerlegr|calfr|shinr|rightcalf|rightknee|右ひざ|右膝)$/, "右ひざ"],
  [/^(?:leftfoot|footl|leftankle|anklel|左足首)$/, "左足首"],
  [/^(?:rightfoot|footr|rightankle|ankler|右足首)$/, "右足首"],
];

const SECONDARY_RE =
  /(?:hair|bangs|fringe|pony|twin|braid|ahoge|skirt|dress|cloth|hem|ribbon|bow|sash|scarf|cape|cloak|sleeve|tail|bust|breast|boob|oppai|chichi|wing|feather|ear|髪|髮|发|前发|裙|纱|紗|带|帶|尾|胸|乳|袖|翼|羽|耳|スカート|リボン|マント|ケープ|ヘア|ツインテ|ポニテ)/i;

const CORE_EXCLUDE_RE =
  /^(?:下半身|上半身\d?|首|頭|両目|左目|右目|左肩|右肩|左腕|右腕|左ひじ|右ひじ|左手首|右手首|左足|右足|左ひざ|右ひざ|左足首|右足首)$/;

const EYE_MORPH_RE = /(?:blink|まばたき|瞬|ウィンク|wink|eye|瞳|目|笑い|なごみ|じと目)/i;

function stripRigPrefix(raw: string) {
  return raw
    .normalize("NFKC")
    .trim()
    .replace(/^(?:mixamorig\d*[:_]|Armature\||Bip\d+[\s_]|ValveBiped[_:]|J_Bip_[CLR]_)/i, "")
    .replace(/^(?:CC_Base_|DEF-|MCH-|ORG-)/i, "")
    .replace(/[\s_.-]+/g, "")
    .toLowerCase();
}

function canonicalBoneName(raw: string, vrmRole?: VRMHumanBoneName): string {
  if (vrmRole && VRM_TO_MMD[vrmRole]) return VRM_TO_MMD[vrmRole]!;
  // 保留 J_Bip_L_ / J_Bip_R_ 等前缀中的左右信息再做标准化匹配。
  const lower = raw.normalize("NFKC").trim();
  const lrPrefix = /^J_Bip_([LR])_/i.exec(lower)?.[1]?.toLowerCase();
  const stripped = stripRigPrefix(lower);
  const candidate = lrPrefix ? (lrPrefix === "l" ? "left" : "right") + stripped : stripped;
  for (const [re, target] of HUMANOID_NAME_RULES) {
    if (re.test(candidate)) return target;
  }
  return raw;
}

/** 将 SkinnedMesh 的 morphTargetDictionary / morphTargetInfluences 适配为统一 MorphController */
export function createGenericMorphController(
  meshes: T.SkinnedMesh[],
): MorphController {
  type TargetRef = { mesh: T.SkinnedMesh; idx: number };
  const map = new Map<string, TargetRef[]>();
  const names: string[] = [];
  for (const mesh of meshes) {
    const dict = mesh.morphTargetDictionary;
    const infl = mesh.morphTargetInfluences;
    if (!dict || !infl) continue;
    for (const [name, idx] of Object.entries(dict)) {
      if (idx < 0 || idx >= infl.length) continue;
      let list = map.get(name);
      if (!list) {
        list = [];
        map.set(name, list);
        names.push(name);
      }
      list.push({ mesh, idx });
    }
  }
  const activeWeights = new Map<number, number>();
  let singleIdx = -1;
  let singleW = 0;
  let combo: { index: number; weight: number }[] = [];
  let comboScale = 1;
  let blinkAmt = 0;
  const blinkIdx = names.findIndex((n) => /^(?:blink|まばたき|眨眼)$/i.test(n.trim()));
  const panelOf = (name: string) =>
    EYE_MORPH_RE.test(name) ? 2 : /(?:mouth|aa|ih|ou|ee|oh|a|i|u|e|o|あ|い|う|え|お|口)/i.test(name) ? 3 : 1;

  const apply = () => {
    activeWeights.clear();
    for (const refs of map.values()) {
      for (const r of refs) r.mesh.morphTargetInfluences![r.idx] = 0;
    }
    for (const { index: i, weight: v } of combo) {
      if (i >= 0 && i < names.length && v > 0)
        activeWeights.set(i, Math.min(1, v * comboScale));
    }
    if (singleIdx >= 0 && singleIdx < names.length && singleW > 0)
      activeWeights.set(singleIdx, Math.min(1, singleW));
    if (blinkIdx >= 0 && blinkAmt > 0) {
      const cur = activeWeights.get(blinkIdx) ?? 0;
      activeWeights.set(blinkIdx, Math.max(cur, Math.min(1, blinkAmt)));
    }
    for (const [i, w] of activeWeights) {
      const refs = map.get(names[i]);
      if (refs) for (const r of refs) r.mesh.morphTargetInfluences![r.idx] = w;
    }
  };

  return {
    expressions: names,
    panels: names.map(panelOf),
    hasBlink: blinkIdx >= 0,
    unsafePresetIndices: new Set<number>(),
    setCombo(weights: { index: number; weight: number }[], scale: number) {
      combo = weights.slice();
      comboScale = Number.isFinite(scale) ? Math.max(0, Math.min(1, scale)) : 1;
    },
    setManual(index: number, amount: number) {
      singleIdx = index;
      singleW = Number.isFinite(amount) ? Math.max(0, Math.min(1, amount)) : 0;
    },
    setAction() {
      /* 通用 morph 暂不强行覆盖非标准脸型表情 */
    },
    setAutoBlink(amount: number) {
      blinkAmt = Number.isFinite(amount) ? Math.max(0, Math.min(1, amount)) : 0;
    },
    apply,
    reset() {
      singleIdx = -1;
      singleW = 0;
      combo = [];
      comboScale = 1;
      blinkAmt = 0;
      apply();
    },
    dispose() {
      activeWeights.clear();
    },
  };
}

/**
 * 从非 PMX 的 Three.js 层级（VRM / GLB / FBX）提取统一骨骼与蒙皮输入，
 * 复用现有 Verlet/PBD 物理、风场、基础动作 IK 与转身求解器。
 */
export function buildGenericRig(
  root: T.Object3D,
  vrm?: VRM,
): {
  mmd: MmdMotionController;
  summary: GenericRigSummary;
  boneNames: string[];
} | null {
  root.updateMatrixWorld(true);
  const skinnedMeshes: T.SkinnedMesh[] = [];
  root.traverseVisible((o) => {
    if (o instanceof T.SkinnedMesh && o.skeleton?.bones?.length && o.geometry?.attributes?.position) {
      skinnedMeshes.push(o);
    }
  });
  if (!skinnedMeshes.length) return null;

  // VRM 人形骨映射反查表（直接依赖标准 humanoid，无需猜原始骨名）
  const vrmRoleOf = new Map<T.Object3D, VRMHumanBoneName>();
  if (vrm?.humanoid) {
    for (const role of Object.keys(VRM_TO_MMD) as VRMHumanBoneName[]) {
      const node = vrm.humanoid.getRawBoneNode(role);
      if (node) vrmRoleOf.set(node, role);
    }
  }

  // 汇总并去重全部骨骼，保持稳定顺序
  const bones: T.Bone[] = [];
  const boneIndex = new Map<T.Bone, number>();
  for (const mesh of skinnedMeshes) {
    for (const b of mesh.skeleton.bones) {
      if (b && !boneIndex.has(b)) {
        boneIndex.set(b, bones.length);
        bones.push(b);
      }
    }
  }
  if (bones.length < 4) return null;

  // 计算每个骨骼相对最近骨骼祖先的 parentIndex
  const parentIndices = bones.map((b) => {
    let cur = b.parent;
    while (cur && cur !== root) {
      if (cur instanceof T.Bone && boneIndex.has(cur)) return boneIndex.get(cur)!;
      cur = cur.parent;
    }
    return -1;
  });

  const boneNames = bones.map((b) =>
    canonicalBoneName(b.name, vrmRoleOf.get(b)),
  );
  const mappedHumanoid = boneNames.filter((n) => CORE_EXCLUDE_RE.test(n)).length;

  // 若无 VRM humanoid 且未识别出任何关键人体骨骼也没有明显次级链，跳过以免误伤刚性机械道具
  const hasSecondaryName = boneNames.some((n) => SECONDARY_RE.test(n));
  if (mappedHumanoid < 2 && !hasSecondaryName) return null;

  const rootInv = root.matrixWorld.clone().invert();
  const relMat = new T.Matrix4();
  const normalMat = new T.Matrix3();
  const tmpV = new T.Vector3();

  // 转换顶点、法线、蒙皮权重与面索引至 root 局部静止空间
  const vertices: Pmx["vertices"] = [];
  const faces: Pmx["faces"] = [];
  const materials: Pmx["materials"] = [];
  const boneWorldPos = bones.map((b) => {
    b.getWorldPosition(tmpV).applyMatrix4(rootInv);
    return [tmpV.x, tmpV.y, tmpV.z] as [number, number, number];
  });

  for (const mesh of skinnedMeshes) {
    const geo = mesh.geometry;
    const posAttr = geo.getAttribute("position") as T.BufferAttribute;
    const nrmAttr = geo.getAttribute("normal") as T.BufferAttribute | undefined;
    const uvAttr = geo.getAttribute("uv") as T.BufferAttribute | undefined;
    const siAttr = geo.getAttribute("skinIndex") as T.BufferAttribute | undefined;
    const swAttr = geo.getAttribute("skinWeight") as T.BufferAttribute | undefined;
    if (!siAttr || !swAttr) continue;

    relMat.multiplyMatrices(rootInv, mesh.matrixWorld);
    normalMat.getNormalMatrix(relMat);
    const baseVert = vertices.length;
    const remap = mesh.skeleton.bones.map((b) => boneIndex.get(b) ?? 0);

    for (let i = 0; i < posAttr.count; i++) {
      tmpV.fromBufferAttribute(posAttr, i).applyMatrix4(relMat);
      const px = tmpV.x, py = tmpV.y, pz = tmpV.z;
      let nx = 0, ny = 1, nz = 0;
      if (nrmAttr) {
        tmpV.fromBufferAttribute(nrmAttr, i).applyMatrix3(normalMat).normalize();
        nx = tmpV.x; ny = tmpV.y; nz = tmpV.z;
      }
      const u = uvAttr ? uvAttr.getX(i) : 0;
      const v = uvAttr ? uvAttr.getY(i) : 0;
      const sIdx: [number, number, number, number] = [0, 0, 0, 0];
      const sW: [number, number, number, number] = [0, 0, 0, 0];
      let sumW = 0;
      for (let k = 0; k < 4; k++) {
        const localBi = Math.round(siAttr.getComponent(i, k));
        const w = Math.max(0, swAttr.getComponent(i, k) || 0);
        if (w > 0 && localBi >= 0 && localBi < remap.length) {
          sIdx[k] = remap[localBi];
          sW[k] = w;
          sumW += w;
        }
      }
      if (sumW > 1e-6) {
        for (let k = 0; k < 4; k++) sW[k] /= sumW;
      }
      vertices.push({
        position: [px, py, pz],
        normal: [nx, ny, nz],
        uv: [u, v],
        auvs: [0, 0, 0, 0],
        type: 1,
        skinIndices: sIdx,
        skinWeights: sW,
        edgeRatio: 1,
      });
    }

    const idxAttr = geo.index;
    const count = idxAttr ? idxAttr.count : posAttr.count;
    let faceCount = 0;
    for (let i = 0; i + 2 < count; i += 3) {
      const a = baseVert + (idxAttr ? idxAttr.getX(i) : i);
      const b = baseVert + (idxAttr ? idxAttr.getX(i + 1) : i + 1);
      const c = baseVert + (idxAttr ? idxAttr.getX(i + 2) : i + 2);
      if (a < vertices.length && b < vertices.length && c < vertices.length) {
        faces.push({ indices: [a, b, c] });
        faceCount++;
      }
    }
    if (faceCount > 0) {
      const matName = Array.isArray(mesh.material)
        ? mesh.material[0]?.name || mesh.name || "material"
        : mesh.material?.name || mesh.name || "material";
      materials.push({
        name: matName,
        englishName: matName,
        diffuse: [1, 1, 1, 1],
        specular: [0, 0, 0],
        shininess: 0,
        ambient: [0.5, 0.5, 0.5],
        flag: 0,
        edgeColor: [0, 0, 0, 1],
        edgeSize: 0,
        textureIndex: -1,
        envTextureIndex: -1,
        envFlag: 0,
        toonFlag: 0,
        toonIndex: -1,
        comment: "",
        faceCount,
      });
    }
  }

  if (!vertices.length || !faces.length) return null;

  const pmxBones: PmxBoneInfo[] = bones.map((b, i) => ({
    name: boneNames[i],
    englishName: b.name,
    position: boneWorldPos[i],
    parentIndex: parentIndices[i],
    transformationClass: 0,
    flag: 0,
    offsetPosition: [0, 0, 0],
  })) as unknown as PmxBoneInfo[];

  // 合成刚体标记：为非核心人体骨骼中的次级链（头发/刘海/裙摆/飘带/尾巴/胸骨）开启物理求解
  const children: number[][] = Array.from({ length: bones.length }, () => []);
  parentIndices.forEach((p, i) => {
    if (p >= 0) children[p].push(i);
  });
  const dynamicSet = new Set<number>();
  const isHumanoidCore = (i: number) => CORE_EXCLUDE_RE.test(boneNames[i]);
  for (let i = 0; i < bones.length; i++) {
    if (isHumanoidCore(i)) continue;
    const n = boneNames[i];
    const hasChild = children[i].length > 0;
    const par = parentIndices[i];
    const parName = par >= 0 ? boneNames[par] : "";
    // 命中常见次级关键词或挂载在头/胸/腰下的无冲突子骨链（至少 2 节）
    if (SECONDARY_RE.test(n) || (hasChild && /^(?:頭|下半身|上半身\d?)$/.test(parName))) {
      const stack = [i];
      while (stack.length) {
        const u = stack.pop()!;
        if (dynamicSet.has(u) || isHumanoidCore(u)) continue;
        dynamicSet.add(u);
        for (const ch of children[u]) stack.push(ch);
      }
    }
  }

  const rigidBodies = [...dynamicSet].map((boneIndex) => ({
    name: boneNames[boneIndex],
    englishName: boneNames[boneIndex],
    boneIndex,
    groupIndex: 0,
    groupTarget: 0,
    shapeType: 0,
    width: 0.05,
    height: 0.05,
    depth: 0.05,
    position: boneWorldPos[boneIndex],
    rotation: [0, 0, 0] as [number, number, number],
    weight: 1,
    positionDamping: 0.5,
    rotationDamping: 0.6,
    restriction: 0,
    friction: 0.5,
    type: 1,
  }));

  const syntheticData = {
    metadata: {
      format: "pmx",
      version: 2,
      encoding: 1,
      modelName: root.name || "generic-rig",
      englishModelName: root.name || "generic-rig",
      comment: "",
      englishComment: "",
    },
    vertices,
    faces,
    textures: [],
    materials,
    bones: pmxBones,
    morphs: [],
    frames: [],
    rigidBodies,
    constraints: [],
  } as unknown as Pmx;

  const morphs = createGenericMorphController(skinnedMeshes);
  const mmd = createMmdMotion(syntheticData, bones, morphs, boneNames);

  return {
    mmd,
    boneNames,
    summary: {
      source: vrm?.humanoid ? "vrm" : "skinned",
      boneCount: bones.length,
      mappedHumanoid,
      dynamicBoneCount: dynamicSet.size,
      morphCount: morphs.expressions.length,
    },
  };
}
