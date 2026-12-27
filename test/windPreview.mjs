import assert from "node:assert/strict";

// 本地检查事件映射、场景与渲染通道边界。GL 只记录绘制调用，不做像素断言。
export function checkPreview({
  T,
  DEFAULT_WIND,
  WindCard,
  WindVisual,
  WindField,
  Pipeline,
  defaults,
  views,
}) {
  const strong = { ...DEFAULT_WIND, preset: "strong", strength: 0.95 };
  let current = DEFAULT_WIND;
  function getControl(predicate) {
    const visit = (element) => {
      if (Array.isArray(element)) {
        for (const child of element) {
          const hit = visit(child);
          if (hit) return hit;
        }
      }
      if (!element?.props) return;
      if (predicate(element.props)) return element.props;
      return visit(element.props.children);
    };
    const match = visit(
      WindCard({
        cfg: current,
        onChange: (v) => (current = v),
        canSimulate: true,
        playing: true,
      }),
    );
    assert(match);
    return match;
  }
  getControl((p) => p.children === "强风").onClick();
  assert.deepEqual(current, strong);
  const dial = getControl((p) => p.role === "slider");
  const event = {
    currentTarget: {
      setPointerCapture() {},
      hasPointerCapture: () => true,
      getBoundingClientRect: () => ({
        left: 0,
        top: 0,
        width: 100,
        height: 100,
      }),
    },
    button: 0,
    pointerId: 1,
  };
  dial.onPointerDown({ ...event, clientX: 0, clientY: 50 });
  assert.equal(current.azimuthDeg, 90);
  dial.onPointerMove({ ...event, clientX: 50, clientY: 0 });
  assert.equal(current.azimuthDeg, 180);
  getControl((p) => p.children === "右侧吹").onClick();
  assert.equal(current.azimuthDeg, 270);
  getControl((p) => p["aria-label"] === "风向仰角").onChange({
    target: { value: "-25" },
  });
  assert.equal(current.pitchDeg, -25);
  getControl((p) => p.children === "跟随人物转").onClick();
  assert.equal(current.space, "model");
  getControl((p) => p["aria-label"] === "重置风场为无风").onClick();
  assert.deepEqual(current, DEFAULT_WIND);
  const pivot = new T.Group(),
    helper = new WindVisual();
  helper.update(DEFAULT_WIND, pivot, 1.7, 1.8, 0);
  assert(!helper.visible);
  helper.update(strong, pivot, 1.7, 1.8, 0.01);
  assert(helper.visible);
  const arrow = helper.children.find((o) => o.isMesh);
  const lines = helper.children.find((o) => o.isLineSegments);
  const stream = lines.geometry.attributes.position;
  assert(stream.count === 20 * 6 * 2);
  const first = stream.array.slice();
  helper.update(strong, pivot, 1.7, 1.8, 0.02);
  assert.notDeepEqual(first, stream.array);
  const second = stream.array.slice();
  pivot.rotation.y = Math.PI / 2;
  helper.update(strong, pivot, 1.7, 1.8, 0.02);
  assert.deepEqual(second, stream.array);
  assert(arrow.position.z > 0.2);
  helper.update({ ...strong, space: "model" }, pivot, 1.7, 1.8, 0.02);
  assert(arrow.position.x > 0.2 && Math.abs(arrow.position.z) < 1e-5);
  helper.update({ ...strong, showVisual: false }, pivot, 1.7, 1.8, 0.03);
  assert(!helper.visible);
  helper.update(strong, pivot, 1.7, 1.8, 0.04);

  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera();
  const calls = [];
  let target;
  const gl = {
    extensions: { has: () => false },
    setClearColor() {},
    setRenderTarget(t) {
      target = t;
    },
    render(obj) {
      if (obj === scene && scene.children.includes(helper)) calls.push(target);
    },
  };
  const pipeline = new Pipeline(gl);
  const mat = {
    setInspection() {},
    setPicked() {},
    setPartHighlightActive() {},
    reveal: () => 1,
    use() {},
    linePass() {},
    bindLines() {},
  };
  for (const outline of ["hull", "screen"]) {
    const draw = (exporting) =>
      pipeline.render(
        scene,
        cam,
        mat,
        { ...defaults, outline },
        128,
        128,
        0,
        exporting,
        undefined,
        helper,
      );
    draw(false);
    assert.equal(calls.length, 1);
    assert.equal(calls.pop(), pipeline.main);
    assert.equal(helper.parent, null);
    for (const view of Object.keys(views)) {
      draw(true);
      assert.equal(calls.length, 0, view);
    }
    gl.render = (obj) => {
      if (obj === scene && helper.parent)
        throw Error("test interrupted render");
    };
    assert.throws(() => draw(false), /test interrupted/);
    assert.equal(helper.parent, null);
    gl.render = (obj) => {
      if (obj === scene && scene.children.includes(helper)) calls.push(target);
    };
  }
  helper.dispose();
  pipeline.dispose();

  const field = new WindField(
    { worldCenter: new T.Vector3(), radius: 0.1 },
    null,
  );
  const cfg = { ...strong, pitchDeg: 0, gustiness: 0 };
  field.prepare(cfg, new T.Quaternion(), 1, 1);
  function accel(x, z, category = "cloth", windSens = 1, along = false) {
    const pos = new T.Vector3(x, 0, z);
    const p = {
      category,
      windSens,
      u: 1,
      depth: 3,
      windPhase: 1,
      flutter: 1,
      curr: pos,
      prev: pos,
      isLowerSkirt: false,
      isEarHair: false,
      inwardLockDir: new T.Vector3(0, 0, 1),
    };
    const parent = pos
      .clone()
      .add(new T.Vector3(0, along ? 0 : 1, along ? 1 : 0));
    return field.acceleration(p, parent, 1, 120).clone();
  }
  const free = accel(1, 0).z;
  assert(free < 0);
  assert(Math.abs(accel(0, -0.2).z / free - 0.65) < 1e-6);
  assert(Math.abs(accel(0, 0.1).z / free - 0.35) < 1e-6);
  assert(Math.abs(accel(1, 0, "cloth", 1, true).z / free - 0.22) < 1e-6);
  assert.equal(accel(0, 0.1, "bangs").z, 0);
  assert.equal(accel(1, 0, "chest").length(), 0);
  assert.equal(accel(1, 0, "hanging", 0).length(), 0);
  console.log("WIND_PREVIEW_PASS");
}
