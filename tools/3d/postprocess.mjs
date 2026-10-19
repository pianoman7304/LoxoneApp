// GLB post-processing / validation for the Bramasole model.
//   node postprocess.mjs optimize <in.glb> <out.glb>   dedup + weld + prune + meshopt (quantised) compression
//   node postprocess.mjs validate <file.glb>           Khronos glTF-Validator report (errors/warnings)
//   node postprocess.mjs stats <file.glb>              triangles / nodes / materials, per root node
import fs from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { dedup, weld, prune, meshopt, getBounds } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import validator from 'gltf-validator';

const [cmd, a, b] = process.argv.slice(2);
await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

function triCount(doc) {
  let t = 0;
  for (const mesh of doc.getRoot().listMeshes())
    for (const p of mesh.listPrimitives()) {
      const idx = p.getIndices();
      t += (idx ? idx.getCount() : p.getAttribute('POSITION').getCount()) / 3;
    }
  return t;
}
function walkTris(node) {
  let t = 0;
  const m = node.getMesh();
  if (m) for (const p of m.listPrimitives()) { const i = p.getIndices(); t += (i ? i.getCount() : p.getAttribute('POSITION').getCount()) / 3; }
  for (const c of node.listChildren()) t += walkTris(c);
  return t;
}

if (cmd === 'optimize') {
  const doc = await io.read(a);
  const before = triCount(doc);
  await doc.transform(
    dedup(),
    weld({ tolerance: 0.0005 }),
    prune({ keepLeaves: true, keepExtras: true }),
    meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 14, quantizeNormal: 10 }),
  );
  await io.write(b, doc);
  console.log(`optimize: ${a} -> ${b}  tris ${before} -> ${triCount(doc)}  ${(fs.statSync(b).size / 1e6).toFixed(2)} MB`);
} else if (cmd === 'validate') {
  const bytes = new Uint8Array(fs.readFileSync(a));
  const rep = await validator.validateBytes(bytes, { uri: a, ignoredIssues: [], maxIssues: 200 });
  const i = rep.issues;
  console.log(`validate ${a}: errors=${i.numErrors} warnings=${i.numWarnings} infos=${i.numInfos} hints=${i.numHints}`);
  for (const m of i.messages.filter(m => m.severity <= 1).slice(0, 25)) console.log(' ', m.severity === 0 ? 'ERROR' : 'WARN ', m.code, m.pointer, m.message);
  console.log('  info:', JSON.stringify({ gen: rep.info.generator, ext: rep.info.extensionsUsed, tri: rep.info.totalTriangleCount, vtx: rep.info.totalVertexCount, mats: rep.info.materialCount, nodes: rep.info.nodeCount, meshes: rep.info.meshCount, anim: rep.info.animationCount }));
  process.exit(i.numErrors ? 1 : 0);
} else if (cmd === 'stats') {
  const doc = await io.read(a);
  const root = doc.getRoot();
  console.log(`${a}: ${(fs.statSync(a).size / 1e6).toFixed(2)} MB, triangles ${triCount(doc)}, nodes ${root.listNodes().length}, meshes ${root.listMeshes().length}, materials ${root.listMaterials().length}, textures ${root.listTextures().length}`);
  for (const sc of root.listScenes()) for (const n of sc.listChildren()) {
    const rooms = []; (function f(x){ if (x.getName().startsWith('Room_')) rooms.push(x); x.listChildren().forEach(f); })(n);
    console.log(`  ${n.getName().padEnd(10)} tris=${String(walkTris(n)).padStart(6)} children=${n.listChildren().length} rooms=${rooms.length}`);
  }
  const bb = getBounds(doc.getRoot().listScenes()[0]);
  console.log('  bounds min', bb.min.map(v => +v.toFixed(2)), 'max', bb.max.map(v => +v.toFixed(2)));
} else {
  console.error('usage: node postprocess.mjs optimize|validate|stats ...'); process.exit(2);
}
