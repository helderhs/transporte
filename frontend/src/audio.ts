/**
 * O som do jogo: o que toca, quando e com que força. A receita de cada som está em `sounds.ts` (nenhum é gravação). O navegador
 * só deixa tocar depois do primeiro clique ou tecla, então nada soa antes de `unlock`.
 */
import { SOUNDS, SR, type HornCall, type SoundName, type Wave } from './sounds';
import type { Made } from './sounds.worker';

export type { HornCall };
export type Fx =
  | 'click' | 'error' | 'alert' | 'notice' | 'chat' | 'coin' | 'buy' | 'shutter'
  | 'rail' | 'road' | 'works' | 'bridge' | 'blast' | 'earth' | 'signal' | 'demolish' | 'crash';

/** O que se ouve em volta da câmera neste quadro. */
export interface Scenery {
  /** 0 = dia, 1 = noite */
  night: number;
  /** hora do dia (0..24): o sabiá canta mais cedo e no fim da tarde */
  hour: number;
  /** distância da câmera ao chão: de longe só resta o vento */
  dist: number;
  /**
   * o trem que se ouve: força (0..1), velocidade (tiles/s), esforço da locomotiva (0..1), lado (−1..1), se o jogador viaja nele
   * e se está dentro de um túnel
   */
  train: { id: number; kind: 'steam' | 'diesel'; near: number; speed: number; work: number; pan: number; aboard: boolean; tunnel: boolean } | null;
  /** passagem de nível fechada por perto (0..1) */
  crossing: number;
}

/** Quanto cada coisa soa em relação ao resto (todas as receitas saem com o pico em 1). */
const MIX = {
  wind: 0.07, leaves: 0.03, crickets: 0.035, owl: 0.05, chirp: 0.038, bemtevi: 0.055, sabia: 0.042,
  chuff: 0.62, hiss: 0.028, pump: 0.09, cocks: 0.15, motor: 0.3, turbo: 0.03, roll: 0.2, clack: 0.2, brake: 0.06, air: 0.13, couplers: 0.17,
  horn: 0.42, whistle: 0.4, bell: 0.16,
};

/** O mesmo para os botões, os avisos e as obras. */
const FX: Record<Fx, number> = {
  click: 0.07, error: 0.12, alert: 0.13, notice: 0.095, chat: 0.085, coin: 0.075, buy: 0.2, shutter: 0.22,
  rail: 0.32, road: 0.32, works: 0.3, bridge: 0.34, blast: 0.55, earth: 0.3, signal: 0.24, demolish: 0.42, crash: 0.62,
};

/** silêncio mínimo antes de cada toque (s), para um pátio cheio não virar barulheira */
const CALL_GAP: Record<HornCall, number> = { depart: 3, crossing: 6 };
/** as quatro batidas de uma volta da roda da locomotiva a vapor nunca são iguais */
const BEATS = [1, 0.74, 0.88, 0.7];
/** degraus (em semitons) das moedas: muitas entregas seguidas viram uma melodia, não um alarme */
const COINS = [0, 2, 4, 7, 4, 9, 7, 2];

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));

/** Os sons já calculados (por `sounds.worker.ts`, uma vez só). Valem para a próxima cena também. */
class Bank {
  private made = new Map<SoundName, AudioBuffer[]>();
  private last = new Map<SoundName, number>();
  private asked = false;

  static buffer(wave: Wave) {
    const b = new AudioBuffer({ length: wave[0].length, numberOfChannels: wave.length, sampleRate: SR });
    wave.forEach((d, c) => b.copyToChannel(d, c));
    return b;
  }

  private make(name: SoundName) {
    let set = this.made.get(name);
    if (!set) this.made.set(name, (set = SOUNDS[name]().map(Bank.buffer)));
    return set;
  }

  /** Manda calcular todos, fora da página. */
  prepare() {
    if (this.asked) return;
    this.asked = true;
    const worker = new Worker(new URL('./sounds.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data: { name, set } }: MessageEvent<Made>) => this.made.set(name, set.map(Bank.buffer));
    // navegador que não deixa: faz aqui mesmo, um som de cada vez, para não travar
    worker.onerror = () => {
      const rest = (Object.keys(SOUNDS) as SoundName[]).filter((n) => !this.made.has(n));
      const next = () => {
        const name = rest.shift();
        if (!name) return;
        this.make(name);
        setTimeout(next, 60);
      };
      next();
    };
  }

  /** Uma versão diferente da última que tocou. Efeito que ainda não chegou é feito na hora; o resto fica para a próxima. */
  take(name: SoundName) {
    const set = name in FX ? this.make(name) : this.made.get(name);
    if (!set) return null;
    const k = set.length < 2 ? 0 : ((this.last.get(name) ?? 0) + 1 + Math.floor(Math.random() * (set.length - 1))) % set.length;
    this.last.set(name, k);
    return set[k];
  }

  /** Um som contínuo pode esperar a vez dele na fila. */
  ready(name: SoundName) {
    return this.made.get(name)?.[0] ?? null;
  }

  /** Todos de uma vez (medições). */
  bake() {
    this.asked = true;
    for (const name of Object.keys(SOUNDS) as SoundName[]) this.make(name);
  }
}
export const bank = new Bank();

interface Shot {
  pan?: number;
  rate?: number;
  /** 0 = ao lado, 1 = longe: o ar come os agudos */
  far?: number;
  to?: AudioNode;
  /** corta o som neste tanto (s), para não atropelar o próximo */
  cut?: number;
}

/** Um som contínuo, que só existe enquanto se ouve. */
class Loop {
  private readonly gain: GainNode;
  private readonly tone: BiquadFilterNode | null = null;
  private src: AudioBufferSourceNode | null = null;
  private quiet = 0;

  constructor(private readonly ctx: BaseAudioContext, private readonly name: SoundName, to: AudioNode, cutoff?: number) {
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(to);
    if (cutoff) {
      this.tone = ctx.createBiquadFilter();
      this.tone.type = 'lowpass';
      this.tone.frequency.value = cutoff;
      this.tone.connect(this.gain);
    }
  }

  set(level: number, soft = 0.3, rate = 1, cutoff = 0) {
    const now = this.ctx.currentTime;
    if (level > 0.0004) this.quiet = 0;
    else {
      this.quiet ||= now;
      if (this.src && now - this.quiet > 2 + soft * 4) {
        this.src.stop();
        this.src.disconnect();
        this.src = null;
      }
    }
    if (!this.src) {
      const buffer = level > 0.0004 && bank.ready(this.name);
      if (!buffer) return;
      this.src = this.ctx.createBufferSource();
      this.src.buffer = buffer;
      this.src.loop = true;
      this.src.playbackRate.value = rate;
      this.src.connect(this.tone ?? this.gain);
      this.src.start(now, Math.random() * buffer.duration);
    }
    this.gain.gain.setTargetAtTime(level, now, soft);
    this.src.playbackRate.setTargetAtTime(rate, now, Math.max(0.1, soft * 2));
    if (cutoff) this.tone?.frequency.setTargetAtTime(cutoff, now, soft);
  }
}

/** A mesa: por onde tudo passa até a caixa de som. */
class Mixer {
  /** volume escolhido pelo jogador */
  readonly out: GainNode;
  /** tudo o que é do trem que se ouve: a distância e o lado mudam para o conjunto */
  readonly train: { in: GainNode; tone: BiquadFilterNode; pan: StereoPannerNode };
  /** o som batendo nas paredes do túnel */
  private readonly walls: GainNode;
  private inside = false;
  readonly loops: Record<'wind' | 'leaves' | 'crickets' | 'idle' | 'load' | 'turbo' | 'roll' | 'hiss' | 'brake', Loop>;

  constructor(readonly ctx: BaseAudioContext) {
    // só segura os picos: um compressor de verdade abaixaria o vento a cada batida do trem
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -9;
    limit.knee.value = 6;
    limit.ratio.value = 14;
    limit.attack.value = 0.002;
    limit.release.value = 0.14;
    // o navegador compensa o limite por conta própria, aumentando tudo; isto devolve o tamanho certo
    const trim = ctx.createGain();
    trim.gain.value = 0.7;
    limit.connect(trim).connect(ctx.destination);
    // abaixo disso quase nenhuma caixa toca: só gastaria o limite
    const floor = ctx.createBiquadFilter();
    floor.type = 'highpass';
    floor.frequency.value = 48;
    floor.connect(limit);
    this.out = ctx.createGain();
    this.out.connect(floor);

    const t = { in: ctx.createGain(), tone: ctx.createBiquadFilter(), pan: ctx.createStereoPanner() };
    t.tone.type = 'lowpass';
    t.tone.frequency.value = 8000;
    t.tone.Q.value = 0.3;
    t.in.connect(t.tone).connect(t.pan).connect(this.out);
    this.train = t;
    this.walls = ctx.createGain();
    this.walls.gain.value = 0;
    for (const [late, side] of [[0.037, -0.8], [0.053, 0.8], [0.071, -0.4], [0.089, 0.4]]) {
      const line = ctx.createDelay(0.2);
      line.delayTime.value = late;
      const stone = ctx.createBiquadFilter();
      stone.type = 'lowpass';
      stone.frequency.value = 2200;
      const back = ctx.createGain();
      back.gain.value = 0.68;
      const pan = ctx.createStereoPanner();
      pan.pan.value = side;
      this.walls.connect(line).connect(stone).connect(back).connect(line);
      stone.connect(pan).connect(this.out);
    }
    this.loops = {
      wind: new Loop(ctx, 'wind', this.out, 500),
      leaves: new Loop(ctx, 'leaves', this.out),
      crickets: new Loop(ctx, 'crickets', this.out),
      idle: new Loop(ctx, 'idle', t.in, 1400),
      load: new Loop(ctx, 'load', t.in, 1800),
      turbo: new Loop(ctx, 'turbo', t.in),
      roll: new Loop(ctx, 'roll', t.in, 500),
      hiss: new Loop(ctx, 'hiss', t.in),
      brake: new Loop(ctx, 'brake', t.in),
    };
  }

  /** O trem entrou no túnel ou saiu dele. Fora, as paredes nem são ligadas, para não gastar nada. */
  tunnel(on: boolean) {
    if (on === this.inside) return;
    this.inside = on;
    if (on) this.train.tone.connect(this.walls);
    else this.train.tone.disconnect(this.walls);
    this.walls.gain.value = on ? 0.28 : 0;
  }

  /** Toca um som uma vez, no instante `at` do relógio do áudio. */
  shot(name: SoundName, at: number, gain: number, { pan = 0, rate = 1, far = 0, to = this.out, cut = 0 }: Shot = {}) {
    const { ctx } = this;
    const buffer = bank.take(name);
    if (!buffer) return;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    let node: AudioNode = src;
    if (far > 0.02) {
      const air = ctx.createBiquadFilter();
      air.type = 'lowpass';
      air.Q.value = 0.3;
      air.frequency.value = 15000 * 0.055 ** Math.min(1, far);
      node = node.connect(air);
    }
    const g = ctx.createGain();
    g.gain.value = gain;
    if (cut) g.gain.setTargetAtTime(0, at + cut, 0.05);
    node = node.connect(g);
    if (pan) {
      const p = ctx.createStereoPanner();
      p.pan.value = clamp(pan, -0.8, 0.8);
      node = node.connect(p);
    }
    node.connect(to);
    src.start(at);
  }
}

export class GameAudio {
  private ctx: BaseAudioContext | null = null;
  private mix: Mixer | null = null;
  private volume = 0;
  /** último clique ou tecla que tentou ligar o som */
  private wokeAt = -Infinity;
  /** próximos instantes (no relógio do áudio) de cada som repetido; em `whistle`, o do último toque */
  private next = { bemtevi: 0, sabia: 0, chirp: 0, owl: 0, chuff: 0, clack: 0, bell: 0, pump: 0, air: 0, coin: 0, whistle: -Infinity };
  private beat = 0;
  private coins = 0;
  /** esforço da locomotiva, amaciado: em curva e rampa ela puxa e solta a toda hora */
  private pull = 0;
  private heardAt = 0;
  /** o trem que se ouvia no quadro passado: parado há quanto tempo (−1 = andando) e quanto vem freando */
  private heard = { id: -1, speed: 0, rest: 0, slowing: 0 };

  constructor() {
    for (const ev of ['pointerdown', 'keydown'] as const) window.addEventListener(ev, this.unlock);
    document.addEventListener('visibilitychange', this.onHide);
  }

  /** 0 = sem som. */
  setVolume(v: number) {
    this.volume = v;
    // o jogador já mexeu na página (ligou o som pelo menu ou pela tecla): não precisa esperar outro clique
    if (v && navigator.userActivation?.hasBeenActive) this.unlock();
    if (this.ctx && this.mix) this.mix.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
    this.onHide();
  }

  private unlock = () => {
    if (!this.volume) return;
    this.wokeAt = performance.now();
    if (this.ctx) {
      // nem todo toque ou tecla vale como permissão para o navegador: tenta de novo no próximo
      if (this.ctx.state !== 'running') void (this.ctx as AudioContext).resume();
      return;
    }
    try {
      this.attach(new AudioContext());
    } catch {
      return;
    }
  };

  /** Monta a mesa num contexto de áudio (as medições usam um que não toca). */
  attach(ctx: BaseAudioContext) {
    this.ctx = ctx;
    this.mix = new Mixer(ctx);
    this.mix.out.gain.value = this.volume;
    bank.prepare();
  }

  /** Aba escondida ou som desligado: nada fica calculando. */
  private onHide = () => {
    const ctx = this.ctx as AudioContext | null;
    if (!ctx) return;
    if (document.hidden || !this.volume) void ctx.suspend();
    else void ctx.resume();
  };

  private get live() {
    return this.volume > 0 && this.ctx?.state === 'running' ? this.mix : null;
  }

  play(kind: Fx, gain = 1) {
    // o clique que destrava o áudio também tem direito a som
    const m = this.volume > 0 ? this.mix : null;
    if (!m || !this.ctx || gain < 0.02) return;
    // parado, o áudio guardaria tudo para tocar de uma vez quando voltasse
    if (this.ctx.state !== 'running' && performance.now() - this.wokeAt > 500) return;
    const at = this.ctx.currentTime + 0.005;
    let rate = rnd(0.97, 1.03);
    if (kind === 'coin') {
      if (at < this.next.coin) return;
      this.next.coin = at + 0.25;
      rate = 2 ** (COINS[this.coins++ % COINS.length] / 12);
    }
    m.shot(kind, at, FX[kind] * gain, { rate, far: kind === 'crash' ? 0.7 * (1 - gain) : 0 });
  }

  /** Um trem buzinou: `near` = 0..1; `voice` = 0..1, o tom dele, sempre o mesmo. */
  whistle({ call, kind, near, pan, voice }: { call: HornCall; kind: 'steam' | 'diesel'; near: number; pan: number; voice: number }) {
    const m = this.live;
    if (!m || near < 0.03) return;
    const now = this.ctx!.currentTime;
    if (now < this.next.whistle + CALL_GAP[call]) return;
    this.next.whistle = now;
    const steam = kind === 'steam';
    const name = steam ? (call === 'depart' ? 'whistleDepart' : 'whistleCrossing') : call === 'depart' ? 'hornDepart' : 'hornCrossing';
    m.shot(name, now + 0.01, (steam ? MIX.whistle : MIX.horn) * near, { pan: pan * 0.8, far: (1 - near) * 0.8, rate: 0.93 + voice * 0.14 });
  }

  /** Uma vez por quadro. */
  update(v: Scenery) {
    if (this.volume) bank.prepare();
    const m = this.live;
    if (!m) return;
    const now = this.ctx!.currentTime;
    this.nature(m, v, now);
    this.railway(m, v.train && v.train.near > 0.02 ? v.train : null, now);
    if (v.crossing > 0.02 && this.next.bell < now) {
      m.shot('bell', now + 0.06, MIX.bell * v.crossing * rnd(0.9, 1), { far: (1 - v.crossing) * 0.7 });
      this.next.bell = now + 0.42;
    }
  }

  /** Vento, folhas e bichos. */
  private nature(m: Mixer, v: Scenery, now: number) {
    const { wind, leaves, crickets } = m.loops;
    const n = this.next;
    const low = clamp(1 - v.dist / 90);
    const gust = 0.6 + 0.4 * Math.sin(now * 0.23) * Math.sin(now * 0.71 + 2);
    wind.set(MIX.wind * gust * (0.5 + Math.min(1, v.dist / 160)), 0.5, 1, 420 + gust * 420);
    leaves.set(MIX.leaves * low * gust * gust, 0.6);
    crickets.set(MIX.crickets * clamp((v.night - 0.4) / 0.5) * (0.25 + low * 0.75), 1.2);

    /** toca um bicho se já passou da hora dele e marca a próxima vez; de cada vez, noutro canto e a outra distância */
    const call = (name: 'bemtevi' | 'sabia' | 'chirp' | 'owl', awake: boolean, every: readonly [number, number]) => {
      if (n[name] > now) return;
      const first = !n[name];
      n[name] = now + rnd(...every) * (first ? 0.4 : 1);
      if (first || !awake || low < 0.1) return;
      const far = rnd(0.15, 0.8);
      m.shot(name, now + 0.06, MIX[name] * low * (1.1 - far * 0.8), { pan: rnd(-0.75, 0.75), far: far * 0.6, rate: rnd(0.96, 1.04) });
    };
    const day = v.night < 0.35;
    // de manhãzinha e no fim da tarde o sabiá quase não para
    const golden = (v.hour > 4.5 && v.hour < 8.5) || (v.hour > 16.5 && v.hour < 19.5);
    call('chirp', day, [3, 8]);
    call('bemtevi', day, [14, 34]);
    call('sabia', day, golden ? [6, 11] : [18, 40]);
    call('owl', v.night > 0.6, [16, 40]);
  }

  /** O trem que se ouve: motor ou vapor, rodas, freio, partida e chegada. */
  private railway(m: Mixer, t: Scenery['train'], now: number) {
    const { idle, load, turbo, roll, hiss, brake } = m.loops;
    const n = this.next;
    const soon = now + 0.06;
    const dt = clamp(now - this.heardAt, 0.001, 0.25);
    this.heardAt = now;
    if ((t?.id ?? -1) !== this.heard.id) this.heard = { id: t?.id ?? -1, speed: t?.speed ?? 0, rest: t && t.speed < 0.05 ? 0 : -1, slowing: 0 };
    const h = this.heard;
    // o motor leva um tempo para subir e descer de giro
    this.pull += ((t?.work ?? 0) - this.pull) * (1 - Math.exp(-dt / 0.5));
    m.tunnel(!!t?.aboard && t.tunnel);
    if (!t) {
      for (const l of [idle, load, turbo, roll, hiss, brake]) l.set(0);
      return;
    }
    const { near, speed } = t;
    const work = this.pull;
    const pace = Math.min(1, speed / 2.6);
    const moving = speed > 0.05;
    const steam = t.kind === 'steam';
    const inTunnel = t.aboard && t.tunnel;

    // longe, só chega o grave; na cabine, a parede segura um pouco do agudo
    m.train.pan.pan.setTargetAtTime(clamp(t.pan * 0.7, -0.8, 0.8), now, 0.1);
    m.train.tone.frequency.setTargetAtTime(t.aboard ? 6500 : t.tunnel ? 700 : 1100 + 12500 * near ** 0.6, now, 0.15);
    const shot = (name: SoundName, at: number, gain: number, o: Shot = {}) => m.shot(name, at, gain * near, { ...o, to: m.train.in });

    h.slowing += (Math.max(0, (h.speed - speed) / dt) - h.slowing) * Math.min(1, dt * 5);
    h.speed = speed;
    if (moving && h.rest >= 0) {
      // arrancou: solta o freio (ou o vapor dos cilindros) e os engates esticam
      if (h.rest > 0.8) {
        shot(steam ? 'cocks' : 'air', soon, steam ? MIX.cocks : MIX.air);
        shot('couplers', soon + 0.12, MIX.couplers);
      }
      h.rest = -1;
    } else if (!moving) {
      if (h.rest < 0) {
        h.rest = 0;
        if (n.air < now) {
          shot('air', soon + 0.1, MIX.air * 0.8, { rate: 0.95 });
          n.air = now + 3;
        }
      }
      h.rest += dt;
    }

    // parado ele continua ligado, em marcha lenta; puxando, passa para a volta de força total
    const effort = steam ? 0 : clamp(work * 0.78 + pace * 0.22);
    const power = steam ? 0 : MIX.motor * near * (0.62 + effort * 0.38);
    idle.set(power * Math.cos((effort * Math.PI) / 2), 0.35, 0.92 + effort * 0.55, 900 + effort * 1500);
    load.set(power * Math.sin((effort * Math.PI) / 2), 0.35, 0.72 + effort * 0.45, 900 + effort * 3200);
    turbo.set(steam ? 0 : MIX.turbo * near * effort * effort, 0.6, 0.75 + effort * 0.4);
    hiss.set(steam ? MIX.hiss * near * (moving ? 0.5 : 1) : 0, 0.4);
    // o ronco das rodas é o que mais se ouve a bordo
    roll.set(MIX.roll * near * pace * (t.aboard ? (inTunnel ? 1.25 : 0.9) : 0.55), 0.3, 0.8 + pace * 0.35, 260 + pace * 1700);
    // o freio só canta no fim da parada, quando o trem já vai devagar
    const slow = clamp((speed - 0.06) / 0.25) * clamp((1.5 - speed) / 0.8);
    brake.set(MIX.brake * near * slow * clamp((h.slowing - 0.25) / 0.5) * clamp((0.3 - t.work) / 0.15), 0.12, 0.9 + clamp(speed / 1.5) * 0.12);

    if (steam && !moving && n.pump < now) {
      // a bomba de ar vai e volta: um golpe mais grave, outro mais agudo
      shot('pump', soon, MIX.pump, { rate: this.beat++ % 2 ? 1.08 : 0.94 });
      n.pump = now + (this.beat % 2 ? 0.46 : 0.62);
    }
    if (moving && steam && n.chuff < soon) {
      // puxando, os golpes batem firme e claros; no embalo ficam surdos e mal se ouvem
      const at = Math.max(now + 0.01, n.chuff);
      const gap = 1 / (1.1 + speed * 1.9);
      shot('chuff', at, MIX.chuff * (0.26 + 0.74 * work) * BEATS[this.beat++ % 4] * rnd(0.94, 1.04), { rate: 0.92 + pace * 0.22 + rnd(-0.02, 0.02), far: (1 - work) * 0.5, cut: gap * 0.72 });
      n.chuff = at + gap;
    }
    if (moving && n.clack < soon) {
      // a traseira de um vagão e a dianteira do seguinte: "ta-tac, ta-tac"
      const at = Math.max(now + 0.01, n.clack);
      const gap = clamp(0.15 / speed, 0.05, 0.16);
      const level = MIX.clack * (0.55 + pace * 0.45);
      for (const [d, k] of [[0, 0.75], [1, 1], [2.7, 0.65], [3.7, 0.85]]) shot('clack', at + d * gap, level * k * rnd(0.85, 1), { rate: rnd(0.96, 1.04) });
      n.clack = at + 1 / (0.2 + speed * 0.9);
    }
  }

  dispose() {
    for (const ev of ['pointerdown', 'keydown'] as const) window.removeEventListener(ev, this.unlock);
    document.removeEventListener('visibilitychange', this.onHide);
    void (this.ctx as AudioContext | null)?.close();
    this.ctx = null;
    this.mix = null;
  }
}
