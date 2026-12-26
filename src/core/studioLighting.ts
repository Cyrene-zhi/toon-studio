import * as T from "three";
import { isStudio } from "./presets";
import type { Params } from "./types";

// 在原点拍摄灯箱和反光板。只生成一次，转动灯架时旋转环境采样方向。
function softboxes(gl: T.WebGLRenderer) {
  const room = new T.Scene();
  room.background = new T.Color(0.09, 0.105, 0.135);
  const plane = new T.PlaneGeometry();
  const panels: T.MeshBasicMaterial[] = [];
  function panel(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    color: number,
    power: number,
  ) {
    const mat = new T.MeshBasicMaterial({ color });
    mat.color.multiplyScalar(power);
    panels.push(mat);
    const box = new T.Mesh(plane, mat);
    box.scale.set(w, h, 1);
    box.position.set(x, y, z);
    box.lookAt(0, 0, 0);
    room.add(box);
  }
  panel(0, 3, 4, 4.4, 3.2, 0xfff3e8, 3.1);
  panel(4, 1, 1, 1.6, 4.6, 0xdcecff, 2.1);
  panel(-3, 1, -3, 1.2, 5, 0xe7f2ff, 5.5);
  panel(1, 4, -2, 5, 2.2, 0xfff9ee, 2.6);
  panel(0, -3, 0, 12, 12, 0xfff4ea, 0.18);
  const pmrem = new T.PMREMGenerator(gl);
  try {
    return pmrem.fromScene(room, 0.018);
  } finally {
    pmrem.dispose();
    plane.dispose();
    panels.forEach((m) => m.dispose());
  }
}

export class Lighting {
  private hemi = new T.HemisphereLight(0xffffff, 0xc6cbe7, 1.4);
  private sun = new T.DirectionalLight(0xffffff, 2);
  private env?: T.WebGLRenderTarget;
  constructor(
    private gl: T.WebGLRenderer,
    private scene: T.Scene,
  ) {
    scene.add(this.hemi, this.sun, this.sun.target);
    this.sun.position.set(-2, 3, 4);
    this.sun.shadow.mapSize.set(1536, 1536);
    this.sun.shadow.autoUpdate = false;
  }
  apply(p: Params, size: T.Vector3, hdr: boolean) {
    const { gl, scene, sun, hemi } = this;
    const studio = isStudio(p.preset);
    gl.shadowMap.enabled = sun.castShadow =
      studio && p.selfShadow > 0 && p.key > 0;
    if (!studio) {
      scene.environment = null;
      scene.environmentRotation.y = 0;
      scene.environmentIntensity = 1;
      hemi.intensity = 1.4;
      sun.color.set(0xffffff);
      sun.intensity = 2;
      sun.target.position.set(0, 0, 0);
      sun.position.set(-2, 3, 4);
      return;
    }
    const portrait = p.preset === "studio_portrait";
    const az = T.MathUtils.degToRad(p.light);
    if (hdr) this.env ??= softboxes(gl);
    scene.environment = this.env?.texture ?? null;
    scene.environmentRotation.y = az;
    scene.environmentIntensity = p.fill;
    hemi.intensity = hdr ? 0 : p.fill * 1.5;
    sun.color.set(portrait ? 0xfff0e5 : 0xfff7ed);
    sun.intensity = p.key * 2.3;
    // 阴影相机覆盖整个联合包围球，转视角和点选特写时不跟随取景框跳动。
    const radius = size.length() * 0.54;
    sun.target.position.set(0, size.y / 2, 0);
    sun.position
      .set(Math.sin(az), portrait ? 0.53 : 0.78, Math.cos(az))
      .setLength(2 * radius)
      .add(sun.target.position);
    const shadow = sun.shadow;
    Object.assign(shadow.camera, {
      left: -radius,
      right: radius,
      top: radius,
      bottom: -radius,
      near: 0.1 * radius,
      far: 3.5 * radius,
    });
    shadow.camera.updateProjectionMatrix();
    shadow.intensity = p.selfShadow;
    shadow.bias = -0.00022;
    shadow.normalBias = radius * 0.002;
    shadow.radius = portrait ? 3 : 2;
    shadow.needsUpdate = true;
  }
  dispose() {
    this.env?.dispose();
    this.sun.shadow.dispose();
    this.scene.remove(this.hemi, this.sun, this.sun.target);
  }
}
