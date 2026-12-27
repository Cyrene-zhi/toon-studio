import * as T from "three";
import type { MmdMotionController } from "./mmdMotion";

export type TestTurn = "慢转" | "快转" | "左右";
export type MotionTrace = {
  label: string;
  samples: number[][];
  stop: number;
  duration: number;
};

// 只选一条连续路径。分叉时不能把两个平级发束当作中段与末端。
export function probePath(model: T.Object3D, ids: number[]) {
  if (!(model instanceof T.SkinnedMesh)) return [];
  const nodes = new Set<T.Object3D>(
    ids.map((i) => model.skeleton.bones[i]).filter(Boolean),
  );
  let longest: T.Object3D[] = [];
  for (const bone of nodes) {
    const path: T.Object3D[] = [];
    for (let b: T.Object3D | null = bone; b && nodes.has(b); b = b.parent)
      path.unshift(b);
    if (path.length > longest.length) longest = path;
  }
  return longest;
}

export class MotionProbe {
  private frame = 0;
  private budget = 0;
  private origin: T.Vector3[] = [];
  private samples: number[][] = [];
  private readonly start: number;
  private readonly stop: number;
  private readonly points: T.Object3D[];
  constructor(
    private pivot: T.Object3D,
    private mmd: MmdMotionController,
    private kind: TestTurn,
    private height: number,
    path: T.Object3D[],
    private label: string,
  ) {
    this.start = pivot.rotation.y;
    this.stop = kind === "慢转" ? 60 : kind === "快转" ? 18 : 96;
    this.points = [path[0], path[Math.floor(path.length / 2)], path.at(-1)!];
    mmd.resetPose();
    mmd.setTime(0);
    mmd.setSpinActive(true);
  }

  advance(
    dt: number,
    camera: T.Camera,
    standPose: boolean,
  ): MotionTrace | undefined {
    // 固定 60 Hz 输入，低帧率设备限制追帧数量，保证每次播放使用相同轨迹。
    this.budget += Math.min(dt, 0.05) * 60;
    while (this.budget >= 1) {
      this.budget--;
      const f = ++this.frame - 60;
      const x = T.MathUtils.clamp(f / this.stop, 0, 1);
      const angle =
        this.kind === "左右"
          ? (Math.PI / 3) * Math.sin(4 * Math.PI * x) * Math.sin(Math.PI * x)
          : (Math.PI / 2) * x * x * (3 - 2 * x);
      const yaw = this.start + angle;
      this.mmd.setSpinOmega((yaw - this.pivot.rotation.y) * 60);
      this.pivot.rotation.y = yaw;
      this.pivot.updateMatrixWorld(true);
      this.mmd.update(
        1 / 60,
        { idle: true, lookAt: false, blink: false, strength: 0, standPose },
        camera,
        this.pivot,
      );
      if (f < 0) continue;
      const positions = this.points.map((b) =>
        this.pivot.worldToLocal(b.getWorldPosition(new T.Vector3())),
      );
      if (f === 0) this.origin = positions;
      this.samples.push(
        positions.map(
          (v, i) =>
            (Math.hypot(v.x - this.origin[i].x, v.z - this.origin[i].z) * 100) /
            this.height,
        ),
      );
      if (f === this.stop + 120) {
        return {
          label: this.kind + " · " + this.label,
          samples: this.samples,
          stop: this.stop,
          duration: f / 60,
        };
      }
    }
  }

  restore() {
    this.pivot.rotation.y = this.start;
    this.pivot.updateMatrixWorld(true);
    this.mmd.resetPose();
  }
}
