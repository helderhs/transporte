import * as THREE from 'three';
import type { LightingMode } from '../types';
import type { CloudLook } from './clouds';
import type { SkyLook } from './sky';
import type { WaterLook } from './water';

type Vec = [number, number, number];

/** Tudo o que a luz do momento muda na cena. */
export interface Look {
  sky: SkyLook;
  /** igual ao horizonte do céu, senão o fim do mapa aparece recortado */
  fog: number;
  fogDensity: number;
  sunColor: number;
  sunInt: number;
  /** de onde vem a luz (e para onde vão as sombras) */
  sunDir: Vec;
  /** onde o sol ou a lua aparece no céu */
  disc: Vec;
  /** 0 = dia, 1 = noite: estrelas, lua, pássaros */
  night: number;
  hemiSky: number;
  hemiGround: number;
  hemiInt: number;
  water: Pick<WaterLook, 'shallow' | 'deep' | 'foam' | 'glint'>;
  winEmissive: number;
  lampEmissive: number;
  /** facho dos faróis e halo dos postes */
  beam: number;
  halo: number;
  cloud: CloudLook;
  bloomStrength: number;
  bloomThreshold: number;
  envInt: number;
  exposure: number;
}

const DAY: Look = {
  sky: { horizon: 0xc4e2f8, mid: 0x7fbbf0, top: 0x2577d2, glow: 0xfff0cf, glowInt: 0.25 },
  fog: 0xbfdef4,
  fogDensity: 0.0021,
  sunColor: 0xfff1d0,
  sunInt: 3.05,
  sunDir: [-54, 72, -36],
  disc: [-54, 72, -36],
  night: 0,
  hemiSky: 0xcbe3f6,
  hemiGround: 0x5c6a48,
  hemiInt: 0.74,
  water: { shallow: 0x45bec9, deep: 0x135982, foam: 0xf4fbff, glint: 1.1 },
  winEmissive: 0.02,
  lampEmissive: 0.18,
  beam: 0,
  halo: 0,
  cloud: { light: 0xffffff, shade: 0xb9cbdc, opacity: 0.56, shadow: 0.8 },
  bloomStrength: 0.08,
  bloomThreshold: 1.08,
  envInt: 0.36,
  exposure: 1.02,
};

const GOLDEN: Look = {
  sky: { horizon: 0xf6c795, mid: 0xdf9a86, top: 0x3a4f8c, glow: 0xffa552, glowInt: 0.55 },
  fog: 0xe9bd92,
  fogDensity: 0.0026,
  sunColor: 0xffca8a,
  sunInt: 2.55,
  sunDir: [-85, 34, -26],
  disc: [-85, 34, -26],
  night: 0,
  hemiSky: 0xffcfa4,
  hemiGround: 0x444752,
  hemiInt: 0.82,
  water: { shallow: 0x4db8c4, deep: 0x164a6c, foam: 0xfff0dc, glint: 1.4 },
  winEmissive: 0.58,
  lampEmissive: 1.25,
  beam: 0.2,
  halo: 0.24,
  cloud: { light: 0xffe9d2, shade: 0xb79a9c, opacity: 0.52, shadow: 0.8 },
  bloomStrength: 0.1,
  bloomThreshold: 1.15,
  envInt: 0.32,
  exposure: 1.0,
};

const NIGHT: Look = {
  sky: { horizon: 0x16294a, mid: 0x0e1b37, top: 0x050c1b, glow: 0x6f93d6, glowInt: 0.12 },
  fog: 0x0f1e39,
  fogDensity: 0.0036,
  sunColor: 0x86aef0,
  sunInt: 1.3,
  sunDir: [45, 65, 42],
  disc: [45, 65, 42],
  night: 1,
  hemiSky: 0x3a5c98,
  hemiGround: 0x152132,
  hemiInt: 1.15,
  water: { shallow: 0x23577a, deep: 0x102b4d, foam: 0x6f8bab, glint: 0.8 },
  winEmissive: 1.15,
  lampEmissive: 1.9,
  beam: 0.62,
  halo: 0.58,
  cloud: { light: 0x4a6186, shade: 0x1b2a45, opacity: 0.34, shadow: 0.6 },
  bloomStrength: 0.26,
  bloomThreshold: 1.04,
  envInt: 0.1,
  exposure: 1.04,
};

/** O sol acabou de sumir (ou ainda vai nascer): sem luz direta, céu violeta e as luzes já acesas. */
const DUSK: Look = {
  sky: { horizon: 0xd98f7c, mid: 0x7b6595, top: 0x1f2f5e, glow: 0xff8a52, glowInt: 0.5 },
  fog: 0xb0808a,
  fogDensity: 0.003,
  sunColor: 0xff9a6a,
  sunInt: 0,
  sunDir: [-88, 15, -20],
  disc: [-92, -4, -18],
  night: 0.42,
  hemiSky: 0x8f8ac4,
  hemiGround: 0x33364c,
  hemiInt: 1.12,
  water: { shallow: 0x4a86a6, deep: 0x1a3a62, foam: 0xc9b6cc, glint: 0.9 },
  winEmissive: 1.0,
  lampEmissive: 1.7,
  beam: 0.45,
  halo: 0.46,
  cloud: { light: 0xe0a6a0, shade: 0x5d5478, opacity: 0.46, shadow: 0 },
  bloomStrength: 0.18,
  bloomThreshold: 1.08,
  envInt: 0.2,
  exposure: 0.98,
};

const LOOKS: Record<Exclude<LightingMode, 'auto'>, Look> = { day: DAY, golden: GOLDEN, night: NIGHT };

const east = (l: Look, sunDir: Vec, disc = sunDir): Look => ({ ...l, sunDir, disc });
/** De manhã o sol vem do outro lado. */
const DAWN = east(GOLDEN, [82, 34, -44]);
/** No instante sem luz direta, o sol dá lugar à lua (e vice-versa) sem ninguém ver a sombra pular. */
const MOONRISE = { ...DUSK, night: 0.5, sunDir: NIGHT.sunDir, disc: [70, 6, 40] as Vec, sunColor: NIGHT.sunColor };
const MOONSET = { ...MOONRISE, disc: [70, 6, 40] as Vec };
const FIRST_LIGHT = { ...DUSK, sunDir: [88, 15, -36] as Vec, disc: [92, -4, -34] as Vec };

/**
 * Um dia inteiro: segundos parados em cada luz e segundos até a próxima. São três períodos de um minuto (oito horas cada):
 * manhã das 4h às 12h, tarde das 12h às 20h e noite das 20h às 4h. Não acompanha o calendário do jogo.
 */
const CYCLE: { look: Look; hold: number; fade: number }[] = [
  // manhã: o sol nasce por volta das 5h30
  { look: FIRST_LIGHT, hold: 0, fade: 13 },
  { look: DAWN, hold: 9, fade: 20 },
  // o meio-dia cai no meio desta
  { look: DAY, hold: 46, fade: 14 },
  // fim da tarde
  { look: GOLDEN, hold: 5, fade: 12.99 },
  { look: DUSK, hold: 0, fade: 0.01 },
  // noite
  { look: MOONRISE, hold: 0, fade: 13 },
  { look: NIGHT, hold: 34, fade: 12.99 },
  { look: MOONSET, hold: 0, fade: 0.01 },
];
const CYCLE_LEN = CYCLE.reduce((s, c) => s + c.hold + c.fade, 0);
const START_HOUR = 4;
const clockAt = (hour: number) => (((hour - START_HOUR + 24) % 24) / 24) * CYCLE_LEN;
/** troca pedida pelo botão */
const SWITCH_SECONDS = 1.6;

const ca = new THREE.Color();
const cb = new THREE.Color();
const COLOR_KEYS = new Set(['horizon', 'mid', 'top', 'glow', 'fog', 'sunColor', 'hemiSky', 'hemiGround', 'shallow', 'deep', 'foam', 'light', 'shade']);

/** Meio do caminho entre duas luzes: cores, números, direções e grupos, campo por campo. */
export function mixLook<T>(a: T, b: T, t: number, key = ''): T {
  if (typeof a === 'number') return (COLOR_KEYS.has(key) ? ca.setHex(a).lerp(cb.setHex(b as number), t).getHex() : a + ((b as number) - a) * t) as T;
  if (Array.isArray(a)) return a.map((v, i) => mixLook(v, (b as unknown[])[i], t)) as T;
  return Object.fromEntries(Object.entries(a as object).map(([k, v]) => [k, mixLook(v, (b as Record<string, unknown>)[k], t, k)])) as T;
}

/** A luz do mapa: fixa ou seguindo o relógio (`auto`), sempre com troca suave. O relógio anda nos dois casos. */
export class Daylight {
  look: Look = DAWN;
  mode: LightingMode = 'auto';
  /** segundos desde o começo da manhã; a partida começa às 6h */
  private clock = clockAt(6);
  private from: Look = DAWN;
  private fade = 1;

  /** `instant`: sem a passagem de uma luz à outra. */
  set(mode: LightingMode, instant = false) {
    if (mode === this.mode && !instant) return;
    this.mode = mode;
    this.from = this.look;
    this.fade = instant ? 1 : 0;
    if (instant) this.look = this.target();
  }

  /** `dt` = tempo real, `flow` = tempo do dia (para na pausa). `true` = a luz mudou. */
  update(dt: number, flow: number) {
    const still = this.fade >= 1;
    this.fade = Math.min(1, this.fade + dt / SWITCH_SECONDS);
    this.clock = (this.clock + flow + CYCLE_LEN) % CYCLE_LEN;
    const goal = this.target();
    if (still && goal === this.look) return false;
    this.look = this.fade < 1 ? mixLook(this.from, goal, THREE.MathUtils.smoothstep(this.fade, 0, 1)) : goal;
    return true;
  }

  private target(): Look {
    if (this.mode !== 'auto') return LOOKS[this.mode];
    let t = this.clock;
    for (let k = 0; k < CYCLE.length; k++) {
      const { look, hold, fade } = CYCLE[k];
      if (t < hold) return look;
      t -= hold;
      if (t < fade) return mixLook(look, CYCLE[(k + 1) % CYCLE.length].look, THREE.MathUtils.smoothstep(t / fade, 0, 1));
      t -= fade;
    }
    return DAWN;
  }

  /** Segundos até a hora que vale para todos num mundo de vários: sai do relógio do computador, então o dia é o mesmo em todas as telas. */
  get untilShared() {
    const d = (((Date.now() / 1000 - this.clock) % CYCLE_LEN) + CYCLE_LEN) % CYCLE_LEN;
    return d > CYCLE_LEN / 2 ? d - CYCLE_LEN : d;
  }

  /** Hora do dia, de 0 a 24. */
  get hour() {
    return (START_HOUR + (this.clock / CYCLE_LEN) * 24) % 24;
  }
}
