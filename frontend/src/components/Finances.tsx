import { CARGO, type CargoId } from '@engine/economy/cargo';
import { cashOf, INVESTMENT, profitOf, YEAR, type Book, type Entry } from '@engine/world/company';
import { BusFront, ChevronDown, TrainFront, TrendingDown, TrendingUp, Truck } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { say } from '../device';
import { fmtInt, fmtMoney, fmtMoneyShort } from '../format';
import type { FinanceData, VehicleRowData } from '../types';
import { FLEET_TABS, fleetKind, type FleetKind } from './Directory';
import { Modal } from './Window';

export interface FinancesProps {
  data: FinanceData;
  fleet: readonly VehicleRowData[];
  money: number;
  /** lucro médio por mês (null = cedo para dizer) */
  monthly: number | null;
  /** ritmo do calendário deste mundo: os meses das contas não o acompanham */
  calendar: number;
  onSelect: (key: string) => void;
  onClose: () => void;
}

/** Os três blocos da janela de finanças do OpenTTD. O lucro sai dos dois primeiros: investir não é perder. */
const SECTIONS: { title: string; hint: string; rows: [Entry, string][]; total?: string; of?: (b: Book) => number }[] = [
  {
    title: 'Receita',
    hint: 'Fretes e passagens de cada entrega',
    rows: [
      ['trains', 'Trens'],
      ['road', 'Ônibus e caminhões'],
    ],
  },
  {
    title: 'Custo de rodar',
    hint: 'Pessoal, combustível e conservação de cada dia fora do depósito, com ou sem carga',
    rows: [
      ['trainUpkeep', 'Trens'],
      ['roadUpkeep', 'Ônibus e caminhões'],
      ['service', 'Revisões'],
    ],
    total: 'Lucro',
    of: profitOf,
  },
  {
    title: 'Investimento',
    hint: 'O que se gasta para crescer: não conta como prejuízo',
    rows: [
      ['works', 'Obras e demolições'],
      ['bought', 'Compra de veículos'],
      ['sold', 'Venda de veículos'],
      ['town', 'Campanhas nas cidades'],
    ],
    total: 'O que mudou no caixa',
    of: cashOf,
  },
];

const add = (books: readonly Book[], of: (b: Book) => number) => books.reduce((n, b) => n + of(b), 0);
const tone = (v: number) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
const Money = ({ v }: { v: number }) => (v ? <>{fmtMoney(v)}</> : <span className="muted">–</span>);

/** As contas em colunas, como no OpenTTD: este mês, o último ano e o ano antes dele. */
function Statement({ books }: { books: readonly Book[] }) {
  const columns = [
    { label: 'Este mês', of: books.slice(-1) },
    { label: '12 meses', of: books.slice(-YEAR) },
    // só depois de haver o que comparar
    ...(books.length > YEAR ? [{ label: `${Math.min(YEAR, books.length - YEAR)} meses antes`.replace(/^1 meses/, '1 mês'), of: books.slice(-2 * YEAR, -YEAR) }] : []),
  ];
  return (
    <table className="fin-table">
      <thead>
        <tr>
          <th aria-label="Conta" />
          {columns.map((c) => <th key={c.label} scope="col" className="num">{c.label}</th>)}
        </tr>
      </thead>
      {SECTIONS.map((s) => (
        <tbody key={s.title}>
          <tr className="fin-title" title={s.hint}><th colSpan={columns.length + 1} scope="colgroup">{s.title}</th></tr>
          {s.rows.map(([k, label]) => (
            <tr key={k}>
              <th scope="row">{label}</th>
              {columns.map((c) => <td key={c.label} className="num"><Money v={add(c.of, (b) => b[k])} /></td>)}
            </tr>
          ))}
          {s.of && (
            <tr className="fin-total">
              <th scope="row">{s.total}</th>
              {columns.map((c) => {
                const v = add(c.of, s.of!);
                return <td key={c.label} className={`num ${tone(v)}`}><Money v={v} /></td>;
              })}
            </tr>
          )}
        </tbody>
      ))}
    </table>
  );
}

const income = (b: Book) => b.trains + b.road;
const costs = (b: Book) => b.trainUpkeep + b.roadUpkeep + b.service;
const monthName = (ago: number) => (ago ? (ago === 1 ? 'Mês passado' : `Há ${ago} meses`) : 'Este mês, até agora');

/** Cada mês: a receita para cima, o custo para baixo e um traço no lucro. O último é o mês que ainda corre. */
function Months({ books }: { books: readonly Book[] }) {
  const [at, setAt] = useState<number | null>(null);
  const top = Math.max(1, ...books.map(income));
  const low = Math.min(0, ...books.map(costs));
  const span = top - low;
  const pct = (v: number) => `${(v / span) * 100}%`;
  // poucos meses ainda: as colunas não se esticam pela largura toda
  const slots = Math.max(YEAR, books.length);
  const blank = slots - books.length;
  const k = at !== null && at < books.length ? at : books.length - 1;
  const b = books[k];
  return (
    <figure className="fin-chart">
      <figcaption>
        <b>Mês a mês</b>
        <span><i className="in" />Receita</span>
        <span><i className="out" />Custo</span>
        <span><i className="net" />Lucro</span>
      </figcaption>
      <div className="fin-plot" onPointerLeave={() => setAt(null)}>
        <span className="fin-max">{books.some(income) && fmtMoneyShort(top).replace('+', '')}</span>
        <div className="fin-bars" style={{ gridTemplateColumns: `repeat(${slots}, 1fr)` }}>
          <i className="fin-zero" style={{ top: pct(top) }} />
          {books.map((m, n) => {
            const net = profitOf(m);
            return (
              <div
                key={books.length - n}
                className={n === k && at !== null ? 'on' : ''}
                style={n ? undefined : { gridColumnStart: blank + 1 }}
                onPointerEnter={() => setAt(n)}
                role="img"
                aria-label={`${monthName(books.length - 1 - n)}: receita ${fmtMoney(income(m))}, custo ${fmtMoney(-costs(m))}, lucro ${fmtMoney(net)}`}
              >
                <i className="in" style={{ top: pct(top - income(m)), height: pct(income(m)) }} />
                <i className="out" style={{ top: pct(top), height: pct(-costs(m)) }} />
                <i className="net" style={{ top: pct(top - net) }} />
              </div>
            );
          })}
        </div>
      </div>
      <p className="fin-read">
        <b>{monthName(books.length - 1 - k)}</b>
        <span>{fmtMoney(income(b))}</span>
        <span>{fmtMoney(costs(b))}</span>
        <b className={tone(profitOf(b))}>{fmtMoney(profitOf(b))}</b>
      </p>
    </figure>
  );
}

const SHOWN = 5;

/** De que cargas veio a receita do último ano. */
function Cargoes({ books }: { books: readonly Book[] }) {
  const sum: Partial<Record<CargoId, number>> = {};
  for (const b of books.slice(-YEAR)) for (const [c, v] of Object.entries(b.cargo) as [CargoId, number][]) sum[c] = (sum[c] ?? 0) + v;
  const all = (Object.entries(sum) as [CargoId, number][]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  if (!all.length) return null;
  const whole = all.reduce((n, [, v]) => n + v, 0);
  // um resto de uma carga só não ganha nada com o nome "outras"
  const cut = all.length > SHOWN + 1 ? SHOWN : all.length;
  const rest = all.slice(cut);
  const rows = all.slice(0, cut).map(([c, v]) => ({ name: CARGO[c].name, color: CARGO[c].css, v }));
  if (rest.length) rows.push({ name: `Outras ${rest.length}`, color: 'var(--muted)', v: rest.reduce((n, [, v]) => n + v, 0) });
  const best = Math.max(...rows.map((r) => r.v));
  return (
    <section className="fin-cargo">
      <h3>De onde vem o dinheiro <small>12 meses</small></h3>
      {rows.map((r) => (
        <div key={r.name}>
          <span><i className="cargo-dot" style={{ background: r.color }} />{r.name}</span>
          <i><em style={{ width: `${(r.v / best) * 100}%`, background: r.color }} /></i>
          <b>{fmtMoney(r.v)}</b>
          <small>{Math.round((r.v / whole) * 100)}%</small>
        </div>
      ))}
    </section>
  );
}

/** A resposta em uma frase: está dando lucro ou prejuízo, e por que o caixa anda diferente disso. */
function Verdict({ books, money, monthly }: { books: readonly Book[]; money: number; monthly: number | null }) {
  if (monthly === null)
    return (
      <div className="fin-verdict">
        <div>
          <h3>Esperando a primeira entrega</h3>
          <p>Todo veículo gasta um pouco para rodar e só recebe quando entrega. Depois disso, aqui aparece se suas linhas dão lucro ou prejuízo.</p>
        </div>
      </div>
    );
  const year = books.slice(-YEAR);
  const before = books.length >= 2 * YEAR ? add(books.slice(-2 * YEAR, -YEAR), profitOf) : 0;
  const profit = add(year, profitOf);
  const cash = add(year, cashOf);
  const spent = -add(year, (b) => INVESTMENT.reduce((n, k) => n + b[k], 0));
  const left = monthly < 0 && money > 0 ? Math.floor(money / -monthly) : null;
  const notes: ReactNode[] = [];
  if (monthly < 0) {
    notes.push('Os veículos gastam mais do que recebem. Veja na aba Veículos quais são.');
    if (left === null) notes.push('O caixa já está no vermelho.');
    else if (left < 60) notes.push(`Nesse ritmo, o caixa acaba em ${left < 1 ? 'menos de um mês' : `uns ${left} ${left === 1 ? 'mês' : 'meses'}`}.`);
  } else if (cash < 0 && spent > 0) notes.push(`O caixa caiu ${fmtMoney(-cash)} no período só porque você investiu ${fmtMoney(spent)} em obras e veículos.`);
  if (profit > 0 && before > 0) {
    const change = Math.round((profit / before - 1) * 100);
    if (change) notes.push(`${Math.abs(change)}% ${change > 0 ? 'a mais' : 'a menos'} que nos 12 meses antes.`);
  }
  const months = year.length;
  return (
    <div className={`fin-verdict ${monthly < 0 ? 'loss' : 'gain'}`}>
      {monthly < 0 ? <TrendingDown size={34} /> : <TrendingUp size={34} />}
      <div>
        <h3>{monthly < 0 ? 'Suas linhas estão dando prejuízo' : 'Suas linhas estão dando lucro'}</h3>
        <strong>{fmtMoney(monthly)} <small>por mês, em média{months > 1 && ` nos últimos ${months} meses`}</small></strong>
        {notes.length > 0 && <p>{notes.join(' ')}</p>}
      </div>
    </div>
  );
}

type Period = 'month' | 'year' | 'total';
const PERIODS: { id: Period; label: string }[] = [
  { id: 'month', label: 'Este mês' },
  { id: 'year', label: '12 meses' },
  { id: 'total', label: 'Desde a compra' },
];
type Sort = 'name' | 'income' | 'costs' | 'net' | 'paid';
const VEHICLE_COLUMNS: { id: Sort; label: string; hint: string }[] = [
  { id: 'income', label: 'Recebeu', hint: 'Fretes e passagens das entregas dele' },
  { id: 'costs', label: 'Gastou', hint: 'O custo de cada dia rodando, com ou sem carga, e as revisões' },
  { id: 'net', label: 'Saldo', hint: 'O que sobrou: recebeu menos gastou' },
  { id: 'paid', label: 'Já se pagou', hint: 'Quanto do preço ele já devolveu desde a compra' },
];
const ICONS = { train: TrainFront, bus: BusFront, truck: Truck };

function Vehicles({ data, fleet, onSelect }: Pick<FinancesProps, 'data' | 'fleet' | 'onSelect'>) {
  // o pior primeiro: é ele que se veio procurar
  const [sort, setSort] = useState<{ by: Sort; up: boolean }>({ by: 'net', up: true });
  const [period, setPeriod] = useState<Period>('year');
  const [kind, setKind] = useState<FleetKind>(fleet.some((v) => v.type === 'train') || !fleet.length ? 'rail' : 'road');
  const losing = (v: VehicleRowData) => v.year < 0 && !data.vehicles[v.key]?.fresh;
  const rows = fleet
    .filter((v) => fleetKind(v) === kind)
    .map((v) => {
      const more = data.vehicles[v.key];
      const net = period === 'total' ? v.profit : v[period];
      const spent = more.costs[period];
      return { ...v, ...more, net, income: net + spent, costs: -spent };
    });
  rows.sort((a, b) => {
    const d = sort.by === 'name' ? a.name.localeCompare(b.name, 'pt-BR', { numeric: true }) : a[sort.by] - b[sort.by];
    return (sort.up ? d : -d) || a.id - b.id;
  });
  const sum = (k: 'income' | 'costs' | 'net') => rows.reduce((n, r) => n + r[k], 0);
  const bad = rows.filter(losing).length;
  const [one, many] = kind === 'rail' ? ['trem', 'trens'] : ['veículo', 'veículos'];
  const span = Math.min(YEAR, data.books.length);
  const parked = (r: VehicleRowData) => !r.year && r.inDepot && r.stopped;
  const idle = rows.filter(parked).length;
  const fresh = rows.filter((r) => r.year <= 0 && r.fresh && !parked(r)).length;
  // na primeira vez, sempre o pior em cima (o gasto é negativo)
  const head = (id: Sort, label: string, hint?: string) => (
    <button className={sort.by === id ? 'on' : ''} title={hint} onClick={() => setSort({ by: id, up: sort.by === id ? !sort.up : true })}>
      {label}
      <ChevronDown size={13} className={sort.up ? 'up' : ''} />
    </button>
  );
  const order = (id: Sort) => (sort.by === id ? (sort.up ? 'ascending' : 'descending') : undefined);
  const bar = (
    <div className="fin-bar">
      <div className="fleet-tabs" role="tablist" aria-label="Tipo de veículo">
        {FLEET_TABS.map((t) => {
          const mine = fleet.filter((v) => fleetKind(v) === t.id);
          const red = mine.filter(losing).length;
          return (
            <button key={t.id} role="tab" aria-selected={kind === t.id} onClick={() => setKind(t.id)}>
              <span className={`kind-${t.id}`}>{t.icon}</span>
              <span>{t.label}</span>
              <em>{mine.length}</em>
              {red > 0 && <em className="alert" title="Dando prejuízo">{red}</em>}
            </button>
          );
        })}
      </div>
      {rows.length > 0 && (
        <div className="fleet-tabs" role="group" aria-label="Período das contas">
          {PERIODS.map((p) => <button key={p.id} aria-pressed={period === p.id} onClick={() => setPeriod(p.id)}>{p.label}</button>)}
        </div>
      )}
    </div>
  );
  if (!rows.length)
    return (
      <>
        {bar}
        <p className="fin-empty">{say(FLEET_TABS.find((t) => t.id === kind)!.empty)}</p>
      </>
    );
  return (
    <>
      {bar}
      <p className="fin-lead">
        {bad > 0 && <b className="neg">{bad === 1 ? `Um ${one} deu` : `${bad} ${many} deram`} prejuízo nos últimos {span} meses. </b>}
        {!bad && fresh < rows.length && <b className="pos">Nenhum {one} está dando prejuízo. </b>}
        {idle > 0 && `${idle === 1 ? 'Um está guardado' : `${idle} estão guardados`}, sem render nada. `}
        {fresh > 0 && `${fresh === rows.length ? 'Ainda' : `Sobre ${fresh === 1 ? 'um' : fresh} deles ainda`} é cedo para dizer: todo veículo gasta para rodar e só recebe quando entrega. `}
        {say('Clique num deles para abrir.')}
      </p>
      <div className="fin-scroll">
        <table className="fin-vehicles">
          <thead>
            <tr>
              <th scope="col" aria-sort={order('name')}>{head('name', 'Veículo')}</th>
              {VEHICLE_COLUMNS.map((c) => <th key={c.id} scope="col" className="num" aria-sort={order(c.id)}>{head(c.id, c.label, c.hint)}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const Icon = ICONS[r.type];
              const state = r.year > 0 ? 'gain' : r.fresh || !r.year ? 'new' : 'loss';
              return (
                <tr key={r.key} onClick={() => onSelect(r.key)}>
                  <th scope="row">
                    <i className={`fin-dot ${state}`} title={{ gain: 'Dando lucro', loss: 'Dando prejuízo', new: 'Ainda não dá para dizer' }[state]} />
                    <Icon size={17} />
                    <span>
                      <button>{r.name}</button>
                      <small>{r.status}</small>
                    </span>
                  </th>
                  <td className="num" data-label="Recebeu"><Money v={r.income} /></td>
                  <td className="num" data-label="Gastou"><Money v={r.costs} /></td>
                  <td className={`num net ${tone(r.net)}`}><Money v={r.net} /></td>
                  <td className="num fin-paid" data-label="Já se pagou" title={r.paid >= 1 ? 'Já devolveu o que custou' : undefined}>
                    <i><em className={r.paid >= 1 ? 'full' : ''} style={{ width: `${Math.max(0, Math.min(1, r.paid)) * 100}%` }} /></i>
                    {r.paid >= 1 ? 'Sim' : `${fmtInt(Math.max(0, Math.floor(r.paid * 100)))}%`}
                  </td>
                </tr>
              );
            })}
          </tbody>
          {rows.length > 1 && (
            <tfoot>
              <tr>
                <th scope="row">Total dos {rows.length} {many}</th>
                <td className="num" data-label="Recebeu"><Money v={sum('income')} /></td>
                <td className="num" data-label="Gastou"><Money v={sum('costs')} /></td>
                <td className={`num net ${tone(sum('net'))}`}><Money v={sum('net')} /></td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {period === 'total' && rows.some((r) => r.old) && (
        <p className="fin-foot">Dos veículos que já rodavam antes de o jogo separar recebido e gasto, o que é antigo aparece em “Recebeu” já descontado.</p>
      )}
    </>
  );
}

/** Se a companhia está ganhando ou perdendo dinheiro, com o quê, e que veículos puxam para baixo. */
export function Finances({ data, fleet, money, monthly, calendar, onSelect, onClose }: FinancesProps) {
  const [tab, setTab] = useState<'summary' | 'vehicles'>('summary');
  const { books } = data;
  const bad = fleet.filter((v) => v.year < 0 && !data.vehicles[v.key]?.fresh).length;
  return (
    <Modal title="Finanças" className="finances" onClose={onClose}>
      <div className="seg fin-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'summary'} className={tab === 'summary' ? 'active' : ''} onClick={() => setTab('summary')}>Resumo</button>
        <button role="tab" aria-selected={tab === 'vehicles'} className={tab === 'vehicles' ? 'active' : ''} onClick={() => setTab('vehicles')}>
          Veículos
          {bad > 0 && <em title="Dando prejuízo">{bad}</em>}
        </button>
      </div>
      {tab === 'vehicles' ? (
        <Vehicles data={data} fleet={fleet} onSelect={onSelect} />
      ) : (
        <div className="fin-scroll">
          <div className="fin-top">
            <Verdict books={books} money={money} monthly={monthly} />
            <dl>
              <div><dt>Em caixa</dt><dd className={money < 0 ? 'neg' : ''}>{fmtMoney(money)}</dd></div>
              <div title="Quanto entraria se todos os veículos fossem vendidos hoje"><dt>A frota vale</dt><dd>{fmtMoney(data.fleet)}</dd></div>
              <div title="Pessoal, combustível e conservação dos veículos que estão na rua agora, com ou sem carga"><dt>Custo fixo por mês</dt><dd>{fmtMoney(data.fixed)}</dd></div>
            </dl>
          </div>
          <div className="fin-cols">
            <Statement books={books} />
            {/* sem entrega nenhuma, o gráfico seria só uma barra vermelha enorme de uns trocados */}
            {monthly !== null && (
              <div>
                <Months books={books} />
                <Cargoes books={books} />
              </div>
            )}
          </div>
          {calendar !== 1 && <p className="fin-foot">Aqui um mês são 30 dias de trabalho dos veículos: o calendário deste mundo anda em outro ritmo.</p>}
        </div>
      )}
    </Modal>
  );
}
