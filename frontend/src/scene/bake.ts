import * as THREE from 'three';
import { markShared } from './dispose';
import { pointSphere } from './instances';
import { type Built, newBuilt } from './pieces';
import type { ProceduralTextures } from './textures';

/** Peças lisas viram uma malha só, com a cor em cada vértice: fosca ou metálica. */
const MATTE = markShared(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));
const METAL = markShared(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.44, metalness: 0.62 }));

interface Bucket {
  mat: THREE.Material;
  tinted: boolean;
  textured: boolean;
  /** `color` = a cor da peça toda; sem ela, a que já está em cada vértice */
  items: { geo: THREE.BufferGeometry; matrix: THREE.Matrix4; color: THREE.Color | null }[];
  cast: boolean;
}

/** Materiais iguais de estações diferentes caem na mesma malha. */
function bucketFor(mat: THREE.MeshStandardMaterial): { key: string; mat: THREE.Material; tinted: boolean } {
  // o que já foi juntado antes (`mould`)
  if (mat === MATTE) return { key: 'matte', mat, tinted: true };
  if (mat === METAL) return { key: 'metal', mat, tinted: true };
  if (mat.vertexColors) return { key: mat.uuid, mat, tinted: true };
  // peça pintada na cor da companhia: vai para o material dela
  const own = mat.userData.bakeInto as THREE.Material | undefined;
  if (own) return { key: own.uuid, mat: own, tinted: true };
  // o aço polido (boleto do trilho) fica com o brilho dele
  const plain = mat.roughness > 0.3 && !mat.map && !mat.bumpMap && !mat.transparent && mat.emissive.getHex() === 0;
  if (plain) return mat.metalness > 0.3 ? { key: 'metal', mat: METAL, tinted: true } : { key: 'matte', mat: MATTE, tinted: true };
  if (mat.map || mat.bumpMap) return { key: mat.uuid, mat, tinted: false };
  return { key: [mat.type, mat.color.getHex(), mat.emissive.getHex(), mat.opacity, mat.roughness, mat.metalness, mat.side].join('|'), mat, tinted: false };
}

const nm = new THREE.Matrix3();

/** Passa por dezenas de milhares de pontos a cada bloco refeito: lê e escreve direto nas listas, sem objeto nenhum no caminho. */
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
  let vi = 0;
  let ii = 0;
  for (const { geo, matrix, color } of b.items) {
    const { position, normal, uv, color: own } = geo.attributes;
    const p = position.array;
    const n = normal.array;
    const count = position.count;
    const e = matrix.elements;
    const [a0, a1, a2, , a4, a5, a6, , a8, a9, a10, , a12, a13, a14] = e;
    const [n0, n1, n2, n3, n4, n5, n6, n7, n8] = nm.getNormalMatrix(matrix).elements;
    for (let k = 0, i = 0, o = vi * 3; k < count; k++, i += 3, o += 3) {
      const x = p[i];
      const y = p[i + 1];
      const z = p[i + 2];
      pos[o] = a0 * x + a4 * y + a8 * z + a12;
      pos[o + 1] = a1 * x + a5 * y + a9 * z + a13;
      pos[o + 2] = a2 * x + a6 * y + a10 * z + a14;
      const u = n[i];
      const v = n[i + 1];
      const w = n[i + 2];
      const nx = n0 * u + n3 * v + n6 * w;
      const ny = n1 * u + n4 * v + n7 * w;
      const nz = n2 * u + n5 * v + n8 * w;
      const s = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
      nor[o] = nx * s;
      nor[o + 1] = ny * s;
      nor[o + 2] = nz * s;
    }
    if (b.tinted) {
      if (color) {
        const { r, g: green, b: blue } = color;
        for (let o = vi * 3, end = o + count * 3; o < end; o += 3) {
          extra[o] = r;
          extra[o + 1] = green;
          extra[o + 2] = blue;
        }
      } else extra.set(own.array, vi * 3);
    } else if (b.textured) extra.set(uv.array, vi * 2);
    const src = geo.index?.array;
    if (src) for (let k = 0; k < src.length; k++) idx[ii++] = vi + src[k];
    else for (let k = 0; k < count; k++) idx[ii++] = vi + k;
    vi += count;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  if (b.tinted) geo.setAttribute('color', new THREE.BufferAttribute(extra, 3));
  else if (b.textured) geo.setAttribute('uv', new THREE.BufferAttribute(extra, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.boundingSphere = pointSphere(pos);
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
      const own = mesh.material as THREE.MeshStandardMaterial;
      const { key, mat, tinted } = bucketFor(own);
      let b = buckets.get(key);
      if (!b) buckets.set(key, (b = { mat, tinted, textured: !tinted && !!(mat as THREE.MeshStandardMaterial).map, items: [], cast: false }));
      b.cast ||= mesh.castShadow;
      b.items.push({
        geo: mesh.geometry,
        matrix: new THREE.Matrix4().multiplyMatrices(toRoot, mesh.matrixWorld),
        color: own.vertexColors ? null : own.color,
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

const moulds = new WeakMap<ProceduralTextures, Map<string, Built>>();

/**
 * Uma construção que se repete pelo mapa (um quadro de estação, um depósito, um pilar). É desenhada uma vez só, peça por peça, e guardada
 * já junta, uma malha por material; cada bloco refeito leva cópias dela em vez de desenhar tudo de novo. `key` tem de dizer tudo o que
 * muda o desenho, a companhia inclusive. Os materiais são os de `tex`, e vão embora com ela.
 */
export function mould(tex: ProceduralTextures, key: string, draw: () => Built): Built {
  let all = moulds.get(tex);
  if (!all) moulds.set(tex, (all = new Map()));
  let m = all.get(key);
  if (!m) {
    m = draw();
    for (const g of [m.group, m.fine]) {
      bakeMeshes(g);
      for (const c of g.children) markShared((c as THREE.Mesh).geometry);
    }
    // pontes de muitas alturas diferentes não podem encher a memória
    if (all.size > 400) all.clear();
    all.set(key, m);
  }
  const copy = newBuilt();
  for (const part of ['group', 'fine'] as const) {
    for (const c of m[part].children as THREE.Mesh[]) {
      const mesh = new THREE.Mesh(c.geometry, c.material);
      mesh.castShadow = c.castShadow;
      mesh.receiveShadow = true;
      copy[part].add(mesh);
    }
  }
  // só para ler: quem põe no lugar faz a conta em outra matriz
  copy.ties = m.ties;
  copy.props = m.props;
  return copy;
}
