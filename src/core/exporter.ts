import { zipSync, strToU8 } from "fflate";
import { views, labels, type Studio, type View } from "./renderer";
import { quality } from "./gpuProfile";
import { isPortrait, isStudio } from "./presets";
import type { Manifest } from "./types";
export function download(data: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(data);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
const frame = () => new Promise(requestAnimationFrame);
async function png(canvas: HTMLCanvasElement) {
  const blob = await new Promise<Blob>((ok, no) =>
    canvas.toBlob((b) => (b ? ok(b) : no(Error("PNG 编码失败"))), "image/png"),
  );
  return new Uint8Array(await blob.arrayBuffer());
}
function inspect(buf: Uint8Array, n: number) {
  const corners = [0, n - 1, n * n - n, n * n - 1].map((i) => buf[4 * i + 3]);
  let sum = 0,
    square = 0,
    hits = 0;
  for (let i = 0; i < buf.length; i += 4) {
    const v = (buf[i] + buf[i + 1] + buf[i + 2] + buf[i + 3]) / 4;
    sum += v;
    square += v * v;
    if (buf[i + 3] > 0) hits++;
  }
  const variance = square / n / n - (sum / n / n) ** 2;
  return { corners, variance, hits };
}
export async function exportZip(s: Studio, progress: (label: string) => void) {
  const d = s.data;
  if (!d || s.busy || s.lost) throw Error("当前无法导出");
  const p = s.p,
    n = p.resolution,
    token = s.generation;
  if (n > Math.min(s.profile.maxSize, s.profile.buffer))
    throw Error("超过当前显卡的渲染尺寸限制");
  const check = () => {
    if (token !== s.generation || s.lost || s.gl.getContext().isContextLost())
      throw Error("显卡上下文丢失，导出已中断");
  };
  const { tier, samples } = quality(s.profile, p),
    files: Record<string, Uint8Array> = {};
  const assetFiles = d.asset.resolveFiles
    ? await d.asset.resolveFiles()
    : d.asset.files;
  const manifest: Manifest = {
    version: 1,
    input: d.asset.name,
    files: assetFiles,
    sha256: d.asset.hash,
    params: p,
    gpu: s.profile,
    tier,
    materials: d.m.reports,
    warnings: [...d.asset.warnings],
    views: {},
  };
  const sheet = document.createElement("canvas");
  if (isPortrait(p.preset))
    Object.assign(manifest, {
      lighting: "anime_portrait",
      portrait: {
        hair: d.m.hasHair,
        lines: d.m.hasLines,
        headFrame: d.m.headFrame,
      },
    });
  if (isStudio(p.preset)) {
    Object.assign(manifest, {
      lighting: s.pipeline.hdr ? "studio_pmrem" : "hemisphere",
      toneMapping: "ACESFilmic",
    });
    if (!s.pipeline.hdr)
      manifest.warnings.push(
        "当前显卡不支持浮点渲染，使用低动态范围和半球补光",
      );
  }
  sheet.width = n * 2;
  sheet.height = n * 3;
  const viewCanvas = document.createElement("canvas");
  viewCanvas.width = viewCanvas.height = n;
  const viewCtx = viewCanvas.getContext("2d")!;
  const viewImage = viewCtx.createImageData(n, n);
  Object.assign(manifest, {
    effectiveOutline: p.outline === "hull" && d.m.masked ? "screen" : p.outline,
    materialCounts: Object.fromEntries(
      ["opaque", "mask", "blend"].map((k) => [
        k,
        manifest.materials.filter((m) => m.mode === k).length,
      ]),
    ),
    frontYaw: p.frontYaw,
    preset: p.preset,
    samples,
  });
  // 六视图串行复用读回缓冲区与单视图画布，限制核显峰值内存。
  const grid = sheet.getContext("2d")!,
    buf = new Uint8Array(n * n * 4),
    minHits = Math.max(16, Math.floor(n * n * 0.0005));
  s.busy = true;
  s.controls.enabled = false;
  let restorePose: (() => void) | undefined;
  try {
    restorePose = s.prepareExportPose();
    let i = 0;
    const sceneInfo = s.getSceneInfo();
    if (sceneInfo && sceneInfo.transform.visible) {
      const sceneFiles = sceneInfo.resolveFiles
        ? await sceneInfo.resolveFiles()
        : sceneInfo.files;
      manifest.environmentScene = {
        name: sceneInfo.name,
        sha256: sceneInfo.sha256,
        files: sceneFiles,
        transform: sceneInfo.transform,
      };
      if (p.background === "transparent")
        manifest.warnings.push("已启用 3D 场景，透明背景可能被场景网格遮挡");
    }
    const stageArg = s.stage
      ? { m: s.stage.m, root: s.stage.pivot }
      : undefined;
    for (const name of Object.keys(views) as View[]) {
      progress(i + 1 + "/6 · " + labels[name]);
      await frame();
      check();
      const start = performance.now();
      let pose = s.pose(name);
      let result: ReturnType<typeof inspect> | undefined;
      for (let attempt = 0; attempt < 4; attempt++) {
        const { camera } = pose;
        s.pipeline.render(
          s.scene,
          camera,
          d.m,
          p,
          n,
          n,
          samples,
          true,
          undefined,
          undefined,
          undefined,
          stageArg,
        );
        s.gl.readRenderTargetPixels(s.pipeline.output, 0, 0, n, n, buf);
        check();
        result = inspect(buf, n);
        let solid = 0;
        if (p.background === "transparent") {
          solid = result.hits >= minHits ? 1 : 0;
        } else {
          for (let y = 0; y < n && !solid; y += 2)
            for (let x = 1; x < n - 1; x += 2) {
              const k = (y * n + x) * 4;
              if (
                Math.abs(buf[k] - buf[y * n * 4]) +
                  Math.abs(buf[k + 1] - buf[y * n * 4 + 1]) +
                  Math.abs(buf[k + 2] - buf[y * n * 4 + 2]) >
                4
              ) {
                solid++;
                break;
              }
            }
        }
        if (
          result.variance > 0.001 &&
          solid &&
          (p.background !== "transparent" ||
            result.corners.every((a) => a === 0))
        )
          break;
        if (attempt === 3)
          throw Error(
            labels[name] + "为空、纯色或触及透明角，请调整焦点或模型方向",
          );
        pose =
          name === "closeup_face" && attempt === 2
            ? s.pose("front")
            : s.pose(name, 1, [1.55, 2.4, 3][attempt]);
        manifest.warnings.push(labels[name] + " 自动扩大取景范围");
        await frame();
        check();
      }
      for (let y = 0; y < n; y++)
        viewImage.data.set(
          buf.subarray(y * n * 4, (y + 1) * n * 4),
          (n - y - 1) * n * 4,
        );
      viewCtx.putImageData(viewImage, 0, 0);
      grid.drawImage(viewCanvas, (i % 2) * n, Math.floor(i / 2) * n);
      files[name + ".png"] = await png(viewCanvas);
      manifest.views[name] = {
        ...result!,
        position: pose.camera.position.toArray(),
        target: pose.center.toArray(),
        projection: pose.camera.projectionMatrix.toArray(),
        focus: pose.focus,
        ms: performance.now() - start,
      };
      i++;
      await frame();
    }
    progress("生成总览");
    files["contact_sheet.png"] = await png(sheet);
    check();
    files["render_manifest.json"] = strToU8(JSON.stringify(manifest, null, 2));
    const zip = zipSync(files, { level: 0 });
    download(
      new Blob([new Uint8Array(zip)], { type: "application/zip" }),
      d.asset.name.replace(/\.[^.]+$/, "") + "_" + p.preset + ".zip",
    );
  } finally {
    restorePose?.();
    sheet.width = sheet.height = 0;
    viewCanvas.width = viewCanvas.height = 0;
    s.pipeline.output.setSize(1, 1);
    s.controls.enabled = true;
    s.busy = false;
    s.resize();
  }
}
