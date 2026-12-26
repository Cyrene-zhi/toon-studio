import type { Profile, Params, Tier } from "./types";
export function probe(gl: WebGL2RenderingContext): Profile {
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  const renderer = String(
    gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
  );
  const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE),
    buffer = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
    samples = gl.getParameter(gl.MAX_SAMPLES);
  const soft = /SwiftShader|llvmpipe|software|Basic Render/i.test(renderer);
  const strong =
    !soft &&
    (/GeForce|NVIDIA|RTX|Radeon.*RX\s?\d|Apple\s?M\d|Apple GPU/i.test(
      renderer,
    ) &&
      !/Intel/i.test(renderer));
  const mid =
    !soft &&
    /Intel.*Arc|Radeon|Iris|Adreno|Mali|AMD|Intel/i.test(renderer) &&
    Math.min(maxSize, buffer) >= 4096 &&
    samples >= 2;
  const auto: Tier =
    strong && Math.min(maxSize, buffer) >= 8192 && samples >= 4
      ? "high"
      : mid
        ? "standard"
        : "lite";
  return {
    renderer,
    maxSize,
    buffer,
    samples,
    auto,
  };
}
export function quality(g: Profile, p: Params) {
  const tier = p.gpu === "auto" ? g.auto : p.gpu;
  return {
    tier,
    dpr: tier === "high" ? 2 : tier === "standard" ? 1.75 : 1.5,
    samples:
      tier === "high"
        ? Math.min(4, g.samples)
        : tier === "standard"
          ? Math.min(2, g.samples)
          : 0,
  };
}
