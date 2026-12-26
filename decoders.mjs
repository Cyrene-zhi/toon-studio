import { cpSync, mkdirSync, rmSync } from "node:fs";
const lib = "node_modules/three/examples/jsm/libs/";
mkdirSync("public/decoders/draco", { recursive: true });
for (const file of [
  "draco_decoder.js",
  "draco_decoder.wasm",
  "draco_wasm_wrapper.js",
])
  cpSync(lib + "draco/gltf/" + file, "public/decoders/draco/" + file);
rmSync("public/decoders/draco/draco_encoder.js", { force: true });
cpSync(
  lib + "meshopt_decoder.module.js",
  "public/decoders/meshopt_decoder.module.js",
);
