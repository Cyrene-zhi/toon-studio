import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { VRMUtils } from "@pixiv/three-vrm";
import { probe, quality } from "./gpuProfile";
import { dispose, type Asset } from "./loader";
import { normalize } from "./normalize";
import { materials } from "./toonMaterial";
import { eyeFrame } from "./portrait";
import { Pipeline } from "./outlinePass";
import { Lighting } from "./studioLighting";
import { defaults, isStudio } from "./presets";
import { resolvePresetWeights } from "./morphLabel";
import type { PhysicsConfig, PickedPhysicsPart } from "./physicsConfig";
import type { Params } from "./types";
export const views = {
  front: 0,
  three_quarter_left: -45,
  three_quarter_right: 45,
  side: 90,
  back: 180,
  closeup_face: 0,
};
export type View = keyof typeof views;
export const labels: Record<View, string> = {
  front: "正面",
  three_quarter_left: "左前",
  three_quarter_right: "右前",
  side: "侧面",
  back: "背面",
  closeup_face: "特写",
};
type Model = ReturnType<typeof normalize> & {
  asset: Asset;
  m: ReturnType<typeof materials>;
};
export class Studio {
  gl: T.WebGLRenderer;
  pipeline: Pipeline;
  lighting: Lighting;
  profile;
  scene = new T.Scene();
  camera: T.PerspectiveCamera | T.OrthographicCamera =
    new T.PerspectiveCamera();
  controls: OrbitControls;
  data?: Model;
  p = defaults;
  active: View = "front";
  observer: ResizeObserver;
  lost = false;
  busy = false;
  raf = 0;
  lastFrame = 0;
  perfTime = 0;
  perfFrames = 0;
  perfMs = 0;
  turntableYaw = 0;
  manualYaw = 0;
  spinVel = 0;
  manualSpinOmega = 0;
  dragMode: "spin" | "orbit" = "orbit";
  private spinDragging = false;
  private lastSpinMoveAt = 0;
  private headCenter = new T.Vector3();
  private headForward = new T.Vector3();
  generation = 0;
  onPerf?: (fps: number, ms: number) => void;
  constructor(
    public canvas: HTMLCanvasElement,
    public warn: (s: string) => void,
  ) {
    const context = canvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: false,
      antialias: false,
    });
    if (!context) throw Error("没有可用的 WebGL2 上下文，请检查浏览器硬件加速");
    this.profile = probe(context);
    this.gl = new T.WebGLRenderer({
      canvas,
      context,
      alpha: true,
      premultipliedAlpha: false,
    });
    this.gl.outputColorSpace = T.SRGBColorSpace;
    this.gl.toneMapping = T.NoToneMapping;
    this.pipeline = new Pipeline(this.gl);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.addEventListener("change", this.invalidate);
    this.lighting = new Lighting(this.gl, this.scene);
    canvas.addEventListener("webglcontextlost", this.onLost);
    canvas.addEventListener("webglcontextrestored", this.restored);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
  }
  onLost = (e: Event) => {
    e.preventDefault();
    this.lost = true;
    this.generation++;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.lastFrame = 0;
    this.perfFrames = 0;
    this.perfMs = 0;
    this.perfTime = 0;
    this.onPerf?.(0, 0);
    this.warn("WebGL 上下文丢失，导出已中止。请等待恢复或降低分辨率。");
  };
  restored = () => {
    this.lost = false;
    this.pipeline.dispose();
    this.pipeline = new Pipeline(this.gl);
    this.lighting.dispose();
    this.lighting = new Lighting(this.gl, this.scene);
    this.apply(this.p);
    this.warn("WebGL 已恢复，请重新导出");
    this.resize();
  };
  private animating() {
    return (
      !this.busy &&
      !this.lost &&
      !!this.data &&
      ((this.p.idle && !!this.data.asset.mmd) ||
        this.p.turntable ||
        this.spinDragging ||
        Math.abs(this.spinVel) > 0.002)
    );
  }
  private syncPivotYaw() {
    if (!this.data) return;
    this.data.pivot.rotation.y =
      ((this.p.frontYaw + this.turntableYaw) * Math.PI) / 180 + this.manualYaw;
    this.data.pivot.updateMatrixWorld(true);
  }
  setTurntableYaw(yaw: number) {
    this.turntableYaw = yaw;
    this.syncPivotYaw();
    this.syncLiveHead();
  }
  setDragMode(mode: "spin" | "orbit") {
    this.dragMode = mode;
    this.controls.enableRotate = mode === "orbit";
    if (mode === "orbit") {
      this.spinDragging = false;
    }
    // 切换模式不重置 manualYaw / turntableYaw / camera，画面无缝衔接。
  }
  beginSpinDrag() {
    if (this.dragMode !== "spin") return;
    this.spinDragging = true;
    this.lastSpinMoveAt = performance.now();
    this.data?.asset.mmd?.setSpinActive(true);
    this.invalidate();
  }
  dragSpinBy(dxPx: number, dtSec: number) {
    if (this.dragMode !== "spin" || !this.data) return;
    const dYaw = dxPx * 0.0085;
    this.manualYaw += dYaw;
    if (Math.abs(this.manualYaw) > Math.PI * 2)
      this.manualYaw %= Math.PI * 2;
    const safeDt = Math.min(0.05, Math.max(1 / 120, dtSec));
    const inst = T.MathUtils.clamp(dYaw / safeDt, -10, 10);
    this.spinVel = T.MathUtils.lerp(
      this.spinVel,
      inst,
      1 - Math.exp(-safeDt * 16),
    );
    this.manualSpinOmega = this.spinVel;
    this.lastSpinMoveAt = performance.now();
    this.syncPivotYaw();
    this.syncLiveHead();
    this.invalidate();
  }
  endSpinDrag() {
    this.spinDragging = false;
    this.data?.asset.mmd?.setSpinActive(Math.abs(this.manualSpinOmega) > 0.05);
    this.invalidate();
  }
  tiltCamera(dyPx: number) {
    const target = this.controls.target;
    const offset = this.camera.position.clone().sub(target);
    const sph = new T.Spherical().setFromVector3(offset);
    sph.phi = T.MathUtils.clamp(sph.phi - dyPx * 0.006, 0.15, Math.PI - 0.15);
    offset.setFromSpherical(sph);
    this.camera.position.copy(target).add(offset);
    this.camera.lookAt(target);
    this.controls.update();
    this.invalidate();
  }
  resetSpin() {
    this.turntableYaw = 0;
    this.manualYaw = 0;
    this.spinVel = 0;
    this.manualSpinOmega = 0;
    this.spinDragging = false;
    this.data?.asset.mmd?.resetSecondary();
    this.syncPivotYaw();
    this.syncLiveHead();
    this.invalidate();
  }
  poseForExport() {
    const d = this.data;
    if (!d?.asset.mmd) return;
    d.asset.mmd.update(0, {
      idle: false,
      standPose: this.p.standPose,
      lookAt: false,
      blink: false,
      strength: 0,
    }, this.camera, d.pivot);
    this.syncLiveHead();
  }
  setPickedSlot(slotIndex: number | null) {
    if (!this.data) return;
    this.data.m.pickedSlot = slotIndex;
    if (slotIndex !== null) this.data.m.setPartMask(null);
    this.invalidate();
  }
  setPickedPart(target: string | null) {
    if (!this.data) return;
    if (!target || !this.data.asset.mmd) {
      this.data.m.setPartMask(null);
    } else if (target.startsWith("cat:")) {
      const cat = target.slice(4) as
        | "cloth"
        | "hanging"
        | "tail"
        | "hair"
        | "bangs"
        | "chest";
      this.data.m.setPartMask(this.data.asset.mmd.getCategoryBoneIndices(cat));
    } else {
      this.data.m.setPartMask(
        this.data.asset.mmd.getChainBoneIndices(target),
      );
    }
    this.invalidate();
  }
  private syncLiveHead() {
    const d = this.data;
    if (!d?.asset.mmd) return;
    const isActive = d.asset.mmd.isActive;
    for (const mesh of d.meshes) {
      if (mesh instanceof T.SkinnedMesh) mesh.frustumCulled = !isActive;
    }
    if (isActive) {
      const basis = d.asset.mmd.getHeadBasis(this.headCenter, this.headForward);
      if (basis) d.m.setLiveHead(this.headCenter, this.headForward, basis.span);
    } else {
      d.m.clearLiveHead(this.p);
    }
  }
  private tick = (now: number) => {
    this.raf = 0;
    if (this.busy || this.lost) return;
    const dt = this.lastFrame ? Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000)) : 0;
    this.lastFrame = now;
    const d = this.data;
    if (d) {
      if (this.spinDragging) {
        // 按住停手超过 45ms 时平滑衰减角速度，防止静止按住时衣服持续被甩。
        if (performance.now() - this.lastSpinMoveAt > 45) {
          this.spinVel *= Math.exp(-dt * 12);
          if (Math.abs(this.spinVel) <= 0.002) this.spinVel = 0;
        }
        this.manualSpinOmega = this.spinVel;
      } else {
        if (this.p.turntable) {
          this.turntableYaw = (this.turntableYaw + dt * 18) % 360;
        }
        if (Math.abs(this.spinVel) > 0.002) {
          this.manualYaw += this.spinVel * dt;
          if (Math.abs(this.manualYaw) > Math.PI * 2)
            this.manualYaw %= Math.PI * 2;
          this.spinVel *= Math.exp(-dt * 3.6);
          if (Math.abs(this.spinVel) <= 0.002) this.spinVel = 0;
          this.manualSpinOmega = this.spinVel;
        } else {
          this.manualSpinOmega = 0;
        }
      }
      if (this.p.turntable || this.spinDragging || this.manualSpinOmega !== 0)
        this.syncPivotYaw();
    }
    if (d?.asset.mmd && this.p.idle) {
      d.asset.mmd.setSpinOmega(this.manualSpinOmega);
      d.asset.mmd.setSpinActive(
        this.spinDragging || Math.abs(this.manualSpinOmega) > 0.05,
      );
      d.asset.mmd.update(
        dt,
        {
          idle: this.p.idle,
          standPose: this.p.standPose,
          lookAt: this.p.lookAt,
          blink: this.p.blink,
          strength: this.p.idleStrength,
        },
        this.camera,
        d.pivot,
      );
      this.syncLiveHead();
    }
    const drawStart = performance.now();
    this.draw();
    const drawCost = performance.now() - drawStart;
    if (this.animating()) {
      this.perfFrames++;
      this.perfMs += drawCost;
      if (!this.perfTime) this.perfTime = now;
      const span = now - this.perfTime;
      if (span >= 300) {
        const fps = (this.perfFrames * 1000) / span;
        const avgMs = this.perfMs / this.perfFrames;
        this.onPerf?.(fps, avgMs);
        this.perfFrames = 0;
        this.perfMs = 0;
        this.perfTime = now;
      }
      this.raf = requestAnimationFrame(this.tick);
    } else {
      this.lastFrame = 0;
      this.perfFrames = 0;
      this.perfMs = 0;
      this.perfTime = 0;
    }
  };
  setPointer(nx: number, ny: number, active: boolean) {
    this.data?.asset.mmd?.setPointer(nx, ny, active);
  }
  addDragImpulse(dx: number, dy: number) {
    if (!this.p.idle || !this.data?.asset.mmd) return;
    this.data.asset.mmd.addImpulse(dx, dy);
  }
  resetPose() {
    const d = this.data;
    if (!d?.asset.mmd) return;
    d.asset.mmd.resetPose();
    d.pivot.updateMatrixWorld(true);
    this.syncLiveHead();
    this.invalidate();
  }
  invalidate = () => {
    if (!this.raf && !this.busy && !this.lost)
      this.raf = requestAnimationFrame(this.tick);
  };
  draw() {
    if (this.busy || this.lost) return;
    const { gl, p, data, camera } = this;
    if (!data) {
      gl.setRenderTarget(null);
      gl.clear();
      return;
    }
    this.pipeline.render(
      this.scene,
      camera,
      data.m,
      p,
      this.canvas.width,
      this.canvas.height,
      quality(this.profile, p).samples,
    );
    this.canvas.dataset.resources = JSON.stringify(this.gl.info.memory);
    this.canvas.dataset.modes = JSON.stringify(
      data.m.reports.map((m) => m.mode),
    );
  }
  resize() {
    if (this.busy) return;
    const dpr = Math.min(
      window.devicePixelRatio,
      quality(this.profile, this.p).dpr,
    );
    this.gl.setSize(
      Math.max(1, Math.floor(this.canvas.clientWidth * dpr)),
      Math.max(1, Math.floor(this.canvas.clientHeight * dpr)),
      false,
    );
    this.reset(this.active);
  }
  setAsset(asset: Asset) {
    let info;
    try {
      info = normalize(asset.model);
    } catch (e) {
      asset.mmd?.dispose();
      dispose(asset.model);
      asset.release();
      throw e;
    }
    const m = materials(
      info.meshes,
      asset.warnings,
      info.bad > 0,
      eyeFrame(asset),
    );
    this.clear();
    this.data = { ...info, asset, m };
    this.scene.add(info.pivot);
    this.active = "front";
    this.turntableYaw = 0;
    this.manualYaw = 0;
    this.spinVel = 0;
    this.manualSpinOmega = 0;
    this.spinDragging = false;
    this.apply({
      ...this.p,
      metalEdits: null,
      glowEdits: null,
      focus: null,
      frontYaw: 0,
      expression: -1,
      expressionPreset: "",
      strength: 1,
    });
    this.reset();
  }
  apply(p: Params) {
    if (p.metalEdits && p.metalEdits.hash !== this.data?.asset.hash)
      p = { ...p, metalEdits: null };
    if (p.glowEdits && p.glowEdits.hash !== this.data?.asset.hash)
      p = { ...p, glowEdits: null };
    const reset =
      this.p.projection !== p.projection ||
      (this.active === "closeup_face" &&
        this.p.preset !== p.preset &&
        (isStudio(this.p.preset) || isStudio(p.preset))) ||
      this.p.frontYaw !== p.frontYaw ||
      this.p.focus !== p.focus;
    const resize = this.p.gpu !== p.gpu;
    this.p = p;
    if (this.data?.asset.mmd) {
      const mmd = this.data.asset.mmd;
      mmd.setCombo(
        resolvePresetWeights(mmd.expressions, p.expressionPreset),
        p.expression >= 0 ? 1 : p.strength,
      );
      mmd.set(p.expression, p.strength);
    }
    if (this.data) {
      this.syncPivotYaw();
      this.data.asset.mmd?.update(
        0,
        {
          idle: p.idle,
          standPose: p.standPose,
          lookAt: p.lookAt,
          blink: p.blink,
          strength: p.idleStrength,
        },
        this.camera,
        this.data.pivot,
      );
      this.data.m.update(p);
      this.syncLiveHead();
      this.lighting.apply(p, this.data.size, this.pipeline.hdr);
    }
    if (!p.idle && !p.turntable) {
      this.lastFrame = 0;
      this.perfFrames = 0;
      this.perfMs = 0;
      this.perfTime = 0;
      this.onPerf?.(0, 0);
    }
    if (resize) this.resize();
    else if (reset) this.reset(this.active);
    this.invalidate();
  }
  pose(view: View, aspect = 1, pad = 1.12) {
    const { size, pivot, asset } = this.data!,
      p = this.p;
    const yaw = (views[view] * Math.PI) / 180;
    const angle = yaw - pivot.rotation.y,
      c = Math.abs(Math.cos(angle)),
      s = Math.abs(Math.sin(angle));
    const center = new T.Vector3(0, size.y / 2, 0);
    let span = Math.max(size.y, (size.x * c + size.z * s) / aspect) * pad;
    let depth = (size.x * s + size.z * c) * 0.5,
      focus = "bounds";
    if (view === "closeup_face") {
      const h = asset.vrm?.humanoid;
      const l = h?.getRawBoneNode("leftEye"),
        r = h?.getRawBoneNode("rightEye"),
        head = h?.getRawBoneNode("head");
      const bones = this.data!.meshes.flatMap((m) =>
        m instanceof T.SkinnedMesh ? m.skeleton.bones : [],
      );
      const findBone = (re: RegExp) => bones.find((b) => re.test(b.name));
      const mmdL = findBone(/^左目$/),
        mmdR = findBone(/^右目$/),
        mmdEyes = findBone(/^両目$/),
        mmdHead = findBone(/^(?:頭|head)$/i);
      if (p.focus) {
        center.fromArray(p.focus).applyMatrix4(pivot.matrixWorld);
        focus = "picked";
      } else if (p.preset === "studio_product") {
        focus = "detail";
      } else if (l && r) {
        l.getWorldPosition(center).lerp(
          r.getWorldPosition(new T.Vector3()),
          0.5,
        );
        focus = "eyes";
      } else if (head) {
        head.getWorldPosition(center);
        center.y += 0.095;
        focus = "head";
      } else if (mmdL && mmdR) {
        mmdL
          .getWorldPosition(center)
          .lerp(mmdR.getWorldPosition(new T.Vector3()), 0.5);
        focus = "eyes";
      } else if (
        mmdEyes &&
        (!mmdHead ||
          mmdEyes
            .getWorldPosition(new T.Vector3())
            .distanceTo(mmdHead.getWorldPosition(new T.Vector3())) <
            size.y * 0.22)
      ) {
        mmdEyes.getWorldPosition(center);
        focus = "eyes";
      } else if (mmdHead) {
        mmdHead.getWorldPosition(center);
        center.y += 0.06;
        focus = "head";
      } else if (
        p.preset === "studio_portrait" &&
        Math.min(size.x, size.z) > size.y * 0.5
      ) {
        // 无骨骼胸像比全身像更厚，保留额头到下巴的取景余量。
        center.y = size.y * 0.57;
        focus = "bust";
      } else {
        center.y = size.y * 0.875;
        focus = "upper";
      }
      span = (Math.max(size.y, 0.1) * 0.25 * pad) / Math.min(1, aspect);
      if (focus === "detail") span *= 1.8;
      else if (focus === "bust") span *= 2.25;
      else if (focus !== "upper") depth = 0.08;
    }
    const fov = (2 * Math.atan(36 / 160) * 180) / Math.PI;
    const dist = (span * 80) / 36 + depth;
    const far = Math.max(10, dist + size.length() * 3);
    const camera =
      p.projection === "ortho"
        ? new T.OrthographicCamera(
            (-span * aspect) / 2,
            (span * aspect) / 2,
            span / 2,
            -span / 2,
            0.01,
            far,
          )
        : new T.PerspectiveCamera(fov, aspect, 0.01, far);
    camera.position
      .set(Math.sin(yaw), 0, Math.cos(yaw))
      .multiplyScalar(dist)
      .add(center);
    camera.lookAt(center);
    camera.updateMatrixWorld(true);
    return { camera, center, focus };
  }
  reset(view: View = "front") {
    this.active = view;
    if (this.data) {
      const { camera, center } = this.pose(
        view,
        this.canvas.width / this.canvas.height,
        this.canvas.clientHeight < 540 ? 1.43 : 1.36,
      );
      this.camera = camera;
      this.controls.object = camera;
      this.controls.target.copy(center);
      this.controls.update();
    }
    this.invalidate();
  }
  private rayHits(x: number, y: number) {
    if (!this.data) return { hits: [] as T.Intersection[], dir: new T.Vector3(0, 0, -1) };
    const b = this.canvas.getBoundingClientRect(),
      ray = new T.Raycaster();
    ray.setFromCamera(
      new T.Vector2(
        (2 * (x - b.left)) / b.width - 1,
        1 - (2 * (y - b.top)) / b.height,
      ),
      this.camera,
    );
    const hits = ray.intersectObjects(this.data.meshes, false).filter((hit) => {
      const mat = (hit.object as T.Mesh).material;
      return (Array.isArray(mat) ? mat[hit.face?.materialIndex ?? 0] : mat)
        ?.visible;
    });
    return { hits, dir: ray.ray.direction };
  }
  private hit(x: number, y: number) {
    return this.rayHits(x, y).hits[0] ?? null;
  }
  pick(x: number, y: number) {
    const hit = this.hit(x, y);
    return hit && this.data
      ? this.data.pivot.worldToLocal(hit.point).toArray()
      : null;
  }
  pickMmdSlot(x: number, y: number) {
    if (!this.data?.asset.mmd) return;
    return this.hit(x, y)?.face?.materialIndex;
  }
  setPhysicsConfig(cfg: PhysicsConfig) {
    this.data?.asset.mmd?.setPhysicsConfig(cfg);
    if (!this.p.idle) this.poseForExport();
  }
  pickPhysicsPart(
    x: number,
    y: number,
  ): (PickedPhysicsPart & { slotIndex?: number }) | null {
    const mmd = this.data?.asset.mmd;
    if (!mmd || !this.data) return null;
    const { hits: allHits, dir } = this.rayHits(x, y);
    if (!allHits.length) return null;
    const va = new T.Vector3();
    const vb = new T.Vector3();
    const vc = new T.Vector3();
    const ab = new T.Vector3();
    const ac = new T.Vector3();
    const wn = new T.Vector3();
    const maxPenetrate = this.data.size.y * 0.03;
    let d0: number | null = null;
    let checked = 0;
    for (let hi = 0; hi < allHits.length && checked < 6; hi++) {
      const hit = allHits[hi];
      if (!hit.face || !(hit.object instanceof T.SkinnedMesh)) continue;
      // 剔除背向相机的背面三角面，防止穿透躯干内壁误选后发/后裙。
      hit.object.getVertexPosition(hit.face.a, va);
      hit.object.getVertexPosition(hit.face.b, vb);
      hit.object.getVertexPosition(hit.face.c, vc);
      ab.subVectors(vb, va);
      ac.subVectors(vc, va);
      wn.crossVectors(ab, ac).transformDirection(hit.object.matrixWorld);
      if (wn.lengthSq() > 1e-10 && wn.dot(dir) >= 0) continue;
      if (d0 === null) d0 = hit.distance;
      else if (hit.distance - d0 > maxPenetrate) break;
      checked++;
      const si = hit.object.geometry.getAttribute("skinIndex") as T.BufferAttribute | undefined;
      const sw = hit.object.geometry.getAttribute("skinWeight") as T.BufferAttribute | undefined;
      if (!si || !sw) continue;
      const totals = new Map<number, number>();
      for (const vi of [hit.face.a, hit.face.b, hit.face.c]) {
        for (let k = 0; k < 4; k++) {
          const w = sw.array[vi * 4 + k];
          if (w <= 0.01) continue;
          const bi = si.array[vi * 4 + k];
          totals.set(bi, (totals.get(bi) ?? 0) + w);
        }
      }
      const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1]);
      let bestChest: { part: PickedPhysicsPart; weight: number } | null = null;
      let bestAny: PickedPhysicsPart | null = null;
      for (const [bi, w] of ranked) {
        const part = mmd.pickPhysicsBone(bi);
        if (!part) continue;
        if (!bestAny) bestAny = part;
        if (part.category === "chest" && w >= 0.08 && (!bestChest || w > bestChest.weight)) {
          bestChest = { part, weight: w };
        }
      }
      if (bestChest) return { ...bestChest.part, slotIndex: hit.face.materialIndex };
      if (bestAny) return { ...bestAny, slotIndex: hit.face.materialIndex };
    }
    return null;
  }
  clear() {
    const d = this.data;
    if (d) {
      this.scene.remove(d.pivot);
      d.m.dispose();
      d.asset.mmd?.dispose();
      dispose(d.pivot);
      if (d.asset.vrm) VRMUtils.deepDispose(d.asset.vrm.scene);
      d.asset.release();
      this.data = undefined;
    }
    this.gl.renderLists.dispose();
    this.lastFrame = 0;
    this.perfFrames = 0;
    this.perfMs = 0;
    this.perfTime = 0;
    this.turntableYaw = 0;
    this.manualYaw = 0;
    this.spinVel = 0;
    this.manualSpinOmega = 0;
    this.spinDragging = false;
    this.onPerf?.(0, 0);
    this.invalidate();
  }
  destroy() {
    this.observer.disconnect();
    this.clear();
    cancelAnimationFrame(this.raf);
    this.controls.dispose();
    this.canvas.removeEventListener("webglcontextlost", this.onLost);
    this.canvas.removeEventListener("webglcontextrestored", this.restored);
    this.pipeline.dispose();
    this.lighting.dispose();
    this.gl.dispose();
  }
}
