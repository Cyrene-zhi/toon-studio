import { SphereGeometry } from "three";
import { PNG } from "pngjs";
export function fixture(kind) {
  const g = new SphereGeometry(0.8, 48, 32);
  const chunks = [],
    doc = {
      asset: { version: "2.0" },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      buffers: [{}],
      bufferViews: [],
      accessors: [],
      materials: [{ pbrMetallicRoughness: { metallicFactor: 0 } }],
    };
  let offset = 0;
  function append(x) {
    const b = Buffer.from(x.buffer, x.byteOffset, x.byteLength),
      pad = (4 - (b.length % 4)) % 4;
    chunks.push(b, Buffer.alloc(pad));
    doc.bufferViews.push({
      buffer: 0,
      byteOffset: offset,
      byteLength: b.length,
    });
    offset += b.length + pad;
    return doc.bufferViews.length - 1;
  }
  function add(array, type, extra = {}) {
    const count = array.length / { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[type];
    return (
      doc.accessors.push({
        bufferView: append(array),
        componentType: array instanceof Uint16Array ? 5123 : 5126,
        count,
        type,
        ...extra,
      }) - 1
    );
  }
  let positions = g.attributes.position.array;
  const dirty = kind === "dirty";
  if (dirty)
    positions = new Float32Array([...positions, 200, 1000, 0, 200, 1500, 0]);
  const attrs = {
    POSITION: add(positions, "VEC3", {
      min: [-0.8, -0.8, -0.8],
      max: dirty ? [200, 1500, 0.8] : [0.8, 0.8, 0.8],
    }),
  };
  const count = positions.length / 3;
  const primitive = {
    attributes: attrs,
    indices: add(g.index.array, "SCALAR"),
    material: 0,
  };
  doc.meshes = [{ primitives: [primitive] }];
  if (dirty)
    doc.meshes[0].primitives.push({
      attributes: { POSITION: attrs.POSITION },
      indices: add(new Uint16Array([count - 2, count - 1]), "SCALAR"),
      mode: 1,
    });
  if (!dirty) attrs.NORMAL = add(g.attributes.normal.array, "VEC3");
  if (kind === "skin") {
    doc.nodes.push({ rotation: [0, 0, 0.1, Math.sqrt(0.99)] });
    doc.scenes[0].nodes.push(1);
    doc.nodes[0].skin = 0;
    doc.skins = [{ joints: [1] }];
    attrs.JOINTS_0 = add(new Uint16Array(count * 4), "VEC4");
    attrs.WEIGHTS_0 = add(
      Float32Array.from({ length: count * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0)),
      "VEC4",
    );
  }
  if (["texture", "alpha", "mask"].includes(kind)) {
    const tex = new PNG({ width: 64, height: 64 });
    for (let i = 0; i < 4096; i++)
      tex.data.set(
        [
          i % 16 > 7 ? 245 : 45,
          110,
          145,
          kind === "alpha" && i % 64 < 4 && i < 256
            ? 80
            : kind === "mask" && i % 16 >= 8
              ? 0
              : 255,
        ],
        4 * i,
      );
    doc.images = [
      { bufferView: append(PNG.sync.write(tex)), mimeType: "image/png" },
    ];
    doc.textures = [{ source: 0 }];
    attrs.TEXCOORD_0 = add(g.attributes.uv.array, "VEC2");
    doc.materials[0].pbrMetallicRoughness.baseColorTexture = { index: 0 };
    doc.materials[0].alphaMode =
      kind === "texture" ? "OPAQUE" : kind === "mask" ? "MASK" : "BLEND";
  } else {
    attrs.COLOR_0 = add(
      Float32Array.from(
        { length: count * 3 },
        (_, i) => [0.05, 0.62, 0.34][i % 3],
      ),
      "VEC3",
    );
    if (kind === "vcol") delete primitive.material;
  }
  doc.buffers[0].byteLength = offset;
  const json = JSON.stringify(doc),
    padded = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4));
  const word = (x) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(x);
    return b;
  };
  return Buffer.concat([
    Buffer.from("glTF"),
    word(2),
    word(28 + padded.length + offset),
    word(padded.length),
    Buffer.from("JSON"),
    padded,
    word(offset),
    word(0x004e4942),
    ...chunks,
  ]);
}
