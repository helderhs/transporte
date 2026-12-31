import type { World } from '../world/World';
import type { CompanyVehicle } from './CompanyVehicle';
import { jumpOrder, resolveJumps, type Order } from './orders';
import { Train } from './Train';

/** Veículo que aceita ordens (trem, ônibus ou caminhão). */
export type Orderable = Train | CompanyVehicle;

export type OrderPatch = Partial<Pick<Order, 'load' | 'unload' | 'via' | 'wait' | 'cond' | 'cmp' | 'value' | 'target'>>;

/** Edições da lista de ordens que a interface pode pedir. */
export type OrderAction =
  | { type: 'add'; kind: 'station' | 'depot' | 'waypoint'; target: number }
  | { type: 'addJump' }
  | { type: 'set'; i: number; patch: OrderPatch }
  | { type: 'remove'; i: number }
  | { type: 'move'; i: number; d: -1 | 1 }
  | { type: 'skipTo'; i: number }
  | { type: 'clear' }
  | { type: 'share'; from: Orderable }
  | { type: 'copy'; from: Orderable }
  | { type: 'unshare' }
  | { type: 'autofill'; on: boolean }
  | { type: 'resetLateness' };

/** Veículos que usam a mesma lista de ordens (compartilhar = mesmo array). */
export function sharers(all: readonly Orderable[], v: Orderable): Orderable[] {
  return all.filter((o) => o.orders === v.orders);
}

const condOf = (v: Orderable, day: number) => (v instanceof Train ? v.condCtx(day) : v.condCtx());

/**
 * Aplica uma edição e replaneja todos que compartilham a lista. Retorna false se nada mudou
 * (índice inválido, destino repetido em seguida...).
 */
export function editOrders(w: World, all: readonly Orderable[], v: Orderable, a: OrderAction, day: number): boolean {
  if (!applyEdit(all, v, a, day)) return false;
  // mexer só no horário não muda o caminho de ninguém
  if (a.type === 'autofill' || a.type === 'resetLateness') return true;
  for (const o of sharers(all, v)) {
    if (o instanceof Train) o.replan(w);
    else o.replan();
  }
  return true;
}

function applyEdit(all: readonly Orderable[], v: Orderable, a: OrderAction, day: number): boolean {
  const list = v.orders;
  switch (a.type) {
    case 'add': {
      const prev = list[list.length - 1];
      if (prev && prev.kind === a.kind && prev.target === a.target) return false;
      list.push({ kind: a.kind, target: a.target, load: 'normal', unload: 'normal' });
      if (list.length === 1) for (const o of sharers(all, v)) o.cur = 0;
      return true;
    }
    case 'addJump':
      if (!list.length) return false;
      list.push(jumpOrder(0));
      return true;
    case 'set':
      if (!list[a.i]) return false;
      Object.assign(list[a.i], a.patch);
      return true;
    case 'remove': {
      if (!list[a.i]) return false;
      list.splice(a.i, 1);
      // saltos apontam por índice: corrige
      for (const o of list) if (o.kind === 'jump' && o.target > a.i) o.target--;
      for (const o of sharers(all, v)) {
        if (a.i < o.cur) o.cur--;
        if (o.cur >= list.length) o.cur = 0;
      }
      return true;
    }
    case 'move': {
      const i = a.i;
      const j = i + a.d;
      if (!list[i] || !list[j]) return false;
      [list[i], list[j]] = [list[j], list[i]];
      const swap = (n: number) => (n === i ? j : n === j ? i : n);
      for (const o of list) if (o.kind === 'jump') o.target = swap(o.target);
      for (const o of sharers(all, v)) o.cur = swap(o.cur);
      return true;
    }
    case 'skipTo':
      if (!list[a.i]) return false;
      v.cur = a.i;
      v.legStart = -1;
      // quem está carregando parte já, com o que tem: `loadStep` vê que a ordem não é mais a daqui
      if (v instanceof Train && v.state !== 'load') v.leftStation = true;
      resolveJumps(v, condOf(v, day));
      return true;
    case 'clear':
      // compartilhadas: só este veículo fica sem (os outros mantêm a lista)
      v.orders = [];
      v.cur = 0;
      return true;
    case 'share':
    case 'copy':
      if (a.from === v) return false;
      v.orders = a.type === 'share' ? a.from.orders : a.from.orders.map((o) => ({ ...o }));
      v.cur = 0;
      v.legStart = -1;
      return true;
    case 'unshare':
      v.orders = list.map((o) => ({ ...o }));
      return true;
    case 'autofill':
      v.autofill = a.on;
      if (a.on) v.lateness = 0;
      return true;
    case 'resetLateness':
      for (const o of sharers(all, v)) o.lateness = 0;
      return true;
  }
}
