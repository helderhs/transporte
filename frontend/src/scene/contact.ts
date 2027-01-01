import * as THREE from 'three';
import type { Copies } from './copies';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { markShared } from './dispose';
import { HUG_GLSL, HUG_UNIFORMS } from './relief';

/**
 * Sombra de contato: o escurinho onde uma peça encosta na outra. São faixas e manchas que vão do escuro ao transparente, já na malha,
 * sem nenhuma conta por quadro na tela inteira. Não depende do sol: aparece também de noite e com as sombras desligadas.
 */
const DARKEST = 0.72;

/** Textura cinza-transparente de `w`×`h`, com a força (0..1) dada por `at` (u, v de 0 a 1). */
function shadeTexture(w: number, h: number, at: (u: number, v: number) => number) {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[(y * w + x) * 4 + 3] = Math.round(255 * DARKEST * at((x + 0.5) / w, (y + 0.5) / h));
  const t = new THREE.DataTexture(data, w, h);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

const shadeMaterial = (map: THREE.Texture) =>
  markShared(new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));

/** escuro em v = 0 (o canto), some em v = 1 */
export const CONTACT_STRIP = shadeMaterial(shadeTexture(4, 32, (_, v) => (1 - v) ** 2));
/** mancha para o que está pousado no chão: escura embaixo dele e some da beirada para fora */
export const CONTACT_BLOB = shadeMaterial(
  shadeTexture(32, 32, (u, v) => {
    // entre um círculo e um quadrado, que serve tanto para caixa quanto para monte
    const r = (Math.abs(u * 2 - 1) ** 3 + Math.abs(v * 2 - 1) ** 3) ** (1 / 3);
    return 1 - THREE.MathUtils.smoothstep(r, 0.5, 1);
  }),
);

/**
 * Sombra no pé do que está pousado no chão, na medida da peça: `footprint` dá a cópia de um quadrado deitado e a "cor" dela, que
 * diz se a peça é redonda, a força e até onde a sombra vai.
 */
export const FOOT_SHADE = markShared(
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: HUG_UNIFORMS,
    vertexShader: /* glsl */ `
      ${HUG_GLSL}
      varying vec2 vAt;
      varying vec2 vHalf;
      varying vec3 vShade;
      void main() {
        vec2 size = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[2].xyz));
        vShade = instanceColor;
        // na vista das alturas o chão tem de aparecer limpo
        vShade.g *= 1.0 - hugAt(instanceMatrix[3].xz);
        vAt = position.xz * size;
        vHalf = size * 0.5 - vShade.b;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vAt;
      varying vec2 vHalf;
      varying vec3 vShade;
      void main() {
        float corner = vShade.r > 0.5 ? min(vHalf.x, vHalf.y) : 0.01;
        vec2 q = abs(vAt) - vHalf + corner;
        float far = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - corner;
        float a = 1.0 - clamp(far / vShade.b, 0.0, 1.0);
        gl_FragColor = vec4(0.012, 0.012, 0.018, a * a * vShade.g);
      }`,
  }),
);

const place = new THREE.Matrix4();
const spread = new THREE.Vector3();
const shade = new THREE.Color();

export function footprint(to: Copies, x: number, y: number, z: number, sx: number, sz: number, turn: number, round: boolean, strength: number, reach: number) {
  place.makeRotationY(turn).scale(spread.set(sx + reach * 2, 1, sz + reach * 2)).setPosition(x, y, z);
  to.push(place, shade.setRGB(round ? 1 : 0, strength, reach, THREE.LinearSRGBColorSpace));
}

type P3 = [number, number, number];

/** Faixa do canto a–b até onde ela some (`out`). `from` acima de 0 começa já mais clara. */
export function contactStrip(a: P3, b: P3, out: P3, from = 0) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...b.map((c, k) => c + out[k]), ...a.map((c, k) => c + out[k])], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, from, 1, from, 1, 1, 0, 1], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

export const joinStrips = (list: THREE.BufferGeometry[]) => markShared(mergeGeometries(list));

/** Mancha de lado 1 deitada no chão. */
export const blobGeometry = () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
