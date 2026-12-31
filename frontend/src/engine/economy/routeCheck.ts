import type { Order } from '../sim/orders';
import { INDUSTRY, INDUSTRY_PRODUCES, type Industry } from '../world/industry';
import type { Station } from '../world/types';
import { CARGO, type CargoId, type Hold } from './cargo';
import { ACCEPT_POP, cargoRoute, type Economy } from './Economy';

/** Por que uma rota não rende: `short` cabe na situação do veículo e `help` explica o que fazer. */
export interface RouteIssue {
  cargo: CargoId;
  short: string;
  help: string;
}

export interface RouteUser {
  orders: readonly Order[];
  holds: readonly Hold[];
  train: boolean;
}

const lower = (s: string) => s.toLowerCase();

/** Os ingredientes que faltam para a indústria fazer esta carga (`null` = ela está trabalhando, ou não depende de ninguém). */
function lacking(ind: Industry, c: CargoId): string | null {
  const spec = INDUSTRY[ind.kind];
  const out = ind.out?.[c];
  // o que ela fez há pouco ainda conta: entre uma entrega e outra o estoque zera a toda hora
  if (spec.digs?.[c] || out?.made || out?.lastMade) return null;
  const missing = (spec.recipes ?? []).filter((r) => r.makes === c).map((r) => (Object.keys(r.needs) as CargoId[]).filter((n) => !((ind.stock?.[n] ?? 0) > 0)));
  if (missing.some((m) => !m.length)) return null;
  return missing.map((m) => m.map((n) => lower(CARGO[n].name)).join(' e ')).join(' ou ');
}

/**
 * Confere se o que o veículo leva tem de onde sair e para onde ir nas ordens dele. Só olha, não muda nada: é para a tela avisar.
 * `dropped` diz se alguém deixa esta carga ali para outro buscar (ordem "descarregar tudo").
 */
export function routeIssue(eco: Economy, { orders, holds, train }: RouteUser, dropped: (station: number, c: CargoId) => boolean): RouteIssue | null {
  const w = eco.w;
  const stops = orders.flatMap((o) => {
    const st = o.kind === 'station' && !o.via ? w.stations[o.target] : undefined;
    return st && !st.removed && st.tiles.length ? [{ o, st }] : [];
  });
  // com um destino só, a rota ainda está sendo feita
  if (new Set(stops.map((s) => s.st.id)).size < 2) return null;
  const stop = train ? 'estação' : 'parada';

  for (const cargo of new Set(holds.map((h) => h.cargo))) {
    const mine = holds.filter((h) => h.cargo === cargo && h.capacity > 0);
    if (!mine.length) continue;
    const empty = mine.every((h) => h.amount < 1);
    const full = mine.every((h) => h.amount >= h.capacity);
    const name = lower(CARGO[cargo].name);
    const where = (end: 'from' | 'to') => {
      const list = cargoRoute(cargo, w.settings)[end].map(lower).join(' ou ');
      return list === 'cidade' ? 'numa cidade' : `perto de: ${list}`;
    };
    const waiting = (st: Station) => (st.cargo?.[cargo]?.waiting ?? 0) >= 1 || (!eco.accepts(st, cargo) && dropped(st.id, cargo));

    const sellers = stops.filter(({ st }) => eco.supplies(st, cargo) || waiting(st));
    const loads = sellers.filter(({ o }) => o.load !== 'none');
    if (!loads.length) {
      return {
        cargo,
        short: `${empty ? 'Vazio: ' : ''}${empty ? 'não' : 'Não'} há ${name} na rota`,
        help: sellers.length
          ? `As ordens não deixam carregar ${name} em ${sellers[0].st.name}. Troque a opção de carga dessa ordem.`
          : `Nenhuma ${stop} desta rota tem ${name}. Para carregar, ponha na rota uma ${stop} ${where('from')}.`,
      };
    }

    // o que embarca num lugar precisa de outro que receba: ali mesmo não desce, e o veículo ficaria cheio para sempre
    const buyers = stops.filter(({ o, st }) => o.unload === 'unload' || eco.accepts(st, cargo));
    const open = buyers.filter(({ o }) => o.unload !== 'none');
    // na baldeação, quem deixa a carga pode pegá-la de volta ali mesmo e deixá-la de novo: não prende ninguém
    const swaps = (a: (typeof stops)[number]) => a.o.unload === 'unload' && !eco.supplies(a.st, cargo);
    const stuck = loads.find((a) => !swaps(a) && !open.some((b) => b.st !== a.st));
    if (stuck) {
      const barred = buyers.find((b) => b.st !== stuck.st);
      const min = ACCEPT_POP[cargo] ?? 0;
      const near = stops.filter((s) => s.st !== stuck.st && eco.catchment(s.st).pop > 0).sort((a, b) => eco.catchment(b.st).pop - eco.catchment(a.st).pop)[0];
      return {
        cargo,
        short: `${full ? 'Cheio: n' : 'N'}inguém recebe ${name}`,
        help: barred
          ? `As ordens não deixam descarregar ${name} em ${barred.st.name}. Troque a opção de descarga dessa ordem.`
          : min && near
            ? `A cidade só recebe ${name} onde há ${min} moradores por perto, e ${near.st.name} tem ${eco.catchment(near.st).pop}. Ponha a ${stop} mais para o centro.`
            : `O que sai de ${stuck.st.name} não tem onde descer. Para entregar ${name}, ponha na rota uma ${stop} ${where('to')}.`,
      };
    }

    // a indústria está ali, mas parada, porque ninguém leva o que ela transforma
    if (!empty) continue;
    const idle = loads.map(({ st }) => {
      if (waiting(st)) return null;
      const makers = eco.catchment(st).industries.map((id) => w.industries[id]).filter((i) => INDUSTRY_PRODUCES[i.kind].includes(cargo));
      const need = makers.map((i) => lacking(i, cargo));
      return makers.length && need.every((n) => n) ? { ind: makers[0], need: need[0]! } : null;
    });
    const first = idle[0];
    if (first && idle.every((i) => i)) {
      return {
        cargo,
        short: `Vazio: ${lower(INDUSTRY[first.ind.kind].name)} sem ${first.need}`,
        help: `${first.ind.name} não tem ${first.need} para trabalhar. Leve ${first.need} até lá, e volta a sair ${name}.`,
      };
    }
  }
  return null;
}
