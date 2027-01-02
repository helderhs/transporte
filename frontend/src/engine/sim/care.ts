import type { World } from '../world/World';

/** Abaixo desta confiabilidade o veículo pode quebrar, e cada vez mais quanto menor ela for. */
export const MAY_BREAK = 85;

/** Entre um aviso e outro, o silêncio mínimo (em milissegundos de relógio). */
const QUIET = 5 * 60 * 1000;

/** Um trem, ônibus ou caminhão: `lacksService` = passou da hora da revisão e não tem onde fazê-la. */
interface Serviced {
  lacksService(w: World, day: number): boolean;
}

/**
 * Quem passou da hora da revisão e não tem depósito (ou garagem) ao alcance. Só olha o mundo, para a tela avisar: uma quebra se
 * conserta sozinha, mas isto depende do jogador. Confere poucos veículos por vez e junta todos num aviso só, que volta apenas
 * quando aparece mais alguém.
 */
export class CareWatch {
  private lacking = new Set<string>();
  private told = new Set<string>();
  private next = 0;
  private quietUntil = -Infinity;

  has(key: string) {
    return this.lacking.has(key);
  }

  /** Ao fim de cada volta pela frota, devolve quem está sem revisão, os novos na frente. Vazio = não há o que avisar. */
  update<V extends Serviced>(w: World, day: number, now: number, fleet: readonly V[], keyOf: (v: V) => string, count = 4): string[] {
    for (const v of fleet.slice(this.next, this.next + count)) {
      const key = keyOf(v);
      if (v.lacksService(w, day)) this.lacking.add(key);
      else this.forget(key);
    }
    this.next += count;
    if (this.next < fleet.length) return [];
    this.next = 0;
    const fresh = [...this.lacking].filter((key) => !this.told.has(key));
    if (!fresh.length || now < this.quietUntil) return [];
    const all = [...fresh, ...this.told];
    this.told = new Set(all);
    this.quietUntil = now + QUIET;
    return all;
  }

  forget(key: string) {
    this.lacking.delete(key);
    this.told.delete(key);
  }

  clear() {
    this.lacking.clear();
    this.told.clear();
    this.next = 0;
    this.quietUntil = -Infinity;
  }
}
