// Loads a .glb in node with its pictures stripped (tools/vehicle_textures.py handles those).
import { readFileSync } from 'fs';
import path from 'path';
export async function loadGLB(nm, file) {
  const T = path.join(nm, 'three');
  const { GLTFLoader } = await import(path.join(T, 'examples/jsm/loaders/GLTFLoader.js'));
  const { MeshoptDecoder } = await import(path.join(T, 'examples/jsm/libs/meshopt_decoder.module.js'));
  const d = readFileSync(file), n = d.readUInt32LE(12), j = JSON.parse(d.subarray(20, 20 + n).toString()), rest = d.subarray(20 + n);
  delete j.images; delete j.textures; delete j.samplers;
  for (const m of j.materials || []) { delete m.normalTexture; delete m.occlusionTexture; delete m.emissiveTexture; if (m.pbrMetallicRoughness) { delete m.pbrMetallicRoughness.baseColorTexture; delete m.pbrMetallicRoughness.metallicRoughnessTexture; } }
  const drop = a => (a || []).filter(e => e !== 'EXT_texture_webp'); j.extensionsUsed = drop(j.extensionsUsed); j.extensionsRequired = drop(j.extensionsRequired);
  let s = Buffer.from(JSON.stringify(j)); s = Buffer.concat([s, Buffer.alloc((4 - s.length % 4) % 4, 32)]);
  const h = Buffer.from(d.subarray(0, 20)); h.writeUInt32LE(20 + s.length + rest.length, 8); h.writeUInt32LE(s.length, 12);
  const out = Buffer.concat([h, s, rest]);
  const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await new Promise((ok, bad) => loader.parse(out.buffer.slice(out.byteOffset, out.byteOffset + out.length), '', ok, bad));
  gltf.scene.updateMatrixWorld(true);
  return { gltf, json: j };
}
