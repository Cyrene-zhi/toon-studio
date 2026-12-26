import { page, browser, errors, shot } from "./browser.mjs";
import { fixture } from "./fixtures.mjs";
import { MeshoptEncoder } from "meshoptimizer";
import draco from "draco3dgltf";
import { PNG } from "pngjs";
import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import assert from "node:assert/strict";
const original = fixture("vcol");
const jsonEnd = 20 + original.readUInt32LE(12);
const raw = original.subarray(jsonEnd + 8);
function pack(doc, bin) {
  const json = Buffer.from(JSON.stringify(doc)),
    pad = Buffer.alloc((4 - (json.length % 4)) % 4, 32);
  const word = (x) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(x);
    return b;
  };
  return Buffer.concat([
    original.subarray(0, 8),
    word(28 + json.length + pad.length + bin.length),
    word(json.length + pad.length),
    Buffer.from("JSON"),
    json,
    pad,
    word(bin.length),
    word(0x004e4942),
    bin,
  ]);
}
function doc() {
  return JSON.parse(original.subarray(20, jsonEnd));
}
async function meshopt() {
  await MeshoptEncoder.ready;
  const d = doc(),
    chunks = [],
    name = "EXT_meshopt_compression";
  let n = 0;
  for (const [i, b] of d.bufferViews.entries()) {
    const a = d.accessors[i],
      indices = a.type === "SCALAR",
      stride = indices ? 2 : 12,
      mode = indices ? "TRIANGLES" : "ATTRIBUTES";
    const bytes = MeshoptEncoder.encodeGltfBuffer(
      new Uint8Array(raw.subarray(b.byteOffset, b.byteOffset + b.byteLength)),
      a.count,
      stride,
      mode,
    );
    b.extensions = {
      [name]: {
        buffer: 0,
        byteOffset: n,
        byteLength: bytes.length,
        count: a.count,
        byteStride: stride,
        mode,
      },
    };
    b.buffer = 1;
    chunks.push(bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4));
    n += bytes.length + ((4 - (bytes.length % 4)) % 4);
  }
  d.extensionsUsed = d.extensionsRequired = [name];
  d.buffers.unshift({ byteLength: n });
  return pack(d, Buffer.concat(chunks));
}
async function dracoFile() {
  const m = await draco.createEncoderModule(),
    mesh = new m.Mesh(),
    builder = new m.MeshBuilder(),
    encoder = new m.Encoder(),
    array = new m.DracoInt8Array();
  const d = doc(),
    primitive = d.meshes[0].primitives[0],
    attrs = {};
  for (const [k, i] of Object.entries(primitive.attributes)) {
    const b = d.bufferViews[i],
      a = d.accessors[i];
    attrs[k] = builder.AddFloatAttributeToMesh(
      mesh,
      k === "COLOR_0" ? m.COLOR : m[k],
      a.count,
      3,
      new Float32Array(raw.buffer, raw.byteOffset + b.byteOffset, a.count * 3),
    );
  }
  const b = d.bufferViews[primitive.indices];
  builder.AddFacesToMesh(
    mesh,
    b.byteLength / 6,
    new Uint32Array(
      new Uint16Array(
        raw.buffer,
        raw.byteOffset + b.byteOffset,
        b.byteLength / 2,
      ),
    ),
  );
  const n = encoder.EncodeMeshToDracoBuffer(mesh, array),
    data = Buffer.alloc(Math.ceil(n / 4) * 4);
  for (let i = 0; i < n; i++) data[i] = array.GetValue(i);
  for (const obj of [array, encoder, builder, mesh]) m.destroy(obj);
  d.bufferViews = [{ buffer: 0, byteLength: n }];
  d.buffers = [{ byteLength: data.length }];
  for (const a of d.accessors) delete a.bufferView;
  const name = "KHR_draco_mesh_compression";
  d.extensionsRequired = d.extensionsUsed = [name];
  primitive.extensions = { [name]: { bufferView: 0, attributes: attrs } };
  return pack(d, data);
}
function vrm() {
  const d = doc(),
    humanBones = {};
  function bone(key, parent, x, y, z = 0) {
    const node =
      d.nodes.push({ name: key, translation: [x, y, z], children: [] }) - 1;
    humanBones[key] = { node };
    if (parent) d.nodes[humanBones[parent].node].children.push(node);
    else d.scenes[0].nodes.push(node);
  }
  bone("hips", null, 0, 0);
  bone("spine", "hips", 0, 0.12);
  bone("head", "spine", 0, 0.28);
  for (const [s, f] of [
    ["left", 1],
    ["right", -1],
  ]) {
    bone(s + "Eye", "head", f * 0.1, 0.02, 0.4);
    for (const part of ["Leg", "Arm"]) {
      const h = part === "Leg",
        a = s + "Upper" + part,
        b = s + "Lower" + part;
      bone(a, h ? "hips" : "spine", f * 0.1, h ? -0.1 : 0.08);
      bone(b, a, h ? 0 : f * 0.15, h ? -0.16 : 0);
      bone(
        s + (h ? "Foot" : "Hand"),
        b,
        h ? 0 : f * 0.1,
        h ? -0.15 : 0,
        h ? 0.06 : 0,
      );
    }
  }
  d.extensionsUsed = ["VRMC_vrm", "VRMC_materials_mtoon"];
  d.extensions = {
    VRMC_vrm: {
      specVersion: "1.0",
      meta: {
        name: "Sample",
        authors: ["Test"],
        licenseUrl: "https://vrm.dev/licenses/1.0/",
      },
      humanoid: { humanBones },
    },
  };
  d.meshes[0].primitives[0].material = 0;
  d.materials[0].extensions = {
    VRMC_materials_mtoon: {
      specVersion: "1.0",
      shadeColorFactor: [0.3, 0.4, 0.6],
      outlineWidthMode: "none",
    },
  };
  return pack(d, raw);
}
async function upload(name, buffer) {
  await page
    .locator("#model")
    .setInputFiles({ name, buffer, mimeType: "application/octet-stream" });
  await page.waitForFunction(
    (n) =>
      document.querySelector(".meta").textContent.includes(n) ||
      document.querySelector(".alert"),
    name,
    { timeout: 10000 },
  );
  await page.waitForTimeout(450);
  console.log(name, await page.locator(".alert").allTextContents());
  assert((await page.locator(".meta").textContent()).includes(name));
}
try {
  for (const size of [
    { width: 390, height: 844 },
    { width: 1330, height: 840 },
  ]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(320);
    const canvas = page.locator("canvas");
    const img = PNG.sync.read(await canvas.screenshot());
    assert(img.data.some((v, i) => i % 4 === 0 && v < 70));
    await page.getByText("侧面", { exact: true }).click();
    await page.waitForTimeout(300);
    const side = PNG.sync.read(await canvas.screenshot());
    assert(
      img.data.filter((v, i) => Math.abs(v - side.data[i]) > 20).length > 500,
    );
    await page.getByText("正面", { exact: true }).click();
  }
  await upload("draco.glb", await dracoFile());
  await upload("meshopt.glb", await meshopt());
  await upload("bones.vrm", vrm());
  await shot("vrm");
  await page.getByText("512", { exact: true }).click();
  const wait = page.waitForEvent("download", { timeout: 15000 });
  await page.locator(".primary").click();
  const zip = unzipSync(readFileSync(await (await wait).path()));
  const m = JSON.parse(Buffer.from(zip["render_manifest.json"]));
  console.log(m.materials, m.views.closeup_face.focus);
  assert(m.materials.some((x) => x.native));
  assert.equal(m.views.closeup_face.focus, "eyes");
  await page.getByRole("button", { name: "高级", exact: true }).click();
  await page.getByText("保留原生 MToon").click();
  await page
    .locator("canvas")
    .evaluate((c) =>
      c.getContext("webgl2").getExtension("WEBGL_lose_context").loseContext(),
    );
  await page.locator(".alert").waitFor();
  assert.match(await page.locator(".alert").innerText(), /上下文丢失/);
  console.log("CONTEXT PASS");
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
