import * as THREE from 'three';

/** O que a cena faz com os dedos. Aqui só se decide que gesto é, e a câmera anda. */
export interface TouchActions {
  /** viajando com um veículo: o dedo olha em volta */
  riding(): boolean;
  /** há uma ferramenta na mão: um dedo desenha a obra e dois levam o mapa */
  tooled(): boolean;
  begin(x: number, y: number): void;
  draw(x: number, y: number): void;
  end(): void;
  /** encostou o segundo dedo: era para mexer no mapa, e não para desenhar */
  cancel(): void;
  tap(x: number, y: number): void;
  look(dx: number, dy: number): void;
  /** aproximar durante a viagem (> 1 = dedos se abrindo) */
  pinch(k: number): void;
  recenter(): void;
  /** o jogador pegou a câmera: ela larga o que estivesse seguindo */
  taken(): void;
  /** altura do chão (medida da cena) naquele ponto da tela */
  floor(x: number, y: number): number;
}

/** os limites da câmera, os mesmos do mouse */
interface Limits {
  target: THREE.Vector3;
  minDistance: number;
  maxDistance: number;
  minPolarAngle: number;
  maxPolarAngle: number;
}

interface Finger {
  x: number;
  y: number;
}

/** quanto o dedo pode tremer e ainda ser um toque (px) */
const SLOP = 9;
/** o segundo dedo costuma encostar antes disto: até lá a obra não começa (ms) */
const HOLD = 90;
/** dois toques dentro disto são um toque duplo (ms) */
const DOUBLE = 320;
/** girar sem querer ao aproximar: o mapa só gira depois de tanto (radianos) */
const TWIST = 0.13;
/** dois dedos precisam andar isto para se saber o que querem (px) */
const DECIDE = 10;

const wrap = (a: number) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;
const mid = (a: Finger, b: Finger): Finger => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const gap = (a: Finger, b: Finger) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
const slant = (a: Finger, b: Finger) => Math.atan2(b.y - a.y, b.x - a.x);

/**
 * O toque no mapa, como nos mapas de celular: um dedo leva o chão que está embaixo dele; dois aproximam, giram e, subindo ou
 * descendo juntos, inclinam. Com uma ferramenta na mão, um dedo desenha a obra e os dois continuam levando o mapa.
 */
export class TouchControl {
  private fingers = new Map<number, Finger>();
  private mode: 'idle' | 'wait' | 'draw' | 'pan' | 'both' | 'look' = 'idle';
  private start = { x: 0, y: 0, at: 0 };
  private hold = 0;
  private lastTap = 0;
  /** altura do chão que o dedo segura */
  private floor = 0;
  private speed = new THREE.Vector2();
  private movedAt = 0;
  private pair: { from: Finger; gap: number; slant: number; kind: 'free' | 'tilt' | null; turned: number; turning: boolean } | null = null;
  private ray = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  constructor(
    private camera: THREE.PerspectiveCamera,
    private limits: Limits,
    private dom: HTMLElement,
    private act: TouchActions,
  ) {}

  /** o dedo está desenhando uma obra */
  get drawing() {
    return this.mode === 'draw';
  }

  down(e: PointerEvent) {
    this.speed.set(0, 0);
    this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.fingers.size === 1) {
      this.start = { x: e.clientX, y: e.clientY, at: performance.now() };
      this.mode = this.act.riding() ? 'look' : 'wait';
      window.clearTimeout(this.hold);
      if (this.mode === 'wait' && this.act.tooled()) this.hold = window.setTimeout(() => this.beginDraw(), HOLD);
    } else if (this.fingers.size === 2) {
      window.clearTimeout(this.hold);
      if (this.mode === 'draw') this.act.cancel();
      this.mode = 'both';
      const [a, b] = this.fingers.values();
      this.pair = { from: mid(a, b), gap: gap(a, b), slant: slant(a, b), kind: null, turned: 0, turning: false };
      if (!this.act.riding()) this.grab(this.pair.from);
    }
  }

  move(e: PointerEvent) {
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    const was = { ...f };
    const both = this.mode === 'both' ? [...this.fingers.values()].slice(0, 2).map((q) => ({ ...q })) : [];
    f.x = e.clientX;
    f.y = e.clientY;
    switch (this.mode) {
      case 'wait':
        if (Math.hypot(f.x - this.start.x, f.y - this.start.y) < SLOP) return;
        if (this.act.tooled()) {
          this.beginDraw();
          this.act.draw(f.x, f.y);
        } else {
          // conta desde o primeiro toque: o chão fica embaixo do dedo
          this.mode = 'pan';
          this.grab(this.start);
          this.slide(this.start, f);
        }
        return;
      case 'draw':
        return this.act.draw(f.x, f.y);
      case 'pan':
        return this.slide(was, f);
      case 'look':
        return this.act.look(f.x - was.x, f.y - was.y);
      case 'both': {
        const [a, b] = this.fingers.values();
        // um terceiro dedo não conta
        if (f === a || f === b) this.together(both[0], both[1], a, b);
      }
    }
  }

  up(e: PointerEvent) {
    if (!this.fingers.delete(e.pointerId)) return;
    window.clearTimeout(this.hold);
    const { mode } = this;
    const now = performance.now();
    if (mode === 'both' && this.fingers.size === 1) {
      // o dedo que ficou continua levando o mapa; com ferramenta na mão, ou na viagem, espera sair também
      const [rest] = this.fingers.values();
      this.mode = this.act.riding() || this.act.tooled() ? 'idle' : 'pan';
      this.floor = this.act.floor(rest.x, rest.y);
      return;
    }
    if (this.fingers.size) return;
    this.mode = 'idle';
    this.pair = null;
    if (mode === 'wait') {
      if (this.act.tooled()) {
        this.act.begin(this.start.x, this.start.y);
        this.act.end();
      } else this.act.tap(e.clientX, e.clientY);
    } else if (mode === 'draw') this.act.end();
    else if (mode === 'look' && Math.hypot(e.clientX - this.start.x, e.clientY - this.start.y) < SLOP) {
      if (now - this.lastTap < DOUBLE) this.act.recenter();
      this.lastTap = now;
    }
    // parou antes de soltar: o mapa fica onde está
    if (mode !== 'pan' || now - this.movedAt > 60) this.speed.set(0, 0);
  }

  /** O sistema tomou o gesto (notificação, troca de aplicativo). */
  lost(e: PointerEvent) {
    if (!this.fingers.delete(e.pointerId)) return;
    window.clearTimeout(this.hold);
    if (this.mode === 'draw') this.act.cancel();
    if (!this.fingers.size) this.mode = 'idle';
    this.speed.set(0, 0);
  }

  /** Solto no meio do movimento, o mapa desliza mais um pouco. */
  update(dt: number) {
    if (this.fingers.size || this.speed.lengthSq() < 1e-4) return;
    this.shift(this.speed.x * dt, this.speed.y * dt);
    this.speed.multiplyScalar(Math.exp(-dt * 5));
  }

  stop() {
    this.speed.set(0, 0);
  }

  dispose() {
    window.clearTimeout(this.hold);
  }

  private beginDraw() {
    window.clearTimeout(this.hold);
    this.mode = 'draw';
    this.act.begin(this.start.x, this.start.y);
  }

  private grab(at: Finger) {
    this.act.taken();
    this.floor = this.act.floor(at.x, at.y);
  }

  private shift(x: number, z: number) {
    this.camera.position.x += x;
    this.camera.position.z += z;
    this.limits.target.x += x;
    this.limits.target.z += z;
  }

  /** Ponto do chão embaixo do dedo, na altura em que o gesto começou (null = no céu, ou longe demais para valer). */
  private ground(p: Finger): THREE.Vector3 | null {
    const r = this.dom.getBoundingClientRect();
    this.camera.updateMatrixWorld();
    this.ray.setFromCamera(this.ndc.set(((p.x - r.left) / r.width) * 2 - 1, 1 - ((p.y - r.top) / r.height) * 2), this.camera);
    this.plane.constant = -this.floor;
    const at = this.ray.ray.intersectPlane(this.plane, new THREE.Vector3());
    return at && at.distanceTo(this.limits.target) < this.reach * 4 ? at : null;
  }

  private get reach() {
    return this.camera.position.distanceTo(this.limits.target);
  }

  /** O chão acompanha o dedo; mirando no céu, anda na proporção da tela. */
  private slide(from: Finger, to: Finger) {
    const a = this.ground(from);
    const b = this.ground(to);
    let x: number;
    let z: number;
    if (a && b) {
      x = a.x - b.x;
      z = a.z - b.z;
    } else {
      const k = (2 * this.reach * Math.tan((this.camera.fov * Math.PI) / 360)) / this.dom.clientHeight;
      const yaw = Math.atan2(this.camera.position.x - this.limits.target.x, this.camera.position.z - this.limits.target.z);
      const dx = (from.x - to.x) * k;
      const dy = (from.y - to.y) * k * 1.6;
      x = dx * Math.cos(yaw) + dy * Math.sin(yaw);
      z = -dx * Math.sin(yaw) + dy * Math.cos(yaw);
    }
    this.shift(x, z);
    const now = performance.now();
    const dt = Math.max(4, now - this.movedAt) / 1000;
    this.movedAt = now;
    if (dt < 0.1) this.speed.lerp(this.ndc.set(x / dt, z / dt), 0.35);
    // um arranco não pode jogar o mapa para longe
    this.speed.clampLength(0, this.reach * 4);
  }

  private together(a0: Finger, b0: Finger, a1: Finger, b1: Finger) {
    const p = this.pair!;
    const m0 = mid(a0, b0);
    const m1 = mid(a1, b1);
    const d1 = gap(a1, b1);
    if (this.act.riding()) return this.act.pinch(d1 / gap(a0, b0));
    if (!p.kind) {
      const dx = m1.x - p.from.x;
      const dy = m1.y - p.from.y;
      const spread = Math.abs(d1 - p.gap);
      if (Math.hypot(dx, dy) < DECIDE && spread < DECIDE && Math.abs(wrap(slant(a1, b1) - p.slant)) < TWIST) return;
      // lado a lado e subindo ou descendo juntos: inclina. Com ferramenta na mão não, porque aí os dois dedos levam o mapa
      const beside = Math.abs(a1.x - b1.x) > Math.abs(a1.y - b1.y);
      p.kind = !this.act.tooled() && beside && Math.abs(dy) > 1.6 * Math.abs(dx) && spread < 0.45 * Math.abs(dy) ? 'tilt' : 'free';
      return;
    }
    if (p.kind === 'tilt') return this.tilt((m0.y - m1.y) * (Math.PI / this.dom.clientHeight));

    const { camera, limits } = this;
    const pin = this.ground(m0) ?? limits.target.clone();
    const k = THREE.MathUtils.clamp(gap(a0, b0) / d1, limits.minDistance / this.reach, limits.maxDistance / this.reach);
    let turn = wrap(slant(a1, b1) - slant(a0, b0));
    p.turned += turn;
    if (!p.turning) {
      p.turning = Math.abs(p.turned) > TWIST;
      turn = 0;
    }
    for (const v of [camera.position, limits.target]) {
      v.sub(pin).multiplyScalar(k);
      // o mapa gira junto com os dedos: a câmera, ao contrário
      const { x, z } = v;
      v.x = x * Math.cos(-turn) - z * Math.sin(-turn);
      v.z = x * Math.sin(-turn) + z * Math.cos(-turn);
      v.add(pin);
    }
    camera.lookAt(limits.target);
    const now = this.ground(m1);
    if (now) this.shift(pin.x - now.x, pin.z - now.z);
  }

  /** Inclina a vista (> 0 = mais deitada). */
  tilt(by: number) {
    const { camera, limits } = this;
    const s = new THREE.Spherical().setFromVector3(camera.position.clone().sub(limits.target));
    s.phi = THREE.MathUtils.clamp(s.phi + by, limits.minPolarAngle, limits.maxPolarAngle);
    camera.position.setFromSpherical(s).add(limits.target);
    camera.lookAt(limits.target);
  }

  /** Aproxima ou afasta em volta do meio da vista. */
  zoom(k: number) {
    const { camera, limits } = this;
    const off = camera.position.clone().sub(limits.target);
    off.setLength(THREE.MathUtils.clamp(off.length() * k, limits.minDistance, limits.maxDistance));
    camera.position.copy(limits.target).add(off);
  }
}
