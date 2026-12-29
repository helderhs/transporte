import * as THREE from 'three';

/** Cores do céu, do horizonte para cima, e o clarão em volta do sol (ou da lua). */
export interface SkyLook {
  horizon: number;
  mid: number;
  top: number;
  glow: number;
  /** força do clarão */
  glowInt: number;
}

export const SKY_UNIFORMS = {
  uSkyHorizon: { value: new THREE.Color() },
  uSkyMid: { value: new THREE.Color() },
  uSkyTop: { value: new THREE.Color() },
  uSkyGlow: { value: new THREE.Color() },
  uSkySun: { value: new THREE.Vector3(0, 1, 0) },
};

/** `skyColor(direção)`: o mesmo céu pintado no fundo e refletido na água. */
export const SKY_GLSL = /* glsl */ `
  uniform vec3 uSkyHorizon;
  uniform vec3 uSkyMid;
  uniform vec3 uSkyTop;
  uniform vec3 uSkyGlow;
  uniform vec3 uSkySun;
  vec3 skyColor(vec3 d) {
    float h = max(d.y, 0.0);
    vec3 c = mix(uSkyHorizon, uSkyMid, smoothstep(0.0, 0.17, h));
    c = mix(c, uSkyTop, smoothstep(0.1, 0.75, h));
    // a câmera quase nunca enxerga o sol: o que aparece é o clarão dele no horizonte
    float side = max(dot(normalize(d.xz + 1e-5), normalize(uSkySun.xz)), 0.0);
    c += uSkyGlow * (side * side * side * 0.5 * smoothstep(0.42, 0.0, h) + pow(max(dot(d, uSkySun), 0.0), 40.0) * 0.6);
    return c;
  }
`;

/** Cúpula do céu com sol, lua e estrelas. Acompanha a câmera, então o horizonte é sempre reto e infinito. */
export class Sky {
  readonly group = new THREE.Group();
  private sun: THREE.Mesh;
  private moon: THREE.Mesh;
  private stars: THREE.Points;

  constructor() {
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(1100, 24, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: SKY_UNIFORMS,
        vertexShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            vDir = position;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec3 vDir;
          ${SKY_GLSL}
          void main() {
            gl_FragColor = vec4(skyColor(normalize(vDir)), 1.0);
          }
        `,
      }),
    );
    dome.renderOrder = -10;
    const disc = (r: number, color: number) => new THREE.Mesh(new THREE.SphereGeometry(r, 16, 16), new THREE.MeshBasicMaterial({ color, fog: false }));
    this.sun = disc(24, 0xffe6b8);
    this.moon = disc(17, 0xe6effc);

    const pos: number[] = [];
    for (let i = 0; i < 900; i++) {
      const th = Math.random() * Math.PI * 2;
      const y = 0.02 + Math.random() * 0.98;
      const r = Math.sqrt(1 - y * y);
      pos.push(Math.cos(th) * r * 1000, y * 1000, Math.sin(th) * r * 1000);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.stars = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xeef5ff, size: 2.4, sizeAttenuation: true, fog: false, transparent: true, opacity: 0.92 }));

    for (const m of [dome, this.sun, this.moon, this.stars]) m.frustumCulled = false;
    this.group.add(dome, this.sun, this.moon, this.stars);
  }

  /** `disc` = onde está o sol ou a lua; `night` = 0 (dia) a 1 (noite fechada). */
  setLook(look: SkyLook, disc: readonly [number, number, number], night: number) {
    const u = SKY_UNIFORMS;
    u.uSkyHorizon.value.setHex(look.horizon);
    u.uSkyMid.value.setHex(look.mid);
    u.uSkyTop.value.setHex(look.top);
    u.uSkyGlow.value.setHex(look.glow).multiplyScalar(look.glowInt);
    u.uSkySun.value.set(...disc).normalize();
    this.sun.visible = night < 0.5;
    this.moon.visible = !this.sun.visible;
    this.stars.visible = night > 0.35;
    (this.stars.material as THREE.PointsMaterial).opacity = 0.92 * THREE.MathUtils.smoothstep(night, 0.35, 1);
    for (const d of [this.sun, this.moon]) d.position.copy(u.uSkySun.value).multiplyScalar(1000);
  }

  update(camera: THREE.Camera) {
    this.group.position.copy(camera.position);
  }

  dispose() {
    for (const m of this.group.children as THREE.Mesh[]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  }
}
