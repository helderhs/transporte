/**
 * Som do jogo, todo sintetizado na hora (nenhum arquivo de áudio). O navegador só deixa tocar depois do primeiro clique ou
 * tecla, então nada existe antes de `unlock`.
 */
export type Fx = 'click' | 'build' | 'demolish' | 'error' | 'coin' | 'notice' | 'crash' | 'shutter';

/** O que se ouve em volta da câmera neste quadro. */
export interface Scenery {
  /** 0 = dia, 1 = noite */
  night: number;
  /** distância da câmera ao chão: de longe só resta o vento */
  dist: number;
  /** trem em movimento mais perto: força (0..1), velocidade (tiles/s) e lado (−1..1) */
  train: { kind: 'steam' | 'diesel'; near: number; speed: number; pan: number } | null;
  /** passagem de nível fechada por perto (0..1) */
  crossing: number;
}

/** Quanto cada coisa soa em relação ao resto. */
const MIX = { wind: 0.1, birds: 0.042, crickets: 0.022, chuff: 0.34, clack: 0.15, diesel: 0.06, bell: 0.05, whistle: 0.15 };

/** Toques da buzina: começo e duração de cada um, em segundos. */
const CALLS = {
  /** partida: curto e longo */
  depart: [[0, 0.16], [0.34, 0.5]],
  /** passagem de nível: longo, curto e longo */
  crossing: [[0, 0.5], [0.72, 0.16], [1.06, 0.75]],
} as const;
export type HornCall = keyof typeof CALLS;

/** silêncio mínimo antes de cada toque (s), para um pátio cheio não virar barulheira */
const CALL_GAP: Record<HornCall, number> = { depart: 3, crossing: 6 };

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

/** Todos os sons ligados a uma saída; separado do jogo para poder ser medido num contexto offline. */
export class Synth {
  private noise: AudioBuffer;

  constructor(readonly ctx: BaseAudioContext, readonly out: AudioNode) {
    const n = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  }

  private to(pan: number) {
    if (!pan) return this.out;
    const p = this.ctx.createStereoPanner();
    p.pan.value = Math.max(-0.8, Math.min(0.8, pan));
    p.connect(this.out);
    return p;
  }

  /** Subida rápida e queda natural. */
  private env(at: number, gain: number, attack: number, decay: number) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
    return g;
  }

  tone(at: number, f0: number, f1: number, len: number, gain: number, type: OscillatorType = 'sine', pan = 0, attack = 0.004) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, at);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, at + len);
    o.connect(this.env(at, gain, attack, len)).connect(this.to(pan));
    o.start(at);
    o.stop(at + attack + len + 0.02);
  }

  /** Sopro ou batida: ruído filtrado. */
  puff(at: number, filter: BiquadFilterType, f0: number, f1: number, len: number, gain: number, q = 0.8, pan = 0, attack = 0.004) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    const b = this.ctx.createBiquadFilter();
    b.type = filter;
    b.Q.value = q;
    b.frequency.setValueAtTime(f0, at);
    if (f1 !== f0) b.frequency.exponentialRampToValueAtTime(f1, at + len);
    s.connect(b).connect(this.env(at, gain, attack, len)).connect(this.to(pan));
    s.start(at, Math.random() * 1.4, attack + len + 0.05);
  }

  /** Ruído contínuo (vento). */
  wind() {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    const low = this.ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 380;
    const g = this.ctx.createGain();
    g.gain.value = 0;
    s.connect(low).connect(g).connect(this.out);
    s.start();
    return { low, gain: g.gain };
  }

  /** Motor diesel: dois tons graves, abafados. */
  diesel() {
    const low = this.ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 260;
    const g = this.ctx.createGain();
    g.gain.value = 0;
    const pan = this.ctx.createStereoPanner();
    low.connect(g).connect(pan).connect(this.out);
    const osc = [1, 2.02].map((k) => {
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = 46 * k;
      o.connect(low);
      o.start();
      return { o, k };
    });
    return { gain: g.gain, pan: pan.pan, pitch: (f: number, at: number) => osc.forEach(({ o, k }) => o.frequency.setTargetAtTime(f * k, at, 0.25)) };
  }

  fx(kind: Fx, at: number, gain = 1) {
    switch (kind) {
      case 'click':
        this.tone(at, 1500, 1050, 0.03, 0.035 * gain, 'triangle', 0, 0.002);
        break;
      case 'build':
        for (const [d, k] of [[0, 1], [0.1, 0.7]]) {
          this.tone(at + d, 190, 80, 0.11, 0.2 * k * gain);
          this.puff(at + d, 'bandpass', 2100, 1500, 0.04, 0.12 * k * gain, 1.5);
        }
        break;
      case 'demolish':
        this.puff(at, 'lowpass', 1500, 180, 0.42, 0.3 * gain);
        this.tone(at, 110, 45, 0.26, 0.22 * gain);
        for (let k = 0; k < 4; k++) this.puff(at + 0.07 + k * rnd(0.05, 0.08), 'bandpass', rnd(700, 1800), 500, 0.05, 0.08 * gain, 2);
        break;
      case 'error':
        this.tone(at, 233, 226, 0.1, 0.075 * gain, 'triangle');
        this.tone(at + 0.12, 185, 176, 0.17, 0.075 * gain, 'triangle');
        break;
      case 'coin':
        this.tone(at, 1318, 1318, 0.09, 0.035 * gain);
        this.tone(at + 0.07, 1760, 1760, 0.26, 0.04 * gain);
        this.tone(at + 0.07, 3520, 3520, 0.12, 0.008 * gain);
        break;
      case 'notice':
        this.tone(at, 660, 660, 0.22, 0.05 * gain);
        this.tone(at + 0.11, 880, 880, 0.34, 0.05 * gain);
        break;
      case 'shutter':
        this.puff(at, 'highpass', 2600, 2600, 0.03, 0.12 * gain);
        this.puff(at + 0.09, 'highpass', 1900, 1900, 0.045, 0.1 * gain);
        break;
      case 'crash':
        this.puff(at, 'lowpass', 2600, 120, 1.5, 0.5 * gain, 0.6);
        this.tone(at, 90, 34, 0.7, 0.35 * gain);
        break;
    }
  }

  /** Pio curto: algumas notas que sobem e descem depressa. */
  chirp(at: number, gain: number) {
    const pan = rnd(-0.7, 0.7);
    const base = rnd(2500, 4200);
    const notes = 2 + Math.floor(rnd(0, 4));
    let t = at;
    for (let k = 0; k < notes; k++) {
      const len = rnd(0.045, 0.1);
      this.tone(t, base * rnd(0.9, 1.15), base * rnd(0.95, 1.35), len, gain * rnd(0.5, 1), 'sine', pan, 0.012);
      t += len + rnd(0.02, 0.07);
    }
  }

  cricket(at: number, gain: number, pan: number) {
    for (let k = 0; k < 3; k++) this.tone(at + k * 0.045, 4300, 4300, 0.022, gain, 'sine', pan, 0.006);
  }

  /** Um golpe de vapor da chaminé. */
  chuff(at: number, gain: number, pan: number, strong: boolean) {
    this.puff(at, 'bandpass', strong ? 820 : 980, 380, 0.13, gain * (strong ? 1 : 0.7), 0.7, pan, 0.012);
  }

  /** As rodas passando na emenda do trilho: "ta-tac". */
  clack(at: number, gain: number, pan: number) {
    for (const d of [0, 0.075]) this.puff(at + d, 'bandpass', 1500, 900, 0.028, gain, 2.5, pan, 0.002);
  }

  bell(at: number, gain: number) {
    this.tone(at, 1190, 1190, 0.32, gain, 'sine', 0, 0.002);
    this.tone(at, 2960, 2960, 0.14, gain * 0.35, 'sine', 0, 0.002);
  }

  /** Apito a vapor (acorde com sopro) ou buzina de diesel. */
  whistle(at: number, kind: 'steam' | 'diesel', gain: number, pan: number, call: HornCall = 'depart') {
    const chord = kind === 'steam' ? [587, 698, 880] : [277, 349, 415];
    const blow = (t: number, len: number) => {
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(gain, t + 0.07);
      g.gain.setValueAtTime(gain, t + len);
      g.gain.linearRampToValueAtTime(0.0001, t + len + 0.16);
      const low = this.ctx.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = kind === 'steam' ? 2400 : 1100;
      g.connect(low).connect(this.to(pan));
      for (const f of chord) {
        const o = this.ctx.createOscillator();
        o.type = kind === 'steam' ? 'triangle' : 'sawtooth';
        o.frequency.setValueAtTime(f * 0.94, t);
        o.frequency.linearRampToValueAtTime(f, t + 0.09);
        const k = this.ctx.createGain();
        k.gain.value = kind === 'steam' ? 0.5 : 0.48;
        o.connect(k).connect(g);
        o.start(t);
        o.stop(t + len + 0.2);
      }
      if (kind === 'steam') this.puff(t, 'bandpass', 2600, 2400, len + 0.1, gain * 0.35, 0.8, pan, 0.05);
    };
    for (const [t, len] of CALLS[call]) blow(at + t, len);
  }
}

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private synth: Synth | null = null;
  private windy: ReturnType<Synth['wind']> | null = null;
  private motor: ReturnType<Synth['diesel']> | null = null;
  private volume = 0;
  /** último clique ou tecla que tentou ligar o som */
  private wokeAt = -Infinity;
  /** próximos instantes (no relógio do áudio) de cada som repetido; em `whistle`, o do último toque */
  private next = { bird: 0, cricket: 0, chuff: 0, clack: 0, bell: 0, whistle: -Infinity, coin: 0 };
  private beat = 0;

  constructor() {
    for (const ev of ['pointerdown', 'keydown'] as const) window.addEventListener(ev, this.unlock);
    document.addEventListener('visibilitychange', this.onHide);
  }

  /** 0 = sem som. */
  setVolume(v: number) {
    this.volume = v;
    // o jogador já mexeu na página (ligou o som pelo menu ou pela tecla): não precisa esperar outro clique
    if (v && navigator.userActivation?.hasBeenActive) this.unlock();
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
    this.onHide();
  }

  private unlock = () => {
    if (!this.volume) return;
    this.wokeAt = performance.now();
    if (this.ctx) {
      // nem todo toque ou tecla vale como permissão para o navegador: tenta de novo no próximo
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    try {
      this.ctx = new AudioContext();
    } catch {
      return;
    }
    // segura os picos quando muita coisa toca junto
    const limit = this.ctx.createDynamicsCompressor();
    limit.connect(this.ctx.destination);
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(limit);
    this.synth = new Synth(this.ctx, this.master);
    this.windy = this.synth.wind();
    this.motor = this.synth.diesel();
  };

  /** Aba escondida ou som desligado: nada fica calculando. */
  private onHide = () => {
    if (!this.ctx) return;
    if (document.hidden || !this.volume) void this.ctx.suspend();
    else void this.ctx.resume();
  };

  private get live() {
    return this.volume > 0 && this.ctx?.state === 'running' ? this.synth : null;
  }

  play(kind: Fx, gain = 1) {
    // o clique que destrava o áudio também tem direito a som
    const s = this.volume > 0 ? this.synth : null;
    if (!s || !this.ctx || gain < 0.02) return;
    // parado, o áudio guardaria tudo para tocar de uma vez quando voltasse
    if (this.ctx.state !== 'running' && performance.now() - this.wokeAt > 500) return;
    const at = this.ctx.currentTime;
    if (kind === 'coin') {
      if (at < this.next.coin) return;
      this.next.coin = at + 0.25;
    }
    s.fx(kind, at + 0.005, gain);
  }

  /** Um trem buzinou: `near` = 0..1. */
  whistle({ call, kind, near, pan }: { call: HornCall; kind: 'steam' | 'diesel'; near: number; pan: number }) {
    const s = this.live;
    if (!s || near < 0.03) return;
    const now = this.ctx!.currentTime;
    if (now < this.next.whistle + CALL_GAP[call]) return;
    this.next.whistle = now;
    s.whistle(now + 0.01, kind, MIX.whistle * near, pan, call);
  }

  /** Uma vez por quadro. */
  update(v: Scenery) {
    const s = this.live;
    if (!s) return;
    const now = this.ctx!.currentTime;
    const soon = now + 0.06;
    const n = this.next;
    const low = Math.max(0, 1 - v.dist / 90);

    const gust = 0.6 + 0.4 * Math.sin(now * 0.23) * Math.sin(now * 0.71 + 2);
    this.windy!.gain.setTargetAtTime(MIX.wind * gust * (0.5 + Math.min(1, v.dist / 160)), now, 0.4);
    this.windy!.low.frequency.setTargetAtTime(260 + gust * 260, now, 0.6);

    if (n.bird < now) {
      if (n.bird && v.night < 0.35 && low > 0.1) s.chirp(soon, MIX.birds * low * rnd(0.4, 1));
      n.bird = now + rnd(1.2, 5);
    }
    if (n.cricket < now) {
      if (n.cricket && v.night > 0.5) s.cricket(soon, MIX.crickets * (0.25 + low * 0.75) * rnd(0.6, 1), Math.random() < 0.5 ? -0.5 : 0.45);
      n.cricket = now + rnd(0.35, 0.8);
    }

    const t = v.train;
    const running = t && t.near > 0.02 && t.speed > 0.05;
    this.motor!.gain.setTargetAtTime(running && t.kind === 'diesel' ? MIX.diesel * t.near : 0, now, 0.2);
    if (running) {
      if (t.kind === 'diesel') {
        this.motor!.pitch(40 + t.speed * 12, now);
        this.motor!.pan.setTargetAtTime(t.pan * 0.7, now, 0.1);
      } else if (n.chuff < now + 0.03) {
        // quatro golpes por volta, o primeiro mais forte
        const at = Math.max(now, n.chuff);
        s.chuff(at, MIX.chuff * t.near, t.pan, this.beat++ % 4 === 0);
        n.chuff = at + 1 / (1.6 + t.speed * 2.6);
      }
      if (n.clack < now + 0.03) {
        const at = Math.max(now, n.clack);
        s.clack(at, MIX.clack * t.near, t.pan);
        n.clack = at + 1 / (0.5 + t.speed * 0.9);
      }
    }
    if (v.crossing > 0.02 && n.bell < now) {
      s.bell(soon, MIX.bell * v.crossing);
      n.bell = now + 0.42;
    }
  }

  dispose() {
    for (const ev of ['pointerdown', 'keydown'] as const) window.removeEventListener(ev, this.unlock);
    document.removeEventListener('visibilitychange', this.onHide);
    void this.ctx?.close();
    this.ctx = null;
    this.synth = null;
  }
}
