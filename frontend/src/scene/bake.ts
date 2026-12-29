import * as THREE from 'three';
import { markShared } from './dispose';

/** Peças lisas viram uma malha só, com a cor em cada vértice: fosca ou metálica. */
const MATTE = markShared(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));
const METAL = markShared(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.44, metalness: 0.62 }));

interface Bucket {
  mat: THREE.Material;
  tinted: boolean;
  textured: boolean;
  items: { geo: THREE.BufferGeometry; matrix: THREE.Matrix4; color: THREE.Color }[];
  cast: boolean;
}

/** Materiais iguais de estações diferentes caem na mesma malha. */
function bucketFor(mat: THREE.MeshStandardMaterial): { key: string; mat: THREE.Material; tinted: boolean } {
  // o aço polido (boleto do trilho) fica com o brilho dele
  // peça pintada na cor da companhia: vai para o material dela
  const own = mat.userData.bakeInto as THREE.Material | undefined;
  if (own) return { key: own.uuid, mat: own, tinted: true };
  const plain = mat.roughness > 0.3 && !mat.map && !mat.bumpMap && !mat.transparent && !mat.vertexColors && mat.emissive.getHex() === 0;
  if (plain) return mat.metalness > 0.3 ? { key: 'metal', mat: METAL, tinted: true } : { key: 'matte', mat: MATTE, tinted: true };
  if (mat.map || mat.bumpMap) return { key: mat.uuid, mat, tinted: false };
  return { key: [mat.type, mat.color.getHex(), mat.emissive.getHex(), mat.opacity, mat.roughness, mat.metalness].join('|'), mat, tinted: false };
}

function merge(b: Bucket): THREE.Mesh {
  let verts = 0;
  let indices = 0;
  for (const { geo } of b.items) {
    verts += geo.attributes.position.count;
    indices += geo.index?.count ?? geo.attributes.position.count;
  }
  const pos = new Float32Array(verts * 3);
  const nor = new Float32Array(verts * 3);
  const extra = new Float32Array(b.tinted ? verts * 3 : b.textured ? verts * 2 : 0);
  const idx = new Uint32Array(indices);
  const v = new THREE.Vector3();
  const nm = new THREE.Matrix3();
  let vi = 0;
  let ii = 0;
  for (const { geo, matrix, color } of b.items) {
    const p = geo.attributes.position;
    const n = geo.attributes.normal;
    const uv = geo.attributes.uv;
    nm.getNormalMatrix(matrix);
    for (let k = 0; k < p.count; k++) {
      const o = vi + k;
      v.fromBufferAttribute(p, k).applyMatrix4(matrix).toArray(pos, o * 3);
      v.fromBufferAttribute(n, k).applyMatrix3(nm).normalize().toArray(nor, o * 3);
      if (b.tinted) color.toArray(extra, o * 3);
      else if (b.textured) {
        extra[o * 2] = uv.getX(k);
        extra[o * 2 + 1] = uv.getY(k);
      }
    }
    const src = geo.index;
    const count = src?.count ?? p.count;
    for (let k = 0; k < count; k++) idx[ii++] = vi + (src ? src.getX(k) : k);
    vi += p.count;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  if (b.tinted) geo.setAttribute('color', new THREE.BufferAttribute(extra, 3));
  else if (b.textured) geo.setAttribute('uv', new THREE.BufferAttribute(extra, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  const mesh = new THREE.Mesh(geo, b.mat);
  mesh.castShadow = b.cast;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Junta todas as malhas soltas de `root` numa por material, já na posição final. Cada peça de estação, ponte ou depósito pode
 * continuar sendo escrita como um `Mesh` simples; o que chega à placa de vídeo são poucos desenhos. O que se mexe fica em `live`.
 */
export function bakeMeshes(root: THREE.Object3D, live?: ReadonlySet<THREE.Object3D>) {
  root.updateMatrixWorld(true);
  const toRoot = root.matrixWorld.clone().invert();
  const buckets = new Map<string, Bucket>();
  const gone: THREE.Object3D[] = [];
  const visit = (o: THREE.Object3D) => {
    if (live?.has(o)) return;
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      const { key, mat, tinted } = bucketFor(mesh.material as THREE.MeshStandardMaterial);
      let b = buckets.get(key);
      if (!b) buckets.set(key, (b = { mat, tinted, textured: !tinted && !!(mat as THREE.MeshStandardMaterial).map, items: [], cast: false }));
      b.cast ||= mesh.castShadow;
      b.items.push({
        geo: mesh.geometry,
        matrix: new THREE.Matrix4().multiplyMatrices(toRoot, mesh.matrixWorld),
        color: (mesh.material as THREE.MeshStandardMaterial).color,
      });
      gone.push(mesh);
    }
    for (const c of o.children) visit(c);
  };
  visit(root);
  for (const m of gone) m.removeFromParent();
  // grupos que ficaram vazios
  for (const c of [...root.children]) if (!(c as THREE.Mesh).isMesh && !live?.has(c)) prune(c);
  for (const b of buckets.values()) root.add(merge(b));
}

function prune(o: THREE.Object3D) {
  for (const c of [...o.children]) if (!(c as THREE.Mesh).isMesh) prune(c);
  if (!o.children.length) o.removeFromParent();
}
