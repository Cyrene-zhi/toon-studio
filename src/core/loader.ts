import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { MTLLoader } from "three/addons/loaders/MTLLoader.js";
import { VRMLoaderPlugin, VRMUtils, type VRM } from "@pixiv/three-vrm";
import type { MmdState } from "./mmd";
import { buildGenericRig } from "./rigAdapter";
export const isModel = (f: File) =>
  /\.(glb|vrm|fbx|obj|gltf|pmx|pmd)$/i.test(f.name);
export interface Asset {
  mmd?: MmdState;
  rigSource?: "mmd" | "vrm" | "skinned";
  model: T.Object3D;
  name: string;
  files: Record<string, string>;
  resolveFiles?: () => Promise<Record<string, string>>;
  hash: string;
  warnings: string[];
  vrm?: VRM;
  release: () => void;
}
export async function sha(data: ArrayBuffer) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))]
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");
}
const path = (f: File) => f.webkitRelativePath || f.name;
export async function load(files: File[]): Promise<Asset> {
  const primary = files.find(isModel);
  if (!primary) throw Error("请选择 PMX、PMD、GLB、VRM、FBX、glTF 或 OBJ");
  const ext = primary.name.split(".").pop()!.toLowerCase();
  const hashes: Record<string, string> = {};
  const used = new Set<File>([primary]);
  const urls = new Map<File, string>(),
    warnings = new Set<string>(),
    missing = new Set<string>();
  const manager = new T.LoadingManager();
  const base = path(primary).replace(/[^/]+$/, "");
  const resolve = (name: string) => {
    let decoded = name;
    try {
      decoded = decodeURIComponent(name);
    } catch {}
    const key = decoded.replaceAll("\\", "/").replace(/^\.\//, "");
    const parts: string[] = [];
    for (const part of (base + key).split("/")) {
      if (part === "..") parts.pop();
      else if (part && part !== ".") parts.push(part);
    }
    const absolute = parts.join("/").normalize().toLowerCase();
    const matched = files.filter(
      (f) => f.name.toLowerCase() === key.split("/").pop()?.toLowerCase(),
    );
    const found =
      files.find((f) => path(f).normalize().toLowerCase() === absolute) ??
      (matched.length === 1 ? matched[0] : undefined);
    if (found) used.add(found);
    return found;
  };
  const empty =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9usAAAAASUVORK5CYII=";
  manager.setURLModifier((u) => {
    if (/^(blob:|data:)/.test(u)) return u;
    const f = resolve(u);
    if (!f) {
      missing.add(u);
      return empty;
    }
    if (!urls.has(f)) urls.set(f, URL.createObjectURL(f));
    return urls.get(f)!;
  });
  manager.onError = (u) => {
    const file = [...urls].find(([, v]) => u === v)?.[0];
    warnings.add("读取失败 " + (file?.name ?? "内嵌资源"));
  };
  const release = () => {
    urls.forEach((u) => URL.revokeObjectURL(u));
    urls.clear();
  };
  let waiting: Promise<void> | undefined;
  manager.onStart = () => {
    if (!waiting) {
      waiting = new Promise((done) => {
        manager.onLoad = () => {
          waiting = undefined;
          done();
        };
      });
    }
  };
  const draco = new DRACOLoader()
    .setDecoderPath("./decoders/draco/")
    .setWorkerLimit(2);
  let model: T.Object3D | undefined, vrm: VRM | undefined;
  let mmd: MmdState | undefined;
  let rigSource: Asset["rigSource"];
  try {
    const bytes = await primary.arrayBuffer();
    hashes[path(primary)] = await sha(bytes);
    if (ext === "pmx" || ext === "pmd") {
      const { readMmd } = await import("./mmd");
      const result = await readMmd(bytes, ext, resolve, warnings);
      mmd = result.mmd;
      rigSource = "mmd";
      model = result.model;
    } else if (ext === "obj") {
      const src = new TextDecoder().decode(bytes),
        obj = new OBJLoader(manager);
      const libs = Array.from(
        src.matchAll(/^mtllib\s+(.+?)\s*$/gm),
        (m) => m[1],
      );
      if (!libs.length && !files.some((f) => /\.mtl$/i.test(f.name)))
        warnings.add("OBJ 未指定材质库，缺少 MTL 或原始颜色");
      let materials: MTLLoader.MaterialCreator | undefined;
      for (const name of libs.length
        ? libs
        : files.filter((f) => /\.mtl$/i.test(f.name)).map((f) => f.name)) {
        const f = resolve(name);
        if (!f) {
          missing.add(name);
          continue;
        }
        const lib = new MTLLoader(manager).parse(await f.text(), "");
        if (materials)
          materials.setMaterials({
            ...materials.materialsInfo,
            ...lib.materialsInfo,
          });
        else materials = lib;
      }
      if (materials) {
        materials.preload();
        obj.setMaterials(materials);
      }
      model = obj.parse(src);
    } else if (ext === "fbx") model = new FBXLoader(manager).parse(bytes, "");
    else {
      if (ext === "gltf") {
        const json = JSON.parse(new TextDecoder().decode(bytes));
        for (const r of [...(json.buffers ?? []), ...(json.images ?? [])])
          if (r.uri && !r.uri.startsWith("data:") && !resolve(r.uri))
            missing.add(r.uri);
        if (json.buffers?.some((r: any) => missing.has(r.uri)))
          throw Error("缺少几何数据");
      }
      const loader = new GLTFLoader(manager)
        .setDRACOLoader(draco)
        .setMeshoptDecoder(MeshoptDecoder);
      loader.register((parser) => new VRMLoaderPlugin(parser));
      const gltf = await loader.parseAsync(bytes, "");
      model = gltf.scene;
      vrm = gltf.userData.vrm;
      if (vrm) {
        VRMUtils.rotateVRM0(vrm);
        vrm.update(0);
      } else if (ext === "vrm")
        warnings.add("未检测到 VRM 人形骨骼，使用普通 glTF 材质");
    }
    if (waiting) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        waiting,
        new Promise<void>((done) => {
          timer = setTimeout(() => {
            warnings.add("部分外部资源加载超时，已跳过");
            done();
          }, 15000);
        }),
      ]).finally(() => clearTimeout(timer));
    }
    let resolvedAll = false;
    const resolveFiles = async () => {
      if (!resolvedAll) {
        const extra = [...used].filter((f) => f !== primary);
        await Promise.all(
          extra.map(async (f) => {
            hashes[path(f)] = await sha(await f.arrayBuffer());
          }),
        );
        resolvedAll = true;
      }
      return hashes;
    };
    missing.forEach((f) => warnings.add("缺少文件 " + f));
    if (!mmd && model && (ext === "glb" || ext === "gltf" || ext === "vrm" || ext === "fbx")) {
      const adapted = buildGenericRig(model, vrm);
      if (adapted) {
        mmd = adapted.mmd;
        rigSource = adapted.summary.source;
      }
    }
    return {
      mmd,
      rigSource,
      model,
      vrm,
      files: hashes,
      resolveFiles,
      hash: hashes[path(primary)],
      name: primary.name,
      warnings: [...warnings],
      release,
    };
  } catch (e) {
    release();
    if (model) dispose(model);
    throw Error(
      [...missing]
        .map((x) => "缺少文件 " + x)
        .concat(String(e))
        .join("，"),
    );
  } finally {
    draco.dispose();
  }
}
export function dispose(root: T.Object3D) {
  const resources = new Set<
    T.BufferGeometry | T.Material | T.Texture | T.Skeleton
  >();
  root.traverse((o) => {
    const m = o as T.Mesh;
    if (m.geometry) resources.add(m.geometry);
    if (m instanceof T.SkinnedMesh) resources.add(m.skeleton);
    if (m instanceof T.InstancedMesh) m.dispose();
    if (m.material)
      for (const mat of [m.material].flat()) {
        resources.add(mat);
        for (const v of [
          mat.userData.mmd ? mat.userData.envMap : null,
          ...Object.values(mat),
          ...Object.values((mat as T.ShaderMaterial).uniforms ?? {}).map(
            (x) => x?.value,
          ),
        ])
          if (v instanceof T.Texture) resources.add(v);
      }
  });
  for (const r of resources) {
    if (r instanceof T.Texture) r.image?.close?.();
    r.dispose();
  }
}
export async function dropped(dt: DataTransfer) {
  const entries = [...dt.items]
    .map((i) => i.webkitGetAsEntry?.())
    .filter(Boolean) as FileSystemEntry[];
  if (!entries.some((e) => e.isDirectory)) return [...dt.files];
  const files: File[] = [];
  async function walk(e: FileSystemEntry) {
    if (e.isFile) {
      const f = await new Promise<File>((ok, no) =>
        (e as FileSystemFileEntry).file(ok, no),
      );
      Object.defineProperty(f, "webkitRelativePath", {
        value: e.fullPath.slice(1),
      });
      files.push(f);
    } else {
      const reader = (e as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((ok, no) =>
          reader.readEntries(ok, no),
        );
        if (!batch.length) break;
        for (const child of batch) await walk(child);
      }
    }
  }
  for (const entry of entries) await walk(entry);
  return files;
}
