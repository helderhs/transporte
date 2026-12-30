import * as THREE from 'three';

export type RoutePoint = { x: number; y: number; z: number } | null;

const WIDTH = 0.13;

/** Faixa animada sobre os trilhos mostrando o caminho do veículo selecionado (setas andando no sentido da viagem). */
export class RouteOverlay {
  readonly mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;

  constructor() {
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
      uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0xffc23d) }, uWide: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute vec2 aSide;
        uniform float uWide;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec3 p = position + vec3(aSide.x, 0.0, aSide.y) * uWide;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uColor;
        varying vec2 vUv;
        void main() {
          // a ponta da seta fica no meio da via, à frente das beiradas: aponta para onde o trem vai
          float d = fract(vUv.x * 0.9 + abs(vUv.y) * 0.32 - uTime * 0.9);
          float chevron = smoothstep(0.0, 0.06, d) * smoothstep(0.5, 0.44, d);
          float edge = smoothstep(1.0, 0.8, abs(vUv.y));
          gl_FragColor = vec4(uColor, edge * mix(0.3, 0.95, chevron));
        }
      `,
    });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.mat);
    this.mesh.renderOrder = 7;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** `null` na lista interrompe a faixa (trecho dentro de túnel/depósito). */
  set(points: RoutePoint[]) {
    const pos: number[] = [];
    const side: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    let dist = 0;
    for (let k = 0; k < points.length; k++) {
      const p = points[k];
      if (!p) continue;
      const a = points[k - 1] ?? p;
      const b = points[k + 1] ?? p;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz) || 1;
      const prev = points[k - 1];
      if (prev) dist += Math.hypot(p.x - prev.x, p.z - prev.z);
      const n = pos.length / 3;
      for (const s of [-1, 1]) {
        pos.push(p.x, p.y, p.z);
        side.push((-dz / len) * WIDTH * s, (dx / len) * WIDTH * s);
        uv.push(dist, s);
      }
      if (prev) idx.push(n - 2, n - 1, n, n - 1, n + 1, n);
    }
    this.mesh.geometry.dispose();
    this.mesh.visible = idx.length > 0;
    if (!idx.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 2));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    this.mesh.geometry = g;
  }

  clear() {
    this.mesh.visible = false;
  }

  /** A faixa engrossa com a distância da câmera para continuar legível de longe. */
  update(time: number, camDist: number) {
    this.mat.uniforms.uTime.value = time;
    this.mat.uniforms.uWide.value = Math.max(1, camDist / 34);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
