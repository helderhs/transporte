import * as THREE from 'three';
import { HUG_GLSL, HUG_UNIFORMS } from './relief';

/** Relógio do vento (s): quem avança é o laço da cena. */
export const WIND_TIME = { value: 0 };

/** `windAt(xz)`: x = força da rajada que atravessa o mapa (0..1), y = tremor das folhas (−1..1). */
export const WIND_GLSL = /* glsl */ `
  uniform float uWindTime;
  vec2 windAt(vec2 p) {
    float gust = sin(dot(p, vec2(0.42, 0.17)) - uWindTime * 1.5 + sin(dot(p, vec2(-0.11, 0.23)) + uWindTime * 0.31) * 1.6);
    return vec2(gust * 0.5 + 0.5, sin(uWindTime * 3.1 + p.x * 2.3 + p.y * 3.1));
  }
`;

/** Muda o shader de um material iluminado sem perder a sombra das nuvens, que entra pelo protótipo. */
export function patchShader(mat: THREE.MeshStandardMaterial, key: string, patch: (shader: THREE.WebGLProgramParametersWithUniforms) => void) {
  mat.onBeforeCompile = (shader, renderer) => {
    THREE.MeshStandardMaterial.prototype.onBeforeCompile.call(mat, shader, renderer);
    patch(shader);
  };
  mat.customProgramCacheKey = () => key;
}

export interface Sway {
  /** quanto a cópia inteira anda, em tiles (copa de árvore) */
  shift: number;
  /** quanto ela se inclina, em relação à própria altura (plantação) */
  lean: number;
  /** brilho que passa com a rajada (onda no trigal) */
  sheen: number;
  /** na vista das alturas a planta some dentro do chão (plantação); sem isto, só encolhe (copa) */
  sinks?: boolean;
}

/** Faz as cópias (InstancedMesh) de um material balançarem ao vento. O mapa de sombras fica parado: ninguém nota. */
export function swayInWind(mat: THREE.MeshStandardMaterial, { shift, lean, sheen, sinks }: Sway) {
  const uSway = { value: new THREE.Vector4(shift, lean, sheen, sinks ? 1 : 0) };
  patchShader(mat, 'sway', (shader) => {
    Object.assign(shader.uniforms, { uWindTime: WIND_TIME, uSway }, HUG_UNIFORMS);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\nuniform vec4 uSway;\n${WIND_GLSL}\n${HUG_GLSL}`).replace(
      '#include <project_vertex>',
      /* glsl */ `
      vec4 mvPosition = instanceMatrix * vec4(transformed, 1.0);
      vec2 wind = windAt(mvPosition.xz);
      // leira de terra arada (baixinha) não balança
      float stalk = instanceMatrix[1].y;
      float reach = uSway.x * length(instanceMatrix[1].xyz) + uSway.y * transformed.y * stalk * smoothstep(0.05, 0.08, stalk);
      mvPosition.xz += vec2(0.93, 0.37) * (wind.x * 0.85 + wind.y * 0.3) * reach + vec2(-0.37, 0.93) * wind.y * 0.25 * reach;
      vColor.rgb *= 1.0 + (wind.x - 0.5) * uSway.z * smoothstep(0.05, 0.08, stalk);
      if (uSway.w > 0.0) mvPosition.y -= hugAt(mvPosition.xz) * 0.5;
      else mvPosition.xyz = hugGround(mvPosition.xyz, instanceMatrix[3].xyz);
      mvPosition = modelViewMatrix * mvPosition;
      gl_Position = projectionMatrix * mvPosition;`,
    );
  });
  return mat;
}
