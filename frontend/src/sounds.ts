/**
 * A receita de cada som do jogo. Nenhum é gravação: todos são calculados aqui, amostra por amostra, uma vez só, e guardados
 * prontos para tocar. Quem decide quando e com que força eles tocam é `audio.ts`.
 *
 * As peças são poucas: `strike` (algo duro que leva uma pancada e ressoa), `blow` (ar ou vapor escapando), `grains` (pedrinhas),
 * `sing` (uma nota que muda de altura) e `cycle` (som contínuo que emenda no próprio começo).
 */
export const SR = 44100;
const TAU = Math.PI * 2;

/** Um som pronto: um canal ou dois. */
export type Wave = Float32Array[];

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const room = (seconds: number) => new Float32Array(Math.round(seconds * SR));
/** seno por tabela, em voltas (1 = uma volta inteira): `Math.sin` por amostra travaria o celular na hora de calcular */
const SINE = new Float32Array(4097).map((_, i) => Math.sin((TAU * i) / 4096));
const sine = (turns: number) => {
  const x = (turns - Math.floor(turns)) * 4096;
  const i = x | 0;
  return SINE[i] + (SINE[i + 1] - SINE[i]) * (x - i);
};
const times = <T>(n: number, make: (k: number) => T) => Array.from({ length: n }, (_, k) => make(k));

// ------------------------------------------------------------ peças

type Shape = 'lowpass' | 'highpass' | 'bandpass';

/** Filtro de segunda ordem, uma amostra por vez. */
class Filter {
  private b0 = 0;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;

  constructor(private readonly shape: Shape, f: number, private readonly q = 0.707) {
    this.tune(f);
  }

  tune(f: number) {
    const w = (TAU * Math.min(f, SR * 0.45)) / SR;
    const c = Math.cos(w);
    const alpha = Math.sin(w) / (2 * this.q);
    const a0 = 1 + alpha;
    if (this.shape === 'bandpass') {
      this.b0 = alpha / a0;
      this.b1 = 0;
      this.b2 = -alpha / a0;
    } else {
      const k = this.shape === 'lowpass' ? 1 - c : 1 + c;
      this.b0 = this.b2 = k / 2 / a0;
      this.b1 = (this.shape === 'lowpass' ? k : -k) / a0;
    }
    this.a1 = (-2 * c) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  run(x: number) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** Um modo de vibrar: frequência (Hz), quanto demora a sumir (s) e força. */
type Mode = readonly [freq: number, ring: number, gain: number];

/** Uma pancada em algo que ressoa. Metal tem modos desencontrados e longos; madeira, poucos e curtos. */
function strike(d: Float32Array, at: number, modes: readonly Mode[], gain = 1, pitch = 1) {
  const start = Math.round(at * SR);
  for (const [freq, ring, level] of modes) {
    const w = (TAU * freq * pitch) / SR;
    const r = Math.exp(-1 / (ring * SR));
    const k = 2 * r * Math.cos(w);
    const rr = r * r;
    let y1 = Math.sin(w) * r * gain * level * (Math.random() < 0.5 ? -1 : 1);
    let y2 = 0;
    const end = Math.min(d.length, start + Math.round(ring * SR * 7.5));
    for (let i = start + 1; i < end; i++) {
      d[i] += y1;
      const y = k * y1 - rr * y2;
      y2 = y1;
      y1 = y;
    }
  }
}

interface Blow {
  at?: number;
  /** duração total (s) */
  len: number;
  gain: number;
  attack?: number;
  /** tempo em força cheia antes de cair */
  hold?: number;
  /** quanto demora a sumir (s) */
  fall: number;
  shape: Shape;
  from: number;
  to?: number;
  q?: number;
}

/** Ar, vapor ou poeira: chiado filtrado que nasce, segura e some. */
function blow(d: Float32Array, { at = 0, len, gain, attack = 0.003, hold = 0, fall, shape, from, to = from, q = 0.707 }: Blow) {
  const f = new Filter(shape, from, q);
  const start = Math.round(at * SR);
  const n = Math.min(d.length - start, Math.round(len * SR));
  for (let i = 0; i < n; i++) {
    if (to !== from && (i & 31) === 0) f.tune(from * (to / from) ** (i / n));
    const t = i / SR;
    const env = t < attack ? t / attack : t < attack + hold ? 1 : Math.exp(-(t - attack - hold) / fall);
    d[start + i] += f.run(Math.random() * 2 - 1) * env * gain * Math.min(1, (n - i) / 400);
  }
}

/** Pedrinhas, terra ou cacos caindo: muitos no começo, cada vez menos. */
function grains(d: Float32Array, at: number, len: number, count: number, low: number, high: number, gain: number, ring = 0.003) {
  for (let k = 0; k < count; k++) {
    const t = at + len * Math.random() ** 1.8;
    // poucas grandes e muitas miúdas
    const size = Math.random() ** 2.5;
    strike(d, t, [[low * (high / low) ** (1 - size * rnd(0.6, 1)), ring * (0.6 + size * 1.4), 1]], gain * (0.12 + 0.88 * size) * (1 - 0.6 * ((t - at) / len)));
  }
}

/** Curva suave por uma lista de valores (u de 0 a 1). */
function along(points: readonly number[], u: number) {
  const x = Math.min(0.9999, Math.max(0, u)) * (points.length - 1);
  const i = Math.floor(x);
  const s = x - i;
  return points[i] + (points[i + 1] - points[i]) * s * s * (3 - 2 * s);
}

/** Uma nota que muda de altura pelo caminho; `parts` = força de cada harmônico, `rough` = o quanto ela arranha. */
function sing(d: Float32Array, at: number, len: number, pitch: readonly number[], gain: number, parts: readonly number[] = [1], rough = 0) {
  const start = Math.round(at * SR);
  const n = Math.min(d.length - start, Math.round(len * SR));
  let phase = 0;
  let step = 0;
  let shake = 0;
  for (let i = 0; i < n; i++) {
    const u = i / n;
    shake += 0.06 * (Math.random() * 2 - 1 - shake);
    if ((i & 7) === 0) step = along(pitch, u) / SR;
    phase += step * (1 + shake * rough);
    let y = 0;
    for (let h = 0; h < parts.length; h++) y += parts[h] * sine(phase * (h + 1));
    d[start + i] += y * gain * Math.min(1, u * 7) * Math.min(1, (1 - u) * 4) * (1 + shake * rough * 4);
  }
}

/**
 * O som no lugar dele: campo aberto, com o rebote dos morros e uma cauda macia que perde os agudos. O eco já sai gravado na
 * receita, porque feito na hora ele custaria mais que todos os outros sons juntos. `amount` = força dele perto do som direto.
 */
function outdoors(d: Float32Array, amount: number, tail = 1.3, sides = 2): Wave {
  const n = d.length + Math.round(tail * SR);
  // o que ainda soava no fim da receita se apaga aos poucos
  for (let i = 0; i < 6000; i++) d[d.length - 1 - i] *= i / 6000;
  let direct = 0;
  for (const v of d) direct += v * v;
  return times(sides, (side) => {
    const wet = new Float32Array(n);
    const combs = [2473, 3049, 3691, 4253].map((len) => ({ line: new Float32Array(len + side * 113), at: 0, soft: 0, back: 10 ** ((-3 * len) / (tail * SR)) }));
    const smooth = [1051, 337, 113].map((len) => ({ line: new Float32Array(len + side * 23), at: 0 }));
    const hills = (side ? [0.149, 0.287, 0.463] : [0.113, 0.251, 0.521]).map((t, k) => [Math.round(t * SR), 0.9 * 0.62 ** k] as const);
    for (let i = 0; i < n; i++) {
      const x = i < d.length ? d[i] : 0;
      let y = 0;
      for (const c of combs) {
        const out = c.line[c.at];
        c.soft += 0.42 * (out - c.soft);
        c.line[c.at] = x + c.soft * c.back;
        c.at = (c.at + 1) % c.line.length;
        y += out * 0.4;
      }
      for (const [late, g] of hills) if (i >= late && i - late < d.length) y += d[i - late] * g;
      // espalha cada rebote, para não soar como cópias
      for (const p of smooth) {
        const out = p.line[p.at];
        const into = y + out * 0.6;
        p.line[p.at] = into;
        p.at = (p.at + 1) % p.line.length;
        y = out - into * 0.6;
      }
      wet[i] = y;
    }
    const dull = new Filter('lowpass', 2600, 0.6);
    let echo = 0;
    for (let i = 0; i < n; i++) echo += (wet[i] = dull.run(wet[i])) ** 2;
    const k = amount * Math.sqrt(direct / (echo || 1));
    for (let i = 0; i < n; i++) wet[i] = wet[i] * k + (i < d.length ? d[i] : 0);
    return wet;
  });
}

/** Tira o que sobrou de contínuo, põe o pico em 1 e corta o silêncio do fim, que só ocuparia memória. */
function finish(...chans: Float32Array[]): Wave {
  let peak = 0;
  for (const d of chans) {
    let sum = 0;
    for (const v of d) sum += v;
    const mean = sum / d.length;
    for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs((d[i] -= mean)));
  }
  let end = chans[0].length;
  while (end > 2000 && chans.every((d) => Math.abs(d[end - 1]) < peak * 0.0015)) end--;
  return chans.map((all) => {
    const d = all.slice(0, end);
    for (let i = 0; i < end; i++) d[i] *= Math.min(1, (end - i) / 1500) / peak;
    return d;
  });
}

/**
 * Som contínuo, sem emenda: o mesmo chiado passa duas vezes pelos filtros e só a segunda volta vale, então o fim termina no
 * ponto exato em que o começo começa. `make` devolve o que faz com cada amostra.
 */
function cycle(seconds: number, make: () => (x: number, u: number) => number, source?: Float32Array): Float32Array {
  const n = source?.length ?? Math.round(seconds * SR);
  const noise = source ?? new Float32Array(n).map(() => Math.random() * 2 - 1);
  const d = new Float32Array(n);
  const f = make();
  for (let lap = 0; lap < 2; lap++) for (let i = 0; i < n; i++) d[i] = f(noise[i], i / n);
  let peak = 0;
  for (const v of d) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < n; i++) d[i] /= peak;
  return d;
}

/** Vaivém irregular de 0 a 1 que também emenda no fim (`turns` = quantas voltas por ciclo, mais ou menos). */
function sway(turns: number) {
  const waves = times(5, () => [Math.max(1, Math.round(turns * rnd(0.5, 1.6))), rnd(0, TAU), rnd(0.5, 1)] as const);
  const total = waves.reduce((s, w) => s + w[2], 0);
  const table = new Float32Array(1025).map((_, i) => 0.5 + (0.5 * waves.reduce((y, [k, p, g]) => y + g * Math.sin((TAU * k * i) / 1024 + p), 0)) / total);
  return (u: number) => {
    const x = u * 1024;
    const i = x | 0;
    return table[i] + (table[i + 1] - table[i]) * (x - i);
  };
}

// ------------------------------------------------------------ materiais

const steel = (f: number): Mode[] => [[f, 0.05, 0.45], [f * 2.29, 0.09, 0.8], [f * 3.58, 0.07, 0.6], [f * 5.64, 0.045, 0.45], [f * 8.16, 0.028, 0.3]];
const wood = (f: number): Mode[] => [[f, 0.03, 1], [f * 2.4, 0.02, 0.55], [f * 4.2, 0.012, 0.32], [f * 7.1, 0.006, 0.18]];
const ground = (f: number): Mode[] => [[f, 0.06, 1], [f * 1.68, 0.045, 0.7], [f * 2.9, 0.025, 0.35]];
/** barra de marimba e de vibrafone: os avisos do jogo */
const marimba = (f: number): Mode[] => [[f, 0.08, 1], [f * 3.98, 0.03, 0.34], [f * 9.2, 0.008, 0.1]];
const vibes = (f: number): Mode[] => [[f, 0.26, 1], [f * 2, 0.12, 0.12], [f * 4.01, 0.09, 0.2], [f * 10, 0.02, 0.05]];

// ------------------------------------------------------------ apito e buzina

/** Toques da buzina: começo e duração de cada um, em segundos. */
export const CALLS = {
  /** partida: curto e longo */
  depart: [[0, 0.24], [0.46, 0.66]],
  /** passagem de nível: longo, curto e longo */
  crossing: [[0, 0.6], [0.86, 0.22], [1.32, 1]],
} as const;
export type HornCall = keyof typeof CALLS;

/** Uma volta da onda de uma corneta: os harmônicos do meio são os mais fortes, como num metal. */
function reed(freq: number, bright: number) {
  const table = new Float32Array(1024);
  for (let h = 1; h * freq < 7000; h++) {
    const f = h * freq;
    const level = ((h === 1 ? 0.5 : 1) / (1 + (f / bright) ** 2.4)) * (1 + 0.7 * Math.exp(-(((f - 1150) / 420) ** 2)));
    // fases espalhadas: todas juntas dariam um estalo por volta
    for (let i = 0; i < 1024; i++) table[i] += level * Math.sin((TAU * h * i) / 1024 + h * h * 0.37);
  }
  return table;
}

/**
 * Buzina a ar: cada corneta é uma lâmina que demora um instante a firmar, entra um pouco depois da outra, treme de leve e cai de
 * tom quando o ar acaba. Juntas, brigam entre si, e é isso que dá o ronco (`tanh`).
 */
function airHorn(call: HornCall): Wave {
  const toots = CALLS[call];
  const [last, length] = toots[toots.length - 1];
  const d = room(last + length + 0.5);
  const bells = [311, 370, 415, 494].map((f, k) => ({ f: f * rnd(0.996, 1.004), late: [0, 0.018, 0.034, 0.012][k], level: [1, 0.9, 0.95, 0.72][k], dark: reed(f, 620), open: reed(f, 2100), phase: rnd(0, 1024), shake: 0 }));
  for (const [at, len] of toots) {
    const start = Math.round(at * SR);
    const n = Math.round((len + 0.34) * SR);
    for (const b of bells) {
      let force = 0;
      let step = 0;
      let open = 0;
      const late = Math.round(b.late * SR);
      for (let i = 0; i < n - late; i++) {
        if ((i & 15) === 0) {
          const t = i / SR;
          const rest = Math.max(0, t + b.late - len);
          force = Math.min(1, t / 0.05) * Math.exp(-rest / 0.055) * b.level * 0.13;
          step = ((b.f * (1 - 0.045 * Math.exp(-t / 0.028) - 0.05 * Math.min(1, rest / 0.12) + b.shake * 0.12)) / SR) * 1024;
          // abre aos poucos: o som nasce fechado e fica metálico
          open = Math.min(1, t / 0.11) * Math.exp(-rest / 0.03);
        }
        b.shake += 0.0025 * (Math.random() * 2 - 1 - b.shake);
        b.phase = (b.phase + step) % 1024;
        const j = b.phase | 0;
        d[start + late + i] += (b.dark[j] * (1 - open) + b.open[j] * open) * force * (1 + b.shake * 3);
      }
    }
    blow(d, { at, len: len + 0.3, gain: 0.13, attack: 0.012, hold: len, fall: 0.06, shape: 'bandpass', from: 2600, q: 0.6 });
  }
  for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i] * 1.25);
  return finish(...outdoors(d, 0.42, 1.6));
}

/** Apito a vapor: várias câmaras num acorde aberto, cada nota meio som e meio sopro, subindo ao abrir e descendo ao fechar. */
function steamWhistle(call: HornCall): Wave {
  const toots = CALLS[call];
  const [last, length] = toots[toots.length - 1];
  const d = room(last + length + 0.7);
  const notes = [415, 523, 622, 698].map((f, k) => ({ f, level: [0.9, 1, 0.85, 0.62][k], phase: Math.random(), breath: 0, drift: 0 }));
  for (const [at, len] of toots) {
    const start = Math.round(at * SR);
    const n = Math.round((len + 0.5) * SR);
    for (const v of notes) {
      let force = 0;
      let step = 0;
      for (let i = 0; i < n; i++) {
        if ((i & 15) === 0) {
          const t = i / SR;
          const rest = Math.max(0, t - len);
          force = Math.min(1, t / 0.075) ** 1.5 * Math.exp(-rest / 0.075) * (1 + 0.05 * sine(5.3 * t + v.f)) * v.level * 0.24;
          step = (v.f * (1 - 0.13 * Math.exp(-t / 0.045) + 0.012 * Math.exp(-(((t - 0.16) / 0.06) ** 2)) - 0.09 * Math.min(1, rest / 0.25) + v.drift * 0.22)) / SR;
        }
        v.breath += 0.035 * (Math.random() * 2 - 1 - v.breath);
        v.drift += 0.0012 * (Math.random() * 2 - 1 - v.drift);
        v.phase += step + v.breath * 0.0032;
        d[start + i] += (sine(v.phase) + 0.2 * sine(2 * v.phase + 0.1) + 0.13 * sine(3 * v.phase) + 0.05 * sine(5 * v.phase)) * force * (1 + v.breath * 1.5);
      }
    }
    // o vapor que escapa pela boca do apito, antes e depois da nota
    blow(d, { at, len: len + 0.5, gain: 0.2, attack: 0.02, hold: len, fall: 0.12, shape: 'bandpass', from: 3000, q: 0.55 });
    blow(d, { at, len: len + 0.3, gain: 0.3, attack: 0.03, hold: len, fall: 0.07, shape: 'bandpass', from: 1250, q: 0.9 });
    // e o estalo dele ao abrir
    blow(d, { at, len: 0.12, gain: 0.5, attack: 0.008, fall: 0.03, shape: 'bandpass', from: 2400, q: 0.6 });
  }
  for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i] * 1.1);
  return finish(...outdoors(d, 0.45, 1.6));
}

// ------------------------------------------------------------ motores

interface Engine {
  /** explosões por segundo: rápidas demais para se contar, viram o tom grave do motor */
  fire: number;
  /** o "tchug" que se percebe por cima: quantos por segundo e o quanto o som abaixa entre eles (0 = liso) */
  beat: number;
  dip: number;
  /** força das explosões em relação ao sopro do escapamento */
  hum: number;
  /** a carcaça e o escapamento: frequência, largura e força de cada faixa */
  body: readonly (readonly [freq: number, q: number, gain: number])[];
  /** dali para cima o som se apaga (Hz) */
  top: number;
}

/**
 * Motor diesel de locomotiva: um ronco cheio e contínuo, não uma fila de estouros (foi assim na primeira vez, e o dono do projeto
 * achou feio: parecia trator). Medido em gravações, o volume de um motor desses oscila só de 10 a 20%. São as explosões, cada
 * uma um pouco diferente, mais o sopro do escapamento, passando pela mesma carcaça.
 */
function motor({ fire, beat, dip, hum, body, top }: Engine): Wave {
  const len = 4;
  const shots = Math.round(fire * len);
  const beats = Math.round(beat * len);
  const force = times(shots, () => rnd(0.45, 1.2));
  const late = times(shots, () => rnd(0, 0.3));
  const swing = times(beats, (k) => (k % 2 ? 0.72 : 1) * rnd(0.88, 1.06));
  return [
    cycle(len, () => {
      const bands = body.map(([f, q, g]) => ({ f: new Filter('bandpass', f, q), g }));
      const roof = new Filter('lowpass', top, 0.6);
      const drift = sway(3);
      return (x, u) => {
        const a = u * shots;
        const k = Math.floor(a);
        const t = a - k - late[k];
        const shot = t < 0 ? 0 : (t < 0.22 ? Math.sin((t / 0.22) * (Math.PI / 2)) : Math.exp((0.22 - t) * 3.4)) * force[k];
        const b = u * beats;
        const m = Math.floor(b);
        const push = 1 - dip + dip * swing[m] * Math.sin(Math.PI * (b - m)) ** 1.4 * 1.5;
        const y = (shot * hum + x * 0.5) * push * (0.88 + 0.24 * drift(u));
        let out = 0;
        for (const p of bands) out += p.f.run(y) * p.g;
        return roof.run(out);
      };
    }),
  ];
}

/** Um golpe de vapor pela chaminé: a pancada do pistão, o sopro que ela dá no tubo e o vapor se abrindo no ar. */
function chuff(): Wave {
  const d = room(0.46);
  const tube = rnd(0.92, 1.1);
  blow(d, { len: 0.4, gain: 0.85, attack: 0.007, hold: 0.034, fall: 0.052, shape: 'bandpass', from: 900 * tube, to: 260, q: 0.6 });
  blow(d, { len: 0.42, gain: 2.1, attack: 0.009, hold: 0.03, fall: 0.06, shape: 'bandpass', from: 330 * tube, to: 215, q: 2 });
  blow(d, { len: 0.3, gain: 0.9, attack: 0.011, hold: 0.026, fall: 0.042, shape: 'bandpass', from: 1500 * tube, to: 760, q: 0.8 });
  blow(d, { at: 0.006, len: 0.45, gain: 0.17, attack: 0.02, hold: 0.03, fall: 0.1, shape: 'highpass', from: 3000 });
  // o vapor sai aos arrancos, não liso
  let rough = 0;
  for (let i = 0; i < d.length; i++) {
    rough += 0.02 * (Math.random() * 2 - 1 - rough);
    d[i] *= 1 + rough * 4.5;
  }
  strike(d, 0, [[92, 0.034, 0.3], [148, 0.026, 0.36]], 1, tube);
  return finish(...outdoors(d, 0.2, 0.5, 1));
}

const IDLE: Engine = { fire: 46, beat: 7.5, dip: 0.26, hum: 0.5, top: 2800, body: [[125, 1.3, 0.35], [250, 1.2, 1], [500, 1.1, 0.34], [1000, 1, 0.08]] };
const LOAD: Engine = { fire: 78, beat: 13, dip: 0.2, hum: 0.55, top: 3600, body: [[125, 1.3, 0.16], [250, 1.2, 1], [500, 1.1, 0.92], [1000, 1, 0.17]] };

// ------------------------------------------------------------ bichos

/** As três notas do bem-te-vi, tiradas do desenho de uma gravação: um arco curto, um que cai e o "vi" comprido. */
function bemTeVi(): Wave {
  const d = room(1.15);
  const p = rnd(0.96, 1.04);
  const voice = [0.5, 1, 0.2, 0.08];
  const at = (points: number[]) => points.map((f) => f * p);
  sing(d, 0, 0.11, at([1650, 2260, 2340, 1950]), 0.85, voice, 0.05);
  sing(d, 0.43, 0.13, at([2150, 2190, 1880, 1480]), 0.9, voice, 0.05);
  sing(d, 0.66, 0.34, at([1560, 1990, 2050, 1930, 1720, 1440]), 1, voice, 0.05);
  return finish(...outdoors(d, 0.4));
}

/** Uma frase do sabiá-laranjeira: assobios limpos entre 1,6 e 3 kHz, encadeados sem pressa. */
function sabia(): Wave {
  const notes: [number, number[]][] = [
    [0.13, [2720, 2660, 2150, 2090]],
    [0.4, [2900, 2050, 1660, 2000, 2430, 2520]],
    [0.27, [2560, 2470, 2180, 1780]],
    [0.33, [3000, 2720, 2830, 2300, 2160]],
    [0.32, [2150, 1950, 2240, 2310]],
    [0.4, [1620, 2080, 2440, 2230, 1790]],
  ];
  const d = room(3.6);
  let t = 0;
  let last = -1;
  while (t < 2.8) {
    let k = Math.floor(rnd(0, notes.length));
    if (k === last) k = (k + 1) % notes.length;
    last = k;
    const [len, pitch] = notes[k];
    const twice = k === 0 && t < 2.2;
    for (let r = 0; r < (twice ? 2 : 1); r++) {
      sing(d, t, len, pitch, rnd(0.7, 1), [1, 0.09, 0.03], 0.012);
      t += len + rnd(0.09, 0.18);
    }
  }
  return finish(...outdoors(d, 0.45));
}

/** Pássaro miúdo: a mesma nota repetida, como fazem o tico-tico e o canário. */
function chirp(kind: number): Wave {
  const top = rnd(3300, 4600);
  const [count, gap, len, shape] = ([[3, 0.17, 0.07, [0.8, 1.12, 0.9]], [7, 0.085, 0.05, [1.1, 0.86]], [2, 0.24, 0.12, [0.9, 1.15, 1, 1.1]], [4, 0.13, 0.055, [1, 1.2, 0.8]]] as const)[kind % 4];
  const d = room(count * gap + 0.12);
  for (let k = 0; k < count; k++) sing(d, k * gap, len, shape.map((s) => s * top * (1 - k * 0.008)), 0.75 + 0.25 * Math.sin((Math.PI * (k + 1)) / (count + 1)), [1, 0.12], 0.02);
  return finish(...outdoors(d, 0.35, 0.8));
}

/** O coro da noite: vários grilos, cada um no seu tom, no seu ritmo e no seu canto do mato. */
function crickets(): Wave {
  const len = 6;
  const sides = [room(len), room(len)];
  for (const [freq, pulses, chirps, gain, pan] of [[4180, 3, 13, 1, 0.25], [4560, 3, 11, 0.7, 0.8], [3820, 4, 10, 0.55, 0.62], [4900, 2, 17, 0.4, 0.1], [4330, 3, 12, 0.3, 0.45]]) {
    for (let c = 0; c < chirps; c++) {
      if (Math.random() < 0.12) continue;
      const at = ((c + rnd(0, 0.12)) / chirps) * len;
      for (let k = 0; k < pulses; k++) {
        const one = room(0.036);
        sing(one, 0, 0.034, [freq * 0.985, freq, freq * 0.99], gain * (0.7 + 0.15 * k), [1, 0.05]);
        const i0 = Math.round((at + k * 0.047) * SR);
        for (let i = 0; i < one.length; i++) {
          const j = (i0 + i) % sides[0].length;
          sides[0][j] += one[i] * Math.cos((pan * Math.PI) / 2);
          sides[1][j] += one[i] * Math.sin((pan * Math.PI) / 2);
        }
      }
    }
  }
  // sem `finish`: ele apagaria o fim, que aqui emenda no começo
  const peak = Math.max(...sides.map((d) => d.reduce((m, v) => Math.max(m, Math.abs(v)), 0)));
  for (const d of sides) for (let i = 0; i < d.length; i++) d[i] /= peak;
  return sides;
}

/**
 * Vento em campo aberto, medido em gravações: vem em rajadas de uns 4 segundos e, quanto mais forte, mais claro ele fica. Entre uma
 * e outra ele baixa bastante. Acima de 2 kHz não sobra quase nada: ruído agudo e contínuo soa como chiado de rádio, e não como ar.
 */
function wind(): Wave {
  const [gusts, flutter] = [sway(2), sway(26)];
  // a mesma rajada passa por um ouvido e logo depois pelo outro
  return [0, 0.03].map((late) =>
    cycle(12, () => {
      const deep = new Filter('lowpass', 250, 0.6);
      const air = new Filter('bandpass', 400, 1.2);
      const moan = new Filter('bandpass', 480, 7);
      const lid = new Filter('lowpass', 600, 0.6);
      let [soft, aim, g, k] = [0, 0, 0, 0];
      return (x, u) => {
        if (k++ % 64 === 0) {
          const t = (u + late) % 1;
          const s = Math.min(1, Math.max(0, (gusts(t) - 0.2) / 0.6));
          aim = s * s * (3 - 2 * s) * (0.88 + 0.24 * flutter(t));
          deep.tune(190 + 230 * g);
          air.tune(300 + 260 * g);
          moan.tune(430 + 170 * g);
          lid.tune(520 + 420 * g);
        }
        g += (aim - g) * 0.0012;
        soft += (x - soft) * 0.09;
        return lid.run(deep.run(soft) * 0.8 + air.run(soft) * (0.65 + 0.55 * g) + moan.run(soft) * 0.45 * g) * (0.34 + 0.66 * g);
      };
    }),
  );
}

/** Corujinha-do-mato: um trinado grave que cresce e acaba em duas notas soltas. */
function owl(): Wave {
  const d = room(2);
  for (let k = 0; k < 15; k++) sing(d, k * 0.066, 0.05, [600, 655, 640], 0.25 + 0.5 * (k / 14), [1, 0.1]);
  sing(d, 1.16, 0.13, [630, 700, 660], 1, [1, 0.12]);
  sing(d, 1.42, 0.13, [600, 660, 620], 0.75, [1, 0.12]);
  return finish(...outdoors(d, 0.6));
}

// ------------------------------------------------------------ o acervo

/** Cada som e as suas versões: o que se repete muito tem várias, para o ouvido não reconhecer a cópia. */
export const SOUNDS = {
  // ---- botões e avisos
  click: () =>
    times(3, () => {
      const d = room(0.09);
      const p = rnd(0.95, 1.05);
      strike(d, 0, [[1180, 0.011, 0.8], [2520, 0.007, 0.55], [4350, 0.004, 0.25]], 1, p);
      blow(d, { len: 0.006, gain: 0.35, attack: 0.0004, fall: 0.0015, shape: 'highpass', from: 2500 });
      return finish(d);
    }),
  /** o jogo recusou: duas notas de madeira descendo */
  error: () => {
    const d = room(0.62);
    strike(d, 0, marimba(415), 0.8);
    strike(d, 0.125, marimba(311), 1);
    for (const at of [0, 0.125]) blow(d, { at, len: 0.03, gain: 0.3, attack: 0.001, fall: 0.006, shape: 'lowpass', from: 900 });
    return [finish(d)];
  },
  /** algo deu errado no mapa: chama a atenção sem assustar */
  alert: () => {
    const d = room(1.5);
    [784, 659, 784, 523].forEach((f, k) => strike(d, [0, 0.14, 0.28, 0.42][k], vibes(f), [0.8, 0.8, 0.8, 1][k]));
    return [finish(d)];
  },
  /** novidade boa ou só um recado */
  notice: () => {
    const d = room(1.3);
    strike(d, 0, vibes(587), 0.75);
    strike(d, 0.12, vibes(880), 1);
    return [finish(d)];
  },
  /** alguém falou no chat: duas bolhas */
  chat: () => {
    const d = room(0.3);
    sing(d, 0, 0.075, [430, 560, 900], 0.8, [1, 0.12]);
    sing(d, 0.1, 0.095, [600, 800, 1290], 1, [1, 0.12]);
    return [finish(d)];
  },
  /** dinheiro entrando: duas moedas que se tocam */
  coin: () =>
    times(2, () => {
      const d = room(0.8);
      const coin = (f: number): Mode[] => [[f, 0.13, 0.9], [f * 2.76, 0.05, 0.4], [f * 5.4, 0.02, 0.16]];
      strike(d, 0, coin(1568), 0.6);
      strike(d, 0.07, coin(2093), 1);
      grains(d, 0, 0.1, 5, 5200, 9000, 0.16, 0.012);
      return finish(d);
    }),
  /** compra: a catraca, a gaveta e a campainha da caixa registradora */
  buy: () => {
    const d = room(1.1);
    for (let k = 0; k < 5; k++) strike(d, k * 0.036, wood(760), 0.32 + k * 0.06, rnd(0.95, 1.06));
    strike(d, 0.21, ground(130), 0.7);
    strike(d, 0.21, steel(520), 0.3);
    strike(d, 0.235, [[2093, 0.24, 0.8], [2110, 0.22, 0.35], [5230, 0.09, 0.28], [8400, 0.04, 0.12]], 0.8);
    return [finish(d)];
  },
  shutter: () => {
    const d = room(0.3);
    strike(d, 0, [[900, 0.006, 0.5], [2150, 0.005, 0.7], [3900, 0.004, 0.6]]);
    blow(d, { len: 0.03, gain: 0.5, attack: 0.001, fall: 0.006, shape: 'highpass', from: 2200 });
    strike(d, 0.055, [[310, 0.014, 0.7], [690, 0.01, 0.6], [1700, 0.006, 0.4]]);
    blow(d, { at: 0.055, len: 0.07, gain: 0.35, attack: 0.002, fall: 0.016, shape: 'bandpass', from: 2600, q: 0.7 });
    strike(d, 0.135, [[1200, 0.006, 0.4], [2700, 0.005, 0.6], [4600, 0.003, 0.4]], 0.8);
    return [finish(d)];
  },

  // ---- obras
  /** trilho: a marreta no prego e a brita se ajeitando */
  rail: () =>
    times(3, () => {
      const d = room(0.75);
      const p = rnd(0.94, 1.06);
      for (const [at, g] of [[0, 0.8], [rnd(0.165, 0.185), 1]]) {
        strike(d, at, steel(690), 0.62 * g, p);
        strike(d, at, ground(105), 0.85 * g);
        blow(d, { at, len: 0.05, gain: 0.9 * g, attack: 0.001, fall: 0.007, shape: 'bandpass', from: 2700, q: 0.8 });
      }
      grains(d, 0.2, 0.32, 34, 1100, 4300, 0.32);
      return finish(...outdoors(d, 0.2, 0.7, 1));
    }),
  /** rua: a pá de brita e o soquete */
  road: () =>
    times(3, () => {
      const d = room(0.85);
      blow(d, { len: 0.36, gain: 0.55, attack: 0.03, fall: 0.11, shape: 'bandpass', from: 1500, to: 800, q: 0.6 });
      grains(d, 0, 0.36, 100, 900, 4000, 0.5);
      for (const [at, g] of [[0.33, 1], [0.52, 0.7]]) {
        strike(d, at, ground(88), g * 1.05);
        blow(d, { at, len: 0.09, gain: 0.9 * g, attack: 0.002, fall: 0.02, shape: 'lowpass', from: 1100, to: 400 });
      }
      return finish(d);
    }),
  /** estação, depósito, ponto: martelo na madeira e a peça assentando */
  works: () =>
    times(3, () => {
      const d = room(0.9);
      const p = rnd(0.93, 1.07);
      [0, 0.135, 0.265].forEach((at, k) => {
        strike(d, at, wood(395), 0.75 + k * 0.1, p * (1 + k * 0.035));
        strike(d, at, [[3150, 0.018, 0.3], [5300, 0.01, 0.2]], 0.7, p);
        blow(d, { at, len: 0.02, gain: 0.6, attack: 0.0006, fall: 0.004, shape: 'bandpass', from: 2000 });
      });
      strike(d, 0.45, ground(92), 1);
      blow(d, { at: 0.45, len: 0.25, gain: 0.4, attack: 0.004, fall: 0.05, shape: 'bandpass', from: 900, to: 450, q: 0.6 });
      return finish(...outdoors(d, 0.18, 0.7, 1));
    }),
  /** ponte: a viga de aço assenta e a rebitadeira trabalha */
  bridge: () => {
    const d = room(1.7);
    strike(d, 0, [[212, 0.34, 0.6], [468, 0.3, 0.7], [835, 0.24, 0.6], [1290, 0.17, 0.5], [1910, 0.11, 0.35], [2760, 0.06, 0.25]], 0.85);
    strike(d, 0, ground(72), 0.9);
    blow(d, { len: 0.1, gain: 0.7, attack: 0.001, fall: 0.015, shape: 'bandpass', from: 1800, q: 0.7 });
    for (let k = 0; k < 11; k++) {
      strike(d, 0.42 + k * 0.043, [[930, 0.012, 0.5], [2050, 0.018, 0.8], [3480, 0.012, 0.5]], 0.36, rnd(0.97, 1.03));
      blow(d, { at: 0.42 + k * 0.043, len: 0.02, gain: 0.3, attack: 0.0005, fall: 0.004, shape: 'highpass', from: 2500 });
    }
    return [finish(...outdoors(d, 0.25, 1, 1))];
  },
  /** túnel: a explosão abafada lá dentro e as pedras rolando */
  blast: () => {
    const d = room(2);
    strike(d, 0, [[46, 0.2, 1], [72, 0.17, 0.95], [115, 0.11, 0.7], [190, 0.06, 0.4]], 0.95);
    blow(d, { len: 1.4, gain: 1.1, attack: 0.006, hold: 0.03, fall: 0.2, shape: 'lowpass', from: 1500, to: 130 });
    grains(d, 0.12, 1.2, 85, 260, 1700, 0.34, 0.006);
    return [finish(...outdoors(d, 0.4, 1.6))];
  },
  /** relevo: a pá entra na terra e o torrão cai */
  earth: () =>
    times(3, () => {
      const d = room(0.8);
      blow(d, { len: 0.17, gain: 0.95, attack: 0.012, hold: 0.03, fall: 0.032, shape: 'bandpass', from: 1500, to: 2700, q: 0.9 });
      strike(d, 0.004, steel(980), 0.06);
      blow(d, { at: 0.24, len: 0.4, gain: 0.8, attack: 0.012, fall: 0.07, shape: 'lowpass', from: 1300, to: 350 });
      strike(d, 0.25, ground(84), 0.7);
      grains(d, 0.24, 0.42, 60, 500, 2100, 0.32, 0.0025);
      return finish(d);
    }),
  /** sinal: a alavanca bate e a campainha da cabine responde */
  signal: () => {
    const d = room(0.95);
    for (const [at, g] of [[0, 1], [0.075, 0.6]]) {
      strike(d, at, [[510, 0.02, 0.7], [1340, 0.024, 0.8], [2870, 0.018, 0.5]], g);
      blow(d, { at, len: 0.02, gain: 0.6 * g, attack: 0.0005, fall: 0.004, shape: 'bandpass', from: 2300 });
    }
    strike(d, 0.13, [[1865, 0.2, 0.7], [4660, 0.08, 0.22]], 0.6);
    return [finish(...outdoors(d, 0.18, 0.8, 1))];
  },
  /** demolir: a pancada, a madeira partindo e o entulho */
  demolish: () =>
    times(2, () => {
      const d = room(1.35);
      strike(d, 0, ground(62), 1.1);
      strike(d, 0.09, ground(84), 0.6);
      blow(d, { len: 0.6, gain: 0.9, attack: 0.003, hold: 0.02, fall: 0.09, shape: 'lowpass', from: 3000, to: 260 });
      for (let k = 0; k < 6; k++) {
        const at = rnd(0.015, 0.36);
        strike(d, at, wood(rnd(280, 620)), rnd(0.25, 0.6));
        blow(d, { at, len: 0.04, gain: rnd(0.3, 0.8), attack: 0.0006, fall: 0.007, shape: 'bandpass', from: rnd(1200, 2800), q: 1.4 });
      }
      grains(d, 0.05, 0.95, 120, 330, 2700, 0.4, 0.004);
      blow(d, { at: 0.08, len: 1.1, gain: 0.22, attack: 0.08, fall: 0.24, shape: 'bandpass', from: 950, to: 420, q: 0.5 });
      return finish(...outdoors(d, 0.18, 0.8, 1));
    }),
  /** acidente: o choque, a chapa entortando, os vagões batendo atrás e os cacos */
  crash: () => {
    const d = room(3);
    [[0, 1], [0.11, 0.55], [0.25, 0.7], [0.46, 0.4], [0.78, 0.25]].forEach(([at, g]) => {
      strike(d, at, ground(rnd(48, 66)), g * 1.3);
      strike(d, at, times(12, () => [170 * 19 ** Math.random(), rnd(0.05, 0.4), rnd(0.15, 0.5)] as const), g * 0.55);
      blow(d, { at, len: 0.6, gain: 1.35 * g * g, attack: 0.002, hold: 0.012, fall: 0.07, shape: 'lowpass', from: 5200, to: 380 });
    });
    blow(d, { at: 0.14, len: 0.75, gain: 1.5, attack: 0.05, hold: 0.2, fall: 0.14, shape: 'bandpass', from: 2100, to: 760, q: 9 });
    grains(d, 0.05, 1.7, 170, 2300, 9000, 0.35, 0.007);
    grains(d, 0.3, 1.9, 70, 300, 1500, 0.4, 0.006);
    for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i] * 1.1);
    return [finish(...outdoors(d, 0.35, 1.6))];
  },

  // ---- trem
  hornDepart: () => [airHorn('depart')],
  hornCrossing: () => [airHorn('crossing')],
  whistleDepart: () => [steamWhistle('depart')],
  whistleCrossing: () => [steamWhistle('crossing')],
  chuff: () => times(6, chuff),
  /** ar do freio saindo */
  air: () =>
    times(2, () => {
      const d = room(1);
      strike(d, 0, [[340, 0.014, 0.6], [820, 0.01, 0.5]], 0.5);
      blow(d, { len: 0.95, gain: 1, attack: 0.012, hold: rnd(0.16, 0.26), fall: 0.12, shape: 'bandpass', from: 5000, to: 2500, q: 0.5 });
      blow(d, { len: 0.4, gain: 0.5, attack: 0.008, hold: 0.05, fall: 0.06, shape: 'bandpass', from: 900, q: 0.7 });
      return finish(d);
    }),
  /** vapor solto pelos cilindros na arrancada: três sopros largos */
  cocks: () => {
    const d = room(1.9);
    [[0, 0.8], [0.46, 1], [0.94, 0.7]].forEach(([at, g]) => {
      blow(d, { at, len: 0.8, gain: g, attack: 0.07, hold: 0.13, fall: 0.11, shape: 'bandpass', from: 3600, to: 2300, q: 0.45 });
      blow(d, { at, len: 0.6, gain: g * 0.55, attack: 0.05, hold: 0.1, fall: 0.08, shape: 'bandpass', from: 700, q: 0.8 });
    });
    return [finish(d)];
  },
  /** bomba de ar da locomotiva a vapor: um curso do pistão */
  pump: () =>
    times(2, () => {
      const d = room(0.36);
      strike(d, 0, [[145, 0.018, 0.7], [300, 0.014, 0.5], [720, 0.01, 0.25]], 0.8);
      blow(d, { at: 0.03, len: 0.3, gain: 1, attack: 0.012, hold: 0.03, fall: 0.05, shape: 'bandpass', from: 1500, to: 850, q: 0.8 });
      return finish(d);
    }),
  /** os engates esticando, vagão por vagão */
  couplers: () =>
    times(2, () => {
      const d = room(0.85);
      let at = 0;
      for (let k = 0; k < 5; k++) {
        const g = 0.8 ** k * rnd(0.8, 1);
        strike(d, at, [[165, 0.024, 1], [390, 0.032, 0.65], [745, 0.032, 0.45], [1420, 0.024, 0.28]], g, rnd(0.92, 1.08));
        blow(d, { at, len: 0.04, gain: 0.6 * g, attack: 0.001, fall: 0.008, shape: 'bandpass', from: 1400 });
        at += rnd(0.1, 0.15);
      }
      return finish(d);
    }),
  /** campainha da passagem de nível: um gongo pequeno */
  bell: () =>
    times(2, (k) => {
      const d = room(1.5);
      strike(d, 0, [[742, 0.3, 0.28], [1318, 0.26, 0.85], [1327, 0.24, 0.35], [2215, 0.13, 0.42], [3290, 0.08, 0.3], [4870, 0.04, 0.16]], 1, k ? 0.997 : 1);
      blow(d, { len: 0.01, gain: 0.5, attack: 0.0004, fall: 0.002, shape: 'highpass', from: 3000 });
      return finish(...outdoors(d, 0.2, 0.7, 1));
    }),

  // ---- bichos
  bemtevi: () => times(2, bemTeVi),
  sabia: () => times(2, sabia),
  chirp: () => times(4, chirp),
  owl: () => [owl()],

  // ---- contínuos (emendam no próprio começo)
  crickets: () => [crickets()],
  wind: () => [wind()],
  /** marcha lenta e força total: o jogo passa de um para o outro */
  idle: () => [motor(IDLE)],
  load: () => [motor(LOAD)],
  /** o ar puxado pelo turbo: sopro fino, nunca um apito limpo */
  turbo: () => [
    [
      cycle(2.5, () => {
        const a = new Filter('bandpass', 2500, 8);
        const b = new Filter('bandpass', 3800, 11);
        const c = new Filter('bandpass', 1500, 1);
        return (x) => a.run(x) + b.run(x) * 0.5 + c.run(x) * 0.35;
      }),
    ],
  ],
  /** aço rolando em aço */
  roll: () => [
    [
      cycle(4, () => {
        const parts = ([[165, 1, 0.75], [340, 1.2, 0.9], [690, 1.5, 0.65], [1350, 1.5, 0.34], [3000, 1.6, 0.11]] as const).map(([f, q, g]) => ({ f: new Filter('bandpass', f, q), g }));
        const [slow, quick] = [sway(5), sway(30)];
        return (x, u) => {
          let y = 0;
          for (const p of parts) y += p.f.run(x) * p.g;
          return y * (0.6 + slow(u) * 0.5 + quick(u) * 0.3);
        };
      }),
    ],
  ],
  /** vapor vazando da caldeira */
  hiss: () => [
    [
      cycle(3, () => {
        const a = new Filter('bandpass', 5200, 0.6);
        const b = new Filter('bandpass', 1500, 0.9);
        const [slow, quick] = [sway(4), sway(40)];
        return (x, u) => a.run(x) * (0.75 + quick(u) * 0.3) + b.run(x) * 0.35 * slow(u);
      }),
    ],
  ],
} satisfies Record<string, () => Wave[]>;

export type SoundName = keyof typeof SOUNDS;
