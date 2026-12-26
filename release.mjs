import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { zipSync, unzipSync, strToU8 } from "fflate";
const files = {};
function include(path) {
  if (statSync(path).isDirectory())
    for (const file of readdirSync(path)) include(path + "/" + file);
  else files["toon_web/" + path] = new Uint8Array(readFileSync(path));
}
for (const item of [
  "src",
  "test",
  "dist",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "vite.config.ts",
  "index.html",
  "启动工作台.cmd",
  "serve.mjs",
  "decoders.mjs",
  "release.mjs",
  "README.md",
  ".gitignore",
])
  include(item);
// 仓库的界面截图不随离线包分发，去掉对应预览段落，避免解压后出现失效图片。
files["toon_web/README.md"] = strToU8(
  readFileSync("README.md", "utf8").replace(/^## 界面预览\s[\s\S]*?(?=^## )/m, ""),
);
let licenses =
  "Draco decoder · Google Draco Authors · Apache 2.0\n" +
  readFileSync("node_modules/typescript/LICENSE.txt", "utf8");
for (const [path, dep] of Object.entries(
  JSON.parse(readFileSync("package-lock.json")).packages,
)) {
  if (!path || (dep.dev && !path.endsWith("meshoptimizer"))) continue;
  for (const f of readdirSync(path))
    if (/^licen[sc]e(\.md|\.txt)?$/i.test(f))
      licenses +=
        "\n\n" +
        path.slice(13) +
        " " +
        dep.version +
        "\n" +
        readFileSync(path + "/" + f, "utf8");
}
files["toon_web/THIRD_PARTY_NOTICES.txt"] = strToU8(licenses);
const out = zipSync(files, { level: 6 });
const check = unzipSync(out);
if (
  Object.keys(check).length !== Object.keys(files).length ||
  Object.keys(check).some((k) =>
    /\.(glb|gltf|obj|mtl|vrm|fbx|blend|pmx|pmd|spa|sph|tga|bmp|png|jpe?g|webp)$/i.test(k),
  )
)
  throw Error("发布包内容异常");
const version = JSON.parse(readFileSync("package.json", "utf8")).version;
writeFileSync("Toon-Studio-" + version + "-zh.zip", out);
console.log(out.length, Object.keys(check).length);
