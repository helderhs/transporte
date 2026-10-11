/** Ordens como no OpenTTD (usadas por trens e veículos rodoviários). */
export type LoadMode = 'normal' | 'full' | 'none';
export type UnloadMode = 'normal' | 'unload' | 'none';

/** Variável de uma ordem condicional. */
export type CondVar = 'always' | 'load' | 'reliability' | 'service';
export type CondCmp = 'lt' | 'ge';

export interface Order {
  /**
   * station: ir para uma estação/ponto · waypoint: passar por um ponto de passagem ·
   * depot: manutenção no depósito · jump: ordem condicional (salta para a ordem \`target\`)
   */
  kind: 'station' | 'depot' | 'waypoint' | 'jump';
  /** id da estação/ponto/depósito/ponto de passagem — ou índice da ordem (jump) */
  target: number;
  load: LoadMode;
  unload: UnloadMode;
  /** estação "via": passa direto sem parar (só para escolher o caminho) */
  via?: boolean;
  /** horário: dias parado na estação (mínimo) */
  wait?: number;
  /** horário: dias de viagem até este destino */
  travel?: number;
  // ---- condicional
  cond?: CondVar;
  cmp?: CondCmp;
  value?: number;
}

export const stationOrder = (target: number, load: LoadMode = 'normal', unload: UnloadMode = 'normal'): Order => ({
  kind: 'station',
  target,
  load,
  unload,
});

export const jumpOrder = (target: number): Order => ({ kind: 'jump', target, load: 'normal', unload: 'normal', cond: 'load', cmp: 'lt', value: 50 });

/** Quem tem ordens (trem ou veículo rodoviário). */
export interface OrderUser {
  orders: Order[];
  cur: number;
  // ---- horário (timetable)
  /** grava os tempos reais nas ordens (auto-preenchimento) */
  autofill: boolean;
  /** dias de atraso (negativo = adiantado) */
  lateness: number;
  /** dia em que começou a viagem até a ordem atual (-1 = desconhecido) */
  legStart: number;
  /** dia em que chegou à parada atual */
  arrivedAt: number;
}

/** Valores que uma ordem condicional pode consultar. */
export interface CondContext {
  loadPct: number;
  reliability: number;
  serviceDue: boolean;
}

export function evalCond(o: Order, c: CondContext): boolean {
  if (o.cond === 'always' || !o.cond) return true;
  if (o.cond === 'service') return o.cmp === 'ge' ? !c.serviceDue : c.serviceDue;
  const v = o.cond === 'load' ? c.loadPct : c.reliability;
  return o.cmp === 'ge' ? v >= (o.value ?? 0) : v < (o.value ?? 0);
}

/** Resolve ordens condicionais a partir da atual (até achar uma ordem "de verdade"). */
export function resolveJumps(v: OrderUser, c: CondContext) {
  const n = v.orders.length;
  for (let k = 0; k < n && n; k++) {
    const o = v.orders[v.cur % n];
    if (o.kind !== 'jump') return;
    v.cur = evalCond(o, c) ? Math.max(0, Math.min(n - 1, o.target)) : (v.cur + 1) % n;
  }
}

/** Avança para a próxima ordem (resolvendo saltos). */
export function nextOrder(v: OrderUser, c: CondContext) {
  if (!v.orders.length) return;
  v.cur = (v.cur + 1) % v.orders.length;
  resolveJumps(v, c);
}

const r1 = (x: number) => Math.round(x * 10) / 10;

/** Horário: chegou ao destino da ordem atual. */
export function ttArrive(v: OrderUser, day: number) {
  const o = v.orders[v.cur];
  v.arrivedAt = day;
  if (!o) return;
  // primeira viagem (saiu do depósito / mudou de ordem no meio do caminho): não conta
  if (v.legStart < 0) return;
  const travel = day - v.legStart;
  if (v.autofill) o.travel = r1(travel);
  else if (o.travel) v.lateness = r1(v.lateness + travel - o.travel);
}

/** Horário: pode partir? (espera mínima da ordem + recupera o adiantamento) */
export function ttCanDepart(v: OrderUser, day: number) {
  const o = v.orders[v.cur];
  if (!o?.wait || v.autofill) return true;
  const need = o.wait + Math.max(0, -v.lateness);
  return day - v.arrivedAt >= need;
}

/** Horário: partiu da parada atual. */
export function ttDepart(v: OrderUser, day: number) {
  const o = v.orders[v.cur];
  if (o) {
    const dwell = day - v.arrivedAt;
    if (v.autofill) o.wait = Math.max(0, Math.round(dwell));
    else if (o.wait) v.lateness = r1(v.lateness + dwell - o.wait);
  }
  v.legStart = day;
}
