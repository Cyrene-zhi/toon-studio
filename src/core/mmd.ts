import * as T from "three";
import { DataViewEx } from "@noname0310/mmd-parser/dist/DataViewEx";
import {
  MMDParser,
  type Pmd,
  type Pmx,
} from "@noname0310/mmd-parser";
import { TGALoader } from "three/addons/loaders/TGALoader.js";
import {
  createMmdMotion,
  createMorphController,
  type MmdMotionController,
} from "./mmdMotion";

export type MmdState = MmdMotionController;

async function texture(file: File) {
  const bytes = await file.arrayBuffer();
  const header = new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength));
  let map: T.Texture;
  if (/\.tga$/i.test(file.name) && header[0] !== 137) {
    const data = new TGALoader().parse(bytes) as unknown as {
      data: Uint8Array;
      width: number;
      height: number;
    };
    const canvas = document.createElement("canvas");
    canvas.width = data.width;
    canvas.height = data.height;
    canvas
      .getContext("2d")!
      .putImageData(
        new ImageData(
          new Uint8ClampedArray(data.data),
          data.width,
          data.height,
        ),
        0,
        0,
      );
    map = new T.CanvasTexture(canvas);
  } else {
    const image = await createImageBitmap(file, {
      premultiplyAlpha: "none",
      colorSpaceConversion: "none",
    });
    map = new T.Texture(image);
  }
  map.name = file.name;
  map.flipY = false;
  map.colorSpace = T.SRGBColorSpace;
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.needsUpdate = true;
  return map;
}

function parsePmx(bytes: ArrayBuffer) {
  // 0.1.6 固定按 UTF-16LE 读取。仅在同步解析 UTF-8 文件期间适配文本读取。
  if (new DataView(bytes).getUint8(9) !== 1) return MMDParser.parsePmx(bytes, true);
  const original = DataViewEx.prototype.getTextBuffer;
  const decoder = new TextDecoder("utf-8");
  DataViewEx.prototype.getTextBuffer = function () {
    const size = this.getUint32();
    if (size > bytes.byteLength - this.offset) throw Error("PMX 文本长度越界");
    return decoder.decode(Uint8Array.from(this.getUint8Array(size)));
  };
  try {
    return MMDParser.parsePmx(bytes, true);
  } finally {
    DataViewEx.prototype.getTextBuffer = original;
  }
}

export async function readMmd(
  bytes: ArrayBuffer,
  ext: string,
  resolve: (key: string) => File | undefined,
  warnings: Set<string>,
) {
  const sig = new TextDecoder().decode(bytes.slice(0, 3));
  if (sig !== (ext === "pmx" ? "PMX" : "Pmd"))
    throw Error("文件头与 MMD 模型格式不符");
  let d: Pmx | Pmd;
  try {
    d =
      ext === "pmx"
        ? parsePmx(bytes)
        : MMDParser.parsePmd(bytes, true);
  } catch (e) {
    throw Error("MMD 数据解析失败，请检查文件是否完整。" + String(e));
  }
  const g = new T.BufferGeometry(),
    n = d.vertices.length;
  const pos = new Float32Array(n * 3),
    normal = new Float32Array(n * 3),
    uv = new Float32Array(n * 2),
    joints = new Uint16Array(n * 4),
    weights = new Float32Array(n * 4);
  d.vertices.forEach((v, i) => {
    pos.set(v.position, i * 3);
    normal.set(v.normal, i * 3);
    uv.set(v.uv, i * 2);
    for (let k = 0; k < 4; k++) {
      const j = v.skinIndices[k];
      if (j >= 0 && j < d.bones.length) {
        joints[4 * i + k] = j;
        weights[4 * i + k] = v.skinWeights[k] ?? 0;
      }
    }
  });
  g.setAttribute("position", new T.BufferAttribute(pos, 3));
  g.setAttribute("normal", new T.BufferAttribute(normal, 3));
  g.setAttribute("uv", new T.BufferAttribute(uv, 2));
  g.setAttribute("skinIndex", new T.BufferAttribute(joints, 4));
  g.setAttribute("skinWeight", new T.BufferAttribute(weights, 4));
  const idx = new Uint32Array(d.faces.length * 3);
  for (let i = 0; i < d.faces.length; i++) {
    const f = d.faces[i].indices;
    if (f[0] >= n || f[1] >= n || f[2] >= n || f[0] < 0 || f[1] < 0 || f[2] < 0)
      throw Error("MMD 三角面引用了不存在的顶点，请检查网格索引");
    idx[i * 3] = f[0];
    idx[i * 3 + 1] = f[1];
    idx[i * 3 + 2] = f[2];
  }
  g.setIndex(new T.BufferAttribute(idx, 1));
  const bones = d.bones.map((b) => {
    const bone = new T.Bone();
    bone.name = b.name;
    bone.position.fromArray(b.position);
    return bone;
  });
  const mats: T.MeshStandardMaterial[] = [],
    cache = new Map<File, T.Texture | null>(),
    spheres = new Map<File, T.Texture>();
  async function readMap(key: string, sphere = false) {
    const file = resolve(key);
    const label = sphere ? "反射贴图 " : "贴图 ";
    if (!file) {
      warnings.add("缺少" + label + key);
      return null;
    }
    if (!cache.has(file)) {
      try {
        cache.set(file, await texture(file));
      } catch {
        cache.set(file, null);
      }
    }
    const map = cache.get(file);
    if (!map) {
      warnings.add(label + "解码失败 " + key);
      return null;
    }
    if (!sphere) return map;
    // 同一文件可以同时用作底色与球形贴图，二者共享图像但使用不同的寻址方式。
    if (!spheres.has(file)) {
      const env = map.clone();
      env.wrapS = env.wrapT = T.ClampToEdgeWrapping;
      spheres.set(file, env);
    }
    return spheres.get(file)!;
  }
  try {
    let start = 0;
    for (const m of d.materials) {
      if (
        !Number.isInteger(m.faceCount) ||
        m.faceCount < 0 ||
        start + m.faceCount * 3 > idx.length
      )
        throw Error("MMD 材质面数越界，请检查模型文件是否完整");
      const roughness = T.MathUtils.clamp(
        1 - Math.sqrt(Math.max(0, m.shininess || 0)) / 14, 0.25, 0.9,
      );
      const mat = new T.MeshStandardMaterial({ roughness });
      mat.name = "name" in m ? m.name : "PMD " + (mats.length + 1);
      mat.color.setRGB(...(m.diffuse.slice(0, 3) as T.Vector3Tuple));
      mat.opacity = m.diffuse[3];
      mat.visible = mat.opacity > 0.001;
      mat.side = ("flag" in m ? m.flag & 1 : mat.opacity < 1)
        ? T.DoubleSide
        : T.FrontSide;
      let key: string | undefined, envKey: string | undefined;
      let envMode: 0 | 1 | 2 = 0;
      if ("fileName" in m) {
        const names = m.fileName.split("*").map((f) => f.trim());
        key = names.find((f) => f && !/\.(sph|spa)$/i.test(f));
        envKey = names.find((f) => /\.(sph|spa)$/i.test(f));
        if (envKey) envMode = /\.sph$/i.test(envKey) ? 1 : 2;
      } else {
        const textures = (d as Pmx).textures;
        key = textures[m.textureIndex];
        // PMX 模式 3 使用额外 UV，不按视图法线采样。
        if (m.envFlag === 1 || m.envFlag === 2) {
          envMode = m.envFlag;
          envKey = textures[m.envTextureIndex];
        }
      }
      if (key) mat.map = await readMap(key);
      const envMap = envKey ? await readMap(envKey, true) : null;
      mat.userData.envMode = envMap ? envMode : 0;
      mat.userData.envMap = envMap;
      // 资源缺失时仍保留球图用途，防止把丢失的晶体图或乘算图当成无球图金属。
      mat.userData.sphereName = envKey?.split(/[\\/]/).pop();
      mat.userData.sphereMode = envKey ? envMode : 0;
      mat.userData.shininess = Math.max(0, m.shininess || 0);
      mat.transparent = mat.opacity < 0.999;
      mat.userData.mmd = true;
      g.addGroup(start, m.faceCount * 3, mats.length);
      start += m.faceCount * 3;
      mats.push(mat);
    }
    if (cache.size === 0 && [...warnings].some((w) => w.startsWith("缺少贴图 ")))
      warnings.add("请用文件夹按钮选择含模型和贴图的完整目录");
    const mesh = bones.length ? new T.SkinnedMesh(g, mats) : new T.Mesh(g, mats);
    mesh.name = d.metadata.modelName || ext.toUpperCase();
    if (mesh instanceof T.SkinnedMesh) {
      // 文件中骨骼坐标为绝对值，建立局部变换后再计算绑定矩阵。
      bones.forEach((bone, i) => {
        const parent = d.bones[i].parentIndex;
        let ancestor = parent;
        for (let k = 0; bones[ancestor] && k <= bones.length; k++) {
          if (ancestor === i || k === bones.length)
            throw Error("MMD 骨骼层级包含循环");
          ancestor = d.bones[ancestor].parentIndex;
        }
        if (bones[parent]) {
          bone.position.sub(new T.Vector3().fromArray(d.bones[parent].position));
          bones[parent].add(bone);
        } else mesh.add(bone);
      });
      mesh.normalizeSkinWeights();
      mesh.updateMatrixWorld(true);
      mesh.bind(new T.Skeleton(bones));
    }
    const morphs = createMorphController(d, g, mats);
    return { model: mesh, mmd: createMmdMotion(d, bones, morphs) };
  } catch (e) {
    // 途中抛错时释放已解码的贴图与几何体，避免泄漏 ImageBitmap 与显存。
    const released = new Set<T.Texture>();
    for (const tex of cache.values()) {
      if (tex && !released.has(tex)) {
        released.add(tex);
        (tex.image as ImageBitmap | undefined)?.close?.();
        tex.dispose();
      }
    }
    for (const env of spheres.values()) env.dispose();
    mats.forEach((mat) => mat.dispose());
    g.dispose();
    throw e;
  }
}
