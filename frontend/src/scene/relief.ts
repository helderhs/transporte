import * as THREE from 'three';
import type { World } from '@engine/world/World';
import type { TileBounds } from './dispose';

/**
 * Vista das alturas: o próprio chão ganha a grade dos tiles e uma cor por nível, e as árvores encolhem para não tampar.
 * Aparece em volta do mouse com uma ferramenta na mão ou no mapa inteiro (tecla G). É só shader: desligada, custa um `if`.
 */

/** Cor de cada nível, do mar (0) ao pico mais alto permitido (15). A legenda e os mapas usam as mesmas. */
export const LEVEL_COLORS = [
  0x4f9d8c, 0x6fb56b, 0xb2cf63, 0xefd965, 0xf0a748, 0xdd7440, 0xb4473f, 0x87406a, 0x77599c, 0x8d86c2, 0xa7add6, 0xbfc8e2, 0xcfd7e8, 0xdce2ee, 0xe8ecf4, 0xf4f6fa,
];

/** o tile d'água fica fora da pintura */
const WATER = 255;

/** A cor de luz que, depois do tone mapping (ACES) com exposição 1, aparece na tela igual a `hex`. */
function beforeToneMapping(hex: number) {
  const toFit = new THREE.Matrix3().set(1.60475, -0.53108, -0.07367, -0.10208, 1.10813, -0.00605, -0.00327, -0.07276, 1.07602).invert();
  const toLight = new THREE.Matrix3().set(0.59719, 0.35458, 0.04823, 0.076, 0.90834, 0.01566, 0.0284, 0.13383, 0.83777).invert();
  const v = new THREE.Vector3(...new THREE.Color(hex).toArray()).applyMatrix3(toFit);
  const unfit = (y: number) => {
    const a = 1 - 0.983729 * y;
    const b = 0.0245786 - 0.432951 * y;
    return (-b + Math.sqrt(b * b + 4 * a * (0.000090537 + 0.238081 * y))) / (2 * a);
  };
  v.set(unfit(v.x), unfit(v.y), unfit(v.z)).applyMatrix3(toLight).multiplyScalar(0.6);
  return v.max(new THREE.Vector3());
}

/** Os mesmos objetos em todo material que participa: mudar aqui muda em todos. */
const shared = {
  /** alturas dos quatro cantos de cada tile (N, L, S, O), como a simulação as vê */
  uReliefMap: { value: null as THREE.Texture | null },
  /** altura desenhada do chão em cada canto do mapa */
  uGroundMap: { value: null as THREE.Texture | null },
  /** x, y do mouse em tiles, raio e força */
  uReliefSpot: { value: new THREE.Vector4(0, 0, 1, 0) },
  uReliefAll: { value: 0 },
  uReliefLight: { value: 1 },
  uReliefColors: { value: LEVEL_COLORS.map(beforeToneMapping) },
};

const AT_GLSL = /* glsl */ `
  uniform vec4 uReliefSpot;
  uniform float uReliefAll;
  float reliefAt(vec2 p) {
    return max(uReliefAll, uReliefSpot.w * (1.0 - smoothstep(uReliefSpot.z * 0.62, uReliefSpot.z, distance(p, uReliefSpot.xy))));
  }
`;

/** `hugGround(p, root)`: o que nasce em `root` encolhe até o chão onde a vista das alturas está forte. */
export const HUG_GLSL = /* glsl */ `
  ${AT_GLSL}
  uniform sampler2D uGroundMap;
  float hugAt(vec2 p) {
    return uReliefAll + uReliefSpot.w > 0.0 ? smoothstep(0.5, 0.85, reliefAt(p)) : 0.0;
  }
  vec3 hugGround(vec3 p, vec3 root) {
    float hug = hugAt(root.xz);
    if (hug <= 0.0) return p;
    vec2 size = vec2(textureSize(uGroundMap, 0));
    vec3 foot = vec3(root.x, textureLod(uGroundMap, (root.xz + 0.5) / size, 0.0).r, root.z);
    return foot + (p - foot) * mix(1.0, 0.34, hug);
  }
`;
export const HUG_UNIFORMS = { uReliefSpot: shared.uReliefSpot, uReliefAll: shared.uReliefAll, uGroundMap: shared.uGroundMap };

/** Para material de peça instanciada que tamparia o chão (tronco, pedra, cerca viva): encolhe com a vista das alturas. */
export function hugsGround(shader: THREE.WebGLProgramParametersWithUniforms) {
  Object.assign(shader.uniforms, HUG_UNIFORMS);
  shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${HUG_GLSL}`).replace(
    '#include <project_vertex>',
    /* glsl */ `
    vec4 mvPosition = vec4(transformed, 1.0);
    #ifdef USE_INSTANCING
      mvPosition = instanceMatrix * mvPosition;
      mvPosition.xyz = hugGround(mvPosition.xyz, instanceMatrix[3].xyz);
    #endif
    mvPosition = modelViewMatrix * mvPosition;
    gl_Position = projectionMatrix * mvPosition;`,
  );
}

/** Para o material do terreno. A malha do chão está em coordenadas de tile, então x e z já dizem o tile. */
export function paintsRelief(shader: THREE.WebGLProgramParametersWithUniforms) {
  Object.assign(shader.uniforms, shared);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vTile;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTile = position.xz;');
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      /* glsl */ `#include <common>
      ${AT_GLSL}
      varying vec2 vTile;
      uniform highp sampler2D uReliefMap;
      uniform float uReliefLight;
      uniform vec3 uReliefColors[${LEVEL_COLORS.length}];
      vec3 levelColor(float h) {
        int k = int(h);
        return mix(uReliefColors[k], uReliefColors[min(k + 1, ${LEVEL_COLORS.length - 1})], h - float(k));
      }`,
    )
    .replace(
      '#include <opaque_fragment>',
      /* glsl */ `
      if (uReliefAll + uReliefSpot.w > 0.0) {
        vec2 px = fwidth(vTile);
        ivec2 tile = clamp(ivec2(floor(vTile)), ivec2(0), textureSize(uReliefMap, 0) - 1);
        vec4 c = floor(texelFetch(uReliefMap, tile, 0) * 255.0 + 0.5);
        vec2 f = vTile - vec2(tile);
        // as mesmas duas faces planas de World.surfaceZ: h = altura, g = para onde ela sobe
        float h;
        vec2 g;
        if (c.x == c.z) {
          g = f.x >= f.y ? vec2(c.y - c.x, c.z - c.y) : vec2(c.z - c.w, c.w - c.x);
          h = c.x + dot(g, f);
        } else if (f.x + f.y <= 1.0) {
          g = vec2(c.y - c.x, c.w - c.x);
          h = c.x + dot(g, f);
        } else {
          g = vec2(c.z - c.w, c.z - c.y);
          h = c.z - dot(g, 1.0 - f);
        }
        float bend = fwidth(h);
        float on = c.x > ${WATER - 1}.0 ? 0.0 : reliefAt(vTile);
        if (on > 0.0) {
          // luz sempre do alto à esquerda da tela: é como o olho lê saliência, com a câmera em qualquer rumo
          vec2 right = normalize(vec2(viewMatrix[0][0], viewMatrix[2][0]));
          vec2 light = normalize(vec2(right.y, -right.x) * 0.8 - right);
          float shape = 1.0 - dot(g, light) * 0.3;
          // curva de nível no meio de cada subida: é o que se lê de longe, quando a grade já não cabe na tela
          float contour = (1.0 - smoothstep(0.6, 1.6, abs(fract(h) - 0.5) / max(bend, 1e-4))) * (1.0 - smoothstep(0.25, 0.6, bend));
          shape *= 1.0 - contour * 0.45;
          vec2 edge = 1.0 - smoothstep(vec2(0.008), vec2(0.008) + px * 1.4, abs(fract(vTile - 0.5) - 0.5));
          float grid = max(edge.x, edge.y) * (1.0 - smoothstep(0.05, 0.16, max(px.x, px.y)));
          float seen = min(1.0, on * 2.0);
          outgoingLight = mix(outgoingLight * mix(1.0, shape, seen), levelColor(h) * shape * uReliefLight, smoothstep(0.5, 0.85, on) * 0.88);
          outgoingLight *= 1.0 - grid * 0.42 * seen;
        }
      }
      #include <opaque_fragment>`,
    );
}

/** Aterro que passa por cima do chão (`tunnels.ts`): com uma ferramenta na mão ele se abaixa em volta do mouse, para não tampar a prévia. */
export function paintsMound(shader: THREE.WebGLProgramParametersWithUniforms) {
  paintsRelief(shader);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\nattribute float aRaise;\n${AT_GLSL}`)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.y -= aRaise * smoothstep(0.1, 0.5, reliefAt(position.xz));');
}

/** As duas texturas que o shader consulta: alturas da simulação e altura desenhada do chão. */
export class ReliefMaps {
  private tiles: THREE.DataTexture;
  private ground: THREE.DataTexture;

  constructor(private w: World, private smooth: Float32Array, private elev: number) {
    const N = w.size;
    this.tiles = new THREE.DataTexture(new Uint8Array(N * N * 4), N, N, THREE.RGBAFormat);
    this.ground = new THREE.DataTexture(new Uint16Array((N + 1) * (N + 1)), N + 1, N + 1, THREE.RedFormat, THREE.HalfFloatType);
    this.ground.minFilter = this.ground.magFilter = THREE.LinearFilter;
    this.update({ x0: 0, y0: 0, x1: N - 1, y1: N - 1 });
    this.tiles.needsUpdate = this.ground.needsUpdate = true;
    shared.uReliefMap.value = this.tiles;
    shared.uGroundMap.value = this.ground;
  }

  /** As alturas (ou as fundações) mudaram nesta área. */
  update(b: TileBounds) {
    const { w } = this;
    const N = w.size;
    const tiles = this.tiles.image.data as unknown as Uint8Array;
    const ground = this.ground.image.data as unknown as Uint16Array;
    const x0 = Math.max(0, b.x0);
    const y0 = Math.max(0, b.y0);
    // as texturas são do mapa inteiro: só vão de novo para a placa de vídeo se algo mudou mesmo (uma casa no plano não muda nada)
    let [tilesChanged, groundChanged] = [false, false];
    for (let y = y0; y <= Math.min(N, b.y1 + 1); y++) {
      for (let x = x0; x <= Math.min(N, b.x1 + 1); x++) {
        const g = y * (N + 1) + x;
        const high = THREE.DataUtils.toHalfFloat(this.smooth[g] * this.elev);
        if (ground[g] !== high) {
          ground[g] = high;
          groundChanged = true;
        }
        if (x === N || y === N) continue;
        const k = (y * N + x) * 4;
        const corners = w.isWater(x, y) ? null : w.tileCorners(x, y);
        for (let c = 0; c < 4; c++) {
          const v = corners ? corners[c] : WATER;
          if (tiles[k + c] === v) continue;
          tiles[k + c] = v;
          tilesChanged = true;
        }
      }
    }
    if (tilesChanged) this.tiles.needsUpdate = true;
    if (groundChanged) this.ground.needsUpdate = true;
  }

  dispose() {
    this.tiles.dispose();
    this.ground.dispose();
  }
}

export interface ReliefSpot {
  x: number;
  y: number;
  radius: number;
  /** 0,5 = só a grade e a sombra das encostas, na cor natural do chão; 1 = pinta cada altura e encolhe as árvores */
  force: number;
}

/** Liga e desliga a vista, sempre com passagem suave. `spot` = em volta do mouse; null = sem ferramenta na mão. */
export function updateRelief(dt: number, all: boolean, spot: ReliefSpot | null, light: number) {
  const step = (from: number, to: number) => (Math.abs(to - from) < 0.004 ? to : from + (to - from) * (1 - Math.exp(-dt * 11)));
  const s = shared.uReliefSpot.value;
  shared.uReliefAll.value = step(shared.uReliefAll.value, all ? 1 : 0);
  s.w = step(s.w, spot?.force ?? 0);
  if (spot) s.set(spot.x, spot.y, s.w < 0.02 ? spot.radius : step(s.z, spot.radius), s.w);
  shared.uReliefLight.value = light;
}
