import * as THREE from 'three';
import type { Tunnel } from '@engine/world/types';
import { EDGE_DX, EDGE_DY } from '@engine/world/types';
import { ELEV } from './terrain';
import { MOUTH, MOUTH_HALF as HALF, MOUTH_SPRING as SPRING } from './tunnels';

export type RideView = 'cab' | 'chase';

/** Onde está o veículo em que se viaja, em medidas da cena. Rumos em radianos no mapa (0 = +x, crescendo para +z). */
export interface RidePose {
  /** a frente dele: centro da locomotiva (ou do ônibus), no nível da via */
  front: { x: number; y: number; z: number; yaw: number; pitch: number };
  /** o meio da parte que está fora do depósito */
  mid: { x: number; y: number; z: number; yaw: number };
  length: number;
  train: boolean;
  /** guardado: o portão por onde ele vai sair */
  shed: { x: number; y: number; z: number; yaw: number } | null;
  crashed: boolean;
  /** túnel onde a frente está (inclui a boca) */
  tunnel: Tunnel | null;
}

/** Uma câmera parada: posição e para onde olha. */
interface Shot {
  pos: THREE.Vector3;
  yaw: number;
  pitch: number;
  fov: number;
}

/** O olho fica logo à frente do nariz do veículo, na altura do para-brisa. */
const EYE = { train: { ahead: 0.33, up: 0.42 }, road: { ahead: 0.27, up: 0.27 } };
const CAB_FOV = 54;
const CHASE_FOV = 44;
/** O "perto" da câmera: dentro da cabine a plataforma e o túnel passam a centímetros. */
const NEAR = 0.06;
/** Entrar vindo de mais longe que isto começa já perto do veículo, sem atravessar o mapa voando. */
const FAR_ENTRY = 60;

/** Na tela em pé a vista de cima a baixo se abre, senão os lados ficariam estreitos como um canudo. */
const widen = (fov: number, aspect: number) => (Math.atan(Math.tan((fov * Math.PI) / 360) * THREE.MathUtils.clamp(0.8 / aspect, 1, 1.6)) * 360) / Math.PI;

const wrap = (a: number) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;
const ease = (t: number) => t * t * (3 - 2 * t);
const dirOf = (yaw: number, pitch: number, out = new THREE.Vector3()) => out.set(Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch));

/**
 * A câmera que viaja junto com um veículo: na cabine ou por trás dele. Tudo o que muda de lugar de uma vez (entrar, trocar de
 * vista, o trem que inverte, sair do depósito) vira uma passagem suave de onde a câmera está para o lugar novo.
 */
export class RideCamera {
  view: RideView = 'cab';
  private look = { yaw: 0, pitch: 0 };
  private orbit = { yaw: 0, tilt: 0, zoom: 1 };
  private now: Shot = { pos: new THREE.Vector3(), yaw: 0, pitch: 0, fov: CAB_FOV };
  private from: Shot | null = null;
  private mix = 1;
  private time = 1;
  private rise = 0;
  private spot = '';
  /** último lugar pedido, para notar quando ele pula */
  private last = { x: 0, z: 0, yaw: 0 };
  private yaw = 0;
  private focus = new THREE.Vector3();
  private floor = 0;
  private aspect = 1;

  constructor(private surfaceY: (x: number, z: number) => number) {}

  /** Começa a viagem a partir da vista em que a câmera está. */
  start(camera: THREE.PerspectiveCamera, view: RideView) {
    const d = camera.getWorldDirection(new THREE.Vector3());
    this.now = { pos: camera.position.clone(), yaw: Math.atan2(d.z, d.x), pitch: Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)), fov: camera.fov };
    this.view = view;
    this.spot = '';
    this.recenter();
    this.orbit.zoom = 1;
  }

  recenter() {
    this.look.yaw = this.look.pitch = this.orbit.yaw = this.orbit.tilt = 0;
  }

  /** Arrastar: na cabine a paisagem acompanha o mouse; por trás, a câmera gira em volta (igual à vista normal). */
  drag(dx: number, dy: number) {
    if (this.spot === 'cab') {
      this.look.yaw = wrap(this.look.yaw - dx * 0.0042);
      this.look.pitch = THREE.MathUtils.clamp(this.look.pitch + dy * 0.0036, -0.9, 1.1);
    } else {
      this.orbit.yaw = wrap(this.orbit.yaw + dx * 0.0052);
      this.orbit.tilt = THREE.MathUtils.clamp(this.orbit.tilt + dy * 0.0042, -0.36, 1);
    }
  }

  zoom(delta: number) {
    if (this.spot !== 'cab') this.orbit.zoom = THREE.MathUtils.clamp(this.orbit.zoom * 1.0012 ** delta, 0.45, 3.2);
  }

  /** Passagem de onde a câmera está agora para o próximo lugar; `rise` = quanto sobe no caminho. */
  private glide(time: number, rise = 0) {
    this.from = { ...this.now, pos: this.now.pos.clone() };
    this.mix = 0;
    this.time = time;
    this.rise = rise;
  }

  private cab(p: RidePose): Shot {
    const { front: f } = p;
    const eye = p.train ? EYE.train : EYE.road;
    // olhando para trás, sobe e recua para ver os vagões por cima do teto, e não a frente da locomotiva colada na tela
    const back = p.tunnel ? 0 : THREE.MathUtils.smoothstep(Math.abs(this.look.yaw), 1.7, 2.6);
    const ahead = eye.ahead - back * 0.12;
    const up = eye.up + back * 0.26;
    return {
      pos: new THREE.Vector3(f.x + Math.cos(f.yaw) * ahead, f.y + up + Math.sin(f.pitch) * ahead, f.z + Math.sin(f.yaw) * ahead),
      yaw: this.yaw + this.look.yaw,
      pitch: f.pitch * 0.7 * Math.cos(this.look.yaw) - 0.06 - back * 0.16 + this.look.pitch,
      fov: widen(CAB_FOV, this.aspect),
    };
  }

  /** Câmera em volta de um ponto, sem entrar no morro. */
  private around(yaw: number, tilt: number, dist: number, dt: number): Shot {
    const psi = yaw + this.orbit.yaw;
    const t = THREE.MathUtils.clamp(tilt + this.orbit.tilt, 0.05, 1.45);
    const pos = this.focus.clone().addScaledVector(dirOf(psi, -t), -dist * this.orbit.zoom);
    const ground = this.surfaceY(pos.x, pos.z) + 0.32;
    this.floor = dt ? THREE.MathUtils.damp(this.floor, ground, 6, dt) : ground;
    pos.y = Math.max(pos.y, this.floor);
    const to = this.focus.clone().sub(pos);
    return { pos, yaw: psi, pitch: Math.atan2(to.y, Math.hypot(to.x, to.z)), fov: widen(CHASE_FOV, this.aspect) };
  }

  /** Coloca a câmera no lugar deste quadro. Chame depois de os veículos andarem. */
  update(dt: number, p: RidePose, camera: THREE.PerspectiveCamera) {
    this.aspect = camera.aspect;
    const spot = p.shed ? 'shed' : p.crashed ? 'chase' : this.view;
    const at = spot === 'shed' ? p.shed! : spot === 'cab' ? p.front : p.mid;
    const moved = Math.hypot(at.x - this.last.x, at.z - this.last.z);
    // só o trem vira de uma vez (ao inverter); por trás, a volta já sai devagar
    const cut = spot !== this.spot || moved > 0.8 || (spot === 'cab' && p.train && Math.abs(wrap(at.yaw - this.last.yaw)) > 1.2);
    this.last = { x: at.x, z: at.z, yaw: at.yaw };
    const height = spot === 'cab' ? 0 : 0.32;
    if (cut) {
      const entering = !this.spot;
      const hop = spot === this.spot;
      this.spot = spot;
      this.yaw = at.yaw;
      this.focus.set(at.x, at.y + height, at.z);
      const gap = this.now.pos.distanceTo(this.focus);
      if (entering && gap > FAR_ENTRY) this.now = { ...this.around(at.yaw, 0.6, 16, 0), fov: this.now.fov };
      // no túnel não há por onde passar: troca de uma vez
      if (p.tunnel && !entering) this.mix = 1;
      else this.glide(entering ? 1.5 : hop ? 1.3 : 0.9, hop ? 0.35 + gap * 0.12 : 0);
      this.floor = this.surfaceY(this.now.pos.x, this.now.pos.z) + 0.32;
    }
    const turn = wrap(at.yaw - this.yaw);
    // o retorno do ônibus num beco é um giro bem fechado: limita para não dar tontura
    if (spot === 'cab') this.yaw += THREE.MathUtils.clamp(turn * (1 - Math.exp(-dt * 16)), -5 * dt, 5 * dt);
    else this.yaw += THREE.MathUtils.clamp(turn * (1 - Math.exp(-dt * 2.6)), -2.4 * dt, 2.4 * dt);
    this.focus.lerp(new THREE.Vector3(at.x, at.y + height, at.z), 1 - Math.exp(-dt * 14));

    let goal: Shot;
    if (spot === 'cab') goal = this.cab(p);
    else if (spot === 'shed') goal = this.around(this.yaw, 0.34, 4.2, dt);
    else goal = this.around(this.yaw, 0.52, 2.2 + Math.min(p.length, 8) * 0.8, dt);
    this.place(dt, goal, camera);
    camera.near = spot === 'cab' ? NEAR : 0.2;
    camera.updateProjectionMatrix();
  }

  /** Já está na cabine, sem passagem em andamento (é quando o interior do túnel aparece). */
  get inCab() {
    return this.spot === 'cab' && this.mix >= 1;
  }

  /** Volta para a vista normal: `true` quando chegou. */
  leave(dt: number, to: { pos: THREE.Vector3; target: THREE.Vector3; fov: number }, camera: THREE.PerspectiveCamera): boolean {
    if (this.spot) {
      this.spot = '';
      this.glide(1);
    }
    const d = to.target.clone().sub(to.pos).normalize();
    this.place(dt, { pos: to.pos, yaw: Math.atan2(d.z, d.x), pitch: Math.asin(d.y), fov: to.fov }, camera);
    camera.updateProjectionMatrix();
    return this.mix >= 1;
  }

  private place(dt: number, goal: Shot, camera: THREE.PerspectiveCamera) {
    const n = this.now;
    this.mix = Math.min(1, this.mix + dt / this.time);
    if (this.mix < 1 && this.from) {
      const k = ease(this.mix);
      const f = this.from;
      const arc = Math.sin(Math.PI * k);
      n.pos.lerpVectors(f.pos, goal.pos, k);
      n.pos.y += arc * this.rise;
      n.yaw = f.yaw + wrap(goal.yaw - f.yaw) * k;
      n.pitch = f.pitch + (goal.pitch - f.pitch) * k - arc * Math.min(0.5, this.rise * 0.6);
      n.fov = f.fov + (goal.fov - f.fov) * k;
    } else {
      n.pos.copy(goal.pos);
      n.yaw = goal.yaw;
      n.pitch = goal.pitch;
      n.fov = goal.fov;
    }
    camera.position.copy(n.pos);
    camera.up.set(0, 1, 0);
    camera.lookAt(dirOf(n.yaw, n.pitch).add(n.pos));
    camera.fov = n.fov;
    camera.updateMatrixWorld();
  }
}

// ------------------------------------------------------------ dentro do túnel

/** O piso pintado fica na altura do topo do trilho, para emendar com o de fora. */
const FLOOR = 0.066;

/**
 * O interior do túnel, que só existe para quem viaja na cabine: paredes de pedra, luminárias e trilhos numa casca que cobre a tela
 * toda, menos as saídas. O morro por cima (que às vezes tem só um nível e passaria na frente) é cortado pelo "perto" da câmera,
 * levado até a saída.
 */
export class TunnelInside {
  readonly mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  private lens = new THREE.PerspectiveCamera();
  /** entrou pela boca do fim (e não pela do começo) */
  private fromEnd = false;

  constructor(gauge: number) {
    const ring: [number, number][] = [[-HALF, FLOOR], [-HALF, SPRING]];
    for (let k = 1; k < 14; k++) {
      const a = Math.PI * (1 - k / 14);
      ring.push([Math.cos(a) * HALF, SPRING + Math.sin(a) * HALF]);
    }
    ring.push([HALF, SPRING], [HALF, FLOOR]);
    const pos: number[] = [];
    const index: number[] = [];
    for (const [z, y] of ring) pos.push(0, y, z, 1, y, z);
    for (let k = 0; k < ring.length; k++) {
      const a = k * 2;
      const b = ((k + 1) % ring.length) * 2;
      index.push(a, a + 1, b, a + 1, b + 1, b);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(index);
    this.mat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.NoBlending,
      uniforms: { uLens: { value: new THREE.Matrix4() }, uLen: { value: 1 }, uOpen: { value: 0 }, uDay: { value: new THREE.Color() }, uGauge: { value: gauge } },
      vertexShader: /* glsl */ `
        uniform mat4 uLens;
        uniform float uLen;
        varying vec3 vP;
        void main() {
          vP = vec3(position.x * uLen, position.yz);
          gl_Position = uLens * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uLen, uOpen, uGauge;
        uniform vec3 uDay;
        varying vec3 vP;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
        void main() {
          float s = vP.x;
          // meio pixel de borda macia para o desenho não cintilar ao longe
          float w = fwidth(s) + 1e-4;
          vec3 col;
          float shine = 0.0;
          if (vP.y < ${(FLOOR + 0.0008).toFixed(4)}) {
            float g = hash(floor(vec2(s, vP.z) * 90.0));
            col = vec3(0.17, 0.155, 0.14) * mix(0.75 + 0.5 * g, 1.0, smoothstep(0.004, 0.03, w));
            float tie = abs(fract(s / 0.095) - 0.5) * 0.095;
            float wood = smoothstep(0.02 + w, 0.02 - w, tie) * step(abs(vP.z), 0.145);
            col = mix(col, vec3(0.11, 0.07, 0.045), wood * smoothstep(0.1, 0.03, w));
            float wz = fwidth(vP.z);
            float rail = smoothstep(0.011 + wz, 0.011 - wz, abs(abs(vP.z) - uGauge));
            col = mix(col, vec3(0.42, 0.44, 0.47), rail);
            shine = rail;
          } else {
            // fiadas de pedra ao longo do arco, com as juntas desencontradas
            float up = vP.y < ${SPRING.toFixed(3)} ? vP.y : ${SPRING.toFixed(3)} + ${HALF.toFixed(3)} * asin(clamp((vP.y - ${SPRING.toFixed(3)}) / ${HALF.toFixed(3)}, 0.0, 1.0));
            float row = floor(up / 0.055);
            float cell = s / 0.13 + 0.5 * mod(row, 2.0);
            vec2 j = min(vec2(fract(cell), fract(up / 0.055)), 1.0 - vec2(fract(cell), fract(up / 0.055))) * vec2(0.13, 0.055);
            float seam = smoothstep(0.0015, 0.005, min(j.x, j.y));
            float detail = smoothstep(0.05, 0.01, w);
            col = vec3(0.30, 0.275, 0.245) * mix(1.0, (0.78 + 0.4 * hash(vec2(floor(cell), row))) * mix(0.45, 1.0, seam), detail);
          }
          // luminárias num dos lados, uma por tile
          float k = floor(s) + 0.5;
          float glow = 0.0;
          for (int i = -1; i <= 1; i++) {
            float at = k + float(i);
            if (at < 0.4 || at > uLen - 0.4) continue;
            vec3 d = vP - vec3(at, 0.40, -0.19);
            glow += 1.0 / (1.0 + dot(d, d) * 34.0);
          }
          vec3 light = vec3(0.035, 0.04, 0.05) + vec3(1.0, 0.66, 0.34) * glow * 0.85;
          // a claridade que entra pelas bocas
          float mouth = exp(-s * 2.4) + exp(-(uLen - s) * 2.4);
          light += uDay * mouth;
          col = col * light + shine * (uDay * exp(-min(s, uLen - s) * 0.7) * 0.35 + vec3(0.5, 0.34, 0.18) * glow * 0.4);
          float lamp = step(vP.z, -0.17) * step(abs(vP.y - 0.415), 0.022) * step(abs(s - k), 0.055) * step(0.4, k) * step(k, uLen - 0.4);
          col = mix(col, vec3(2.6, 1.75, 0.95), lamp);
          gl_FragColor = vec4(col * uOpen, 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 999;
    this.mesh.visible = false;
  }

  /** Mostra o interior se a câmera estiver dentro dele e corta o que ficaria entre ela e a saída. */
  update(t: Tunnel | null, camera: THREE.PerspectiveCamera, daylight: THREE.Color) {
    const was = this.mesh.visible;
    this.mesh.visible = false;
    if (!t) return;
    const dx = EDGE_DX[t.dir];
    const dz = EDGE_DY[t.dir];
    const len = Math.abs(t.x1 - t.x0) + Math.abs(t.y1 - t.y0) - MOUTH * 2;
    const ox = t.x0 + 0.5 + dx * MOUTH;
    const oz = t.y0 + 0.5 + dz * MOUTH;
    const eye = camera.position;
    const s = (eye.x - ox) * dx + (eye.z - oz) * dz;
    if (s <= 0 || s >= len) return;
    if (!was) this.fromEnd = s > len / 2;
    const { mesh, mat, lens } = this;
    mesh.visible = true;
    mesh.position.set(ox, t.h * ELEV, oz);
    mesh.rotation.y = Math.atan2(-dz, dx);
    mesh.scale.set(len, 1, 1);
    mesh.updateMatrixWorld();
    lens.copy(camera, false);
    lens.near = 0.01;
    lens.updateProjectionMatrix();
    mat.uniforms.uLens.value.copy(lens.projectionMatrix);
    mat.uniforms.uLen.value = len;
    // logo depois da boca ainda está escuro, como a parede preta vista de fora: a vista acostuma aos poucos
    mat.uniforms.uOpen.value = THREE.MathUtils.smoothstep(this.fromEnd ? len - s : s, 0, 0.5);
    mat.uniforms.uDay.value.copy(daylight);

    const d = camera.getWorldDirection(new THREE.Vector3());
    const end = d.x * dx + d.z * dz > 0 ? len : 0;
    let cut = Infinity;
    for (const side of [-HALF, HALF])
      for (const y of [0, SPRING + HALF]) {
        const px = ox + dx * end - dz * side - eye.x;
        const pz = oz + dz * end + dx * side - eye.z;
        cut = Math.min(cut, px * d.x + (t.h * ELEV + y - eye.y) * d.y + pz * d.z);
      }
    camera.near = Math.max(NEAR, cut - 0.03);
    camera.updateProjectionMatrix();
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mat.dispose();
    this.mesh.removeFromParent();
  }
}
