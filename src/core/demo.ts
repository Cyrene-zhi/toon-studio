import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { sha, type Asset } from "./loader";
export async function demo(): Promise<Asset> {
  const model = new T.Group(),
    head = new T.Group();
  model.add(head);
  head.position.set(0, 1.56, 0);
  head.rotation.set(-0.045, 0.18, -0.09);
  const teal = "#19beb1",
    cream = "#fff9ea",
    dark = "#173249",
    orange = "#ff9845",
    yellow = "#ffd35a",
    blue = "#71fff5";
  function part(
    g: T.BufferGeometry,
    c: string,
    x: number,
    y: number,
    z: number,
    parent = model,
  ) {
    const m = new T.MeshStandardMaterial({
      color: c,
      roughness: c === dark ? 0.33 : 0.64,
      metalness: 0.08,
    });
    if (c === blue) {
      m.emissive.set(c);
      m.emissiveIntensity = 0.62;
    }
    const ob = new T.Mesh(g, m);
    ob.position.set(x, y, z);
    parent.add(ob);
    return ob;
  }
  function box(
    c: string,
    w: number,
    h: number,
    d: number,
    r: number,
    x: number,
    y: number,
    z: number,
    parent = model,
  ) {
    return part(new RoundedBoxGeometry(w, h, d, 5, r), c, x, y, z, parent);
  }
  function ball(
    c: string,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    parent = model,
  ) {
    const ob = part(new T.SphereGeometry(1, 40, 24), c, x, y, z, parent);
    ob.scale.set(w, h, d);
    return ob;
  }
  box(cream, 1.36, 1.04, 0.97, 0.39, 0, 0, 0, head);
  box(teal, 1.235, 0.854, 0.6, 0.29, 0, -0.016, 0.238, head);
  box(dark, 1.16, 0.778, 0.54, 0.26, 0, -0.02, 0.294, head);
  box(dark, 0.073, 0.315, 0.073, 0.03, 0.366, 0.58, -0.08, head).rotation.z =
    -0.35;
  ball(orange, 0.125, 0.125, 0.125, 0.428, 0.77, -0.08, head);
  box(teal, 0.55, 0.14, 0.44, 0.067, 0, 0.48, -0.08, head);
  for (let i = -1; i <= 1; i++)
    box(dark, 0.06, 0.02, 0.205, 0.01, i * 0.122, 0.552, -0.08, head);
  const lip = new T.CatmullRomCurve3([
    new T.Vector3(-0.085, -0.08, 0.57),
    new T.Vector3(0, -0.13, 0.575),
    new T.Vector3(0.085, -0.08, 0.57),
  ]);
  part(new T.TubeGeometry(lip, 16, 0.016, 10, false), blue, 0, 0, 0, head);
  box(dark, 0.47, 0.3, 0.44, 0.1, 0, 1.033, 0);
  box(orange, 0.72, 0.2, 0.68, 0.095, 0, 1.006, 0);
  box(teal, 0.82, 0.65, 0.69, 0.22, 0, 0.72, 0);
  box(cream, 0.59, 0.43, 0.43, 0.13, 0, 0.733, 0.175);
  box(dark, 0.3, 0.163, 0.09, 0.042, 0, 0.76, 0.38);
  for (let i = -1; i <= 1; i++)
    box(
      i === 1 ? orange : blue,
      0.05,
      0.08,
      0.03,
      0.012,
      i * 0.076,
      0.76,
      0.435,
    );
  box(dark, 0.612, 0.17, 0.55, 0.07, 0, 0.405, 0);
  box(orange, 0.54, 0.5, 0.35, 0.1, 0, 0.777, -0.357);
  for (const s of [-1, 1]) {
    const disk = (c: string, r: number, x: number) => {
      const ob = part(
        new T.CylinderGeometry(r, r, 0.115, 48),
        c,
        s * x,
        0,
        -0.006,
        head,
      );
      ob.rotation.z = Math.PI / 2;
    };
    disk(dark, 0.316, 0.668);
    disk(teal, 0.273, 0.746);
    disk(yellow, 0.163, 0.788);
    ball(blue, 0.057, 0.124, 0.028, s * 0.228, 0.045, 0.569, head);
    for (let j = -1; j <= 1; j++)
      box(
        orange,
        0.021,
        0.066,
        0.014,
        0.007,
        s * 0.348 + j * 0.048,
        -0.126,
        0.562,
        head,
      ).rotation.z = -0.32;
    ball(dark, 0.15, 0.152, 0.15, s * 0.439, 0.86, 0);
    const arm = new T.Group();
    model.add(arm);
    arm.position.set(s * 0.484, 0.885, 0.02);
    arm.rotation.z = s === 1 ? 2.29 : -0.34;
    box(cream, 0.265, 0.377, 0.32, 0.122, 0, -0.155, 0, arm);
    box(orange, 0.282, 0.111, 0.329, 0.048, 0, -0.28, 0, arm);
    box(dark, 0.232, 0.218, 0.25, 0.09, 0, -0.421, 0, arm);
    ball(dark, 0.068, 0.093, 0.089, -s * 0.116, -0.39, 0.06, arm);
    box(dark, 0.22, 0.29, 0.259, 0.074, s * 0.218, 0.3, 0);
    box(cream, 0.382, 0.302, 0.526, 0.123, s * 0.236, 0.168, 0.054);
    box(teal, 0.395, 0.123, 0.54, 0.054, s * 0.236, 0.07, 0.054);
    box(orange, 0.135, 0.055, 0.04, 0.016, s * 0.236, 0.196, 0.316);
  }
  const hash = await sha(
    new TextEncoder().encode(
      JSON.stringify(model.children.map((o) => [o.position, o.rotation])),
    ).buffer as ArrayBuffer,
  );
  return {
    model,
    name: "PICO-01",
    hash,
    files: {},
    warnings: [],
    release() {},
  };
}
