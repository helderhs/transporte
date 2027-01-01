import { BusFront, ChevronDown, ChevronUp, Package, Search, TrainFront, TrendingDown, TrendingUp, Trophy, Video, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { say } from '../device';
import { fmtAgo, fmtDay, fmtEta, fmtHour, fmtInt, fmtMoney, ratingColor } from '../format';
import type { CompanyRowData, GameUIState, ListTab, PlaceKind, VehicleRowData } from '../types';
import { ConsistStrip } from './ConsistStrip';
import { StationIcon } from './icons';
import { keep } from './keep';
import { useForm, useSheet } from './Sheet';

/** `companies` só aparece num mundo de vários jogadores */
const TABS: { id: ListTab; label: string }[] = [
  { id: 'fleet', label: 'Frota' },
  { id: 'stations', label: 'Estações' },
  { id: 'towns', label: 'Cidades' },
  { id: 'industries', label: 'Indústrias' },
  { id: 'companies', label: 'Jogadores' },
];

/** Com poucos itens a busca só ocuparia espaço. */
const SEARCH_FROM = 9;
const TONE_ORDER = { bad: 0, warn: 1, idle: 2, ok: 3 };
const byText = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' }).compare;
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

interface Column<T> {
  label: string;
  /** no lugar do nome, onde ele tomaria o espaço da lista */
  icon?: ReactNode;
  num?: boolean;
  get: (r: T) => string | number;
}


interface ListProps<T> {
  rows: T[];
  columns: Column<T>[];
  /** classe da grade de colunas */
  grid: string;
  empty: string;
  /** quem fica em cima em qualquer ordem */
  first?: (r: T) => boolean;
  row: (r: T) => ReactNode;
}

/** Lista com cabeçalho que ordena e campo de busca. A primeira coluna é sempre o nome. */
function List<T extends { name: string }>({ rows, columns, grid, empty, first, row }: ListProps<T>) {
  const [sort, setSort] = useState({ col: 0, desc: false });
  const [query, setQuery] = useState('');
  const get = columns[sort.col].get;
  const wanted = plain(query);
  const shown = rows
    .filter((r) => !wanted || plain(r.name).includes(wanted))
    .sort((a, b) => {
      const x = get(a);
      const y = get(b);
      const top = first ? Number(first(b)) - Number(first(a)) : 0;
      const d = typeof x === 'number' && typeof y === 'number' ? x - y : byText(String(x), String(y));
      return top || (sort.desc ? -d : d) || byText(a.name, b.name);
    });

  if (!rows.length) return <p className="dir-empty">{say(empty)}</p>;
  return (
    <>
      {(rows.length >= SEARCH_FROM || query) && (
        <label className="dir-search">
          <Search size={15} />
          <input
            id="dir-search"
            type="search"
            placeholder="Buscar pelo nome"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && (query ? setQuery('') : e.currentTarget.blur())}
          />
        </label>
      )}
      <div className={`dir-cols ${grid}`}>
        {columns.map((c, i) => (
          <button
            key={c.label}
            className={`${c.num ? 'num' : ''} ${sort.col === i ? 'on' : ''}`}
            // números interessam do maior para o menor; nomes, de A a Z
            onClick={() => setSort({ col: i, desc: sort.col === i ? !sort.desc : !!c.num })}
            aria-label={`Ordenar por ${c.label.toLowerCase()}`}
            title={c.icon ? c.label : undefined}
          >
            {c.icon ?? c.label}
            {sort.col === i && (sort.desc ? <ChevronDown size={12} /> : <ChevronUp size={12} />)}
          </button>
        ))}
      </div>
      <div className="dir-rows">
        {shown.map(row)}
        {!shown.length && <p className="dir-empty">Nada com “{query}”.</p>}
      </div>
    </>
  );
}

/** A última vez que o jogador esteve no mundo. Só existe na tela de quem administra. */
function Seen({ c }: { c: CompanyRowData }) {
  if (c.online) return <span className="num seen now">agora</span>;
  if (!c.seen) return <span className="num seen" title="Sem registro: não entrou desde que isto passou a ser anotado">—</span>;
  return <span className="num seen" title={`${fmtDay(c.seen)}, às ${fmtHour(c.seen)}`}>{fmtAgo(c.seen)}</span>;
}

const FLEET_COLS: Column<VehicleRowData>[] = [
  { label: 'Veículo', get: (v) => v.name },
  { label: 'Situação', get: (v) => TONE_ORDER[v.tone] },
  { label: 'Lucro', num: true, get: (v) => v.year },
];

export type FleetKind = 'rail' | 'road';
export const fleetKind = (v: VehicleRowData): FleetKind => (v.type === 'train' ? 'rail' : 'road');

export const FLEET_TABS: { id: FleetKind; label: string; icon: ReactNode; empty: string }[] = [
  { id: 'rail', label: 'Trens', icon: <TrainFront size={16} />, empty: 'Nenhum trem ainda. Construa um depósito (6) para montar o primeiro.' },
  { id: 'road', label: 'Ônibus e caminhões', icon: <BusFront size={16} />, empty: 'Nenhum ainda. Construa uma garagem (9) para comprar ônibus e caminhões.' },
];

/** Quanto falta para chegar; sem previsão, a velocidade. */
function Pace({ v }: { v: VehicleRowData }) {
  if (v.eta !== null) return <em title={`Previsão de chegada. Agora a ${v.speedKmh} km/h`}>{fmtEta(v.eta)}</em>;
  return v.speedKmh > 0 ? <em>{v.speedKmh} km/h</em> : null;
}

const Profit = ({ v }: { v: VehicleRowData }) => (
  <b className={v.year > 0 ? 'pos' : v.year < 0 ? 'neg' : 'muted'} title="Lucro nos últimos 12 meses, já sem o custo dele">{fmtMoney(v.year)}</b>
);

/** Linha da frota, com o botão que leva a câmera para a cabine antes do nome (por cima da linha, que já é um botão). */
const FleetItem = keep((p: { v: VehicleRowData; selected: boolean; onSelect: (key: string) => void; onRide: (key: string) => void }) => {
  return (
    <div className="fleet-item">
      <FleetRow {...p} />
      <button className="fleet-ride" onClick={() => p.onRide(p.v.key)} title="Ver da cabine" aria-label={`Ver da cabine de ${p.v.name}`}>
        <Video size={15} />
      </button>
    </div>
  );
});

function FleetRow({ v, selected, onSelect }: { v: VehicleRowData; selected: boolean; onSelect: (key: string) => void }) {
  // de um trem misto, somar toneladas com passageiros não diria nada
  const load = !v.capacity ? 'sem vagões' : v.mixed.length ? `${Math.round((v.load / v.capacity) * 100)}% cheio` : `${fmtInt(v.load)}/${fmtInt(v.capacity)}`;
  if (fleetKind(v) === 'road')
    // um veículo só: o desenho cabe ao lado e a linha fica mais baixa
    return (
      <button className={`fleet-row road ${selected ? 'selected' : ''}`} onClick={() => onSelect(v.key)}>
        <ConsistStrip cars={v.cars} />
        <span className="fleet-top">
          <b>{v.name}</b>
          <Profit v={v} />
        </span>
        <span className={`fleet-status tone-${v.tone}`}>
          <i className="tone-dot" />
          {/* a seta deixa espaço para o nome da parada aparecer inteiro */}
          <span title={v.status}>{v.status.replace(/^Indo para /, '→ ')}</span>
          <Pace v={v} />
          <em className="fleet-load" title={v.cargoName}>{load}</em>
        </span>
      </button>
    );
  return (
    <button className={`fleet-row ${selected ? 'selected' : ''}`} onClick={() => onSelect(v.key)}>
      <span className="fleet-top">
        <b>{v.name}</b>
        <Profit v={v} />
      </span>
      <span className={`fleet-status tone-${v.tone}`}>
        <i className="tone-dot" />
        <span>{v.status}</span>
        <Pace v={v} />
      </span>
      <span className="fleet-cars">
        <ConsistStrip cars={v.cars} perRow={6} />
        <em title={v.mixed.map((c) => `${c.name}: ${fmtInt(c.load)} de ${fmtInt(c.capacity)}`).join('\n') || v.cargoName}>{load}</em>
      </span>
    </button>
  );
}

/** Onde está um veículo parado: na via, onde pode travar os outros, guardado, ou travado à espera de passagem. */
type Spot = 'out' | 'in' | 'stuck';
const LONG_WAIT = 'há 20 minutos ou mais, à espera de passagem';
/** O nome de cada botão e o resto da frase, para a dica. */
const SPOTS: Record<FleetKind, Record<Spot, [label: string, where: string]>> = {
  rail: { out: ['Parados', 'na linha'], in: ['No depósito', 'no depósito'], stuck: ['Travados', LONG_WAIT] },
  road: { out: ['Parados', 'na rua'], in: ['Na garagem', 'na garagem'], stuck: ['Travados', LONG_WAIT] },
};
const SPOT_TONE: Record<Spot, string> = { out: 'tone-warn', in: 'tone-idle', stuck: 'tone-bad' };
/** Parado só sai quando o jogador manda: carregar, passar pela revisão ou esperar um sinal não conta, a não ser que a espera não acabe. */
const spotOf = (v: VehicleRowData): Spot | null => (v.stuck ? 'stuck' : !v.stopped ? null : v.inDepot ? 'in' : 'out');

/** A lista de um tipo de veículo. Uma linha em cima, sempre à vista, diz quantos estão parados ou travados e filtra por eles. */
function FleetList({ kind, vehicles, selected, onSelect, onRide }: { kind: FleetKind; vehicles: VehicleRowData[]; selected?: string; onSelect: (key: string) => void; onRide: (key: string) => void }) {
  const [only, setOnly] = useState<Spot | null>(null);
  const spots = (['out', 'in', 'stuck'] as const).map((id) => {
    const [label, where] = SPOTS[kind][id];
    const n = vehicles.filter((v) => spotOf(v) === id).length;
    const what = id === 'stuck' ? 'travado' : 'parado';
    return { id, label, n, title: n ? `Mostrar só os ${what}s ${where}` : `Nenhum ${what} ${where}` };
  });
  // o último da lista filtrada partiu: volta a mostrar todos
  if (only && !spots.some((s) => s.id === only && s.n > 0)) setOnly(null);
  return (
    <>
      <div className="fleet-idle" role="group" aria-label="Veículos parados e travados">
        {spots.map((s) => (
          <button
            key={s.id}
            className={s.n > 0 ? SPOT_TONE[s.id] : 'tone-idle'}
            disabled={s.n === 0}
            aria-pressed={only === s.id}
            onClick={() => setOnly(only === s.id ? null : s.id)}
            title={only === s.id ? 'Voltar a mostrar todos' : s.title}
          >
            {/* o x ocupa o lugar da bolinha: o botão não muda de largura */}
            {only === s.id ? <X size={14} /> : <i className="tone-dot" />}
            {s.label}
            <b>{s.n}</b>
          </button>
        ))}
      </div>
      <List
        rows={only ? vehicles.filter((v) => spotOf(v) === only) : vehicles}
        columns={FLEET_COLS}
        grid="g-fleet"
        empty={FLEET_TABS.find((t) => t.id === kind)!.empty}
        row={(v) => <FleetItem key={v.key} v={v} selected={selected === v.key} onSelect={onSelect} onRide={onRide} />}
      />
    </>
  );
}

const STATION_ICON = { rail: <StationIcon size={16} />, bus: <BusFront size={15} />, truck: <Package size={15} /> };

export interface DirectoryProps {
  ui: GameUIState;
  onTab: (tab: ListTab | null) => void;
  /** no celular as listas são uma folha, que se guarda inteira */
  onClose: () => void;
  onSelect: (key: string) => void;
  onRide: (key: string) => void;
  onVisit: (kind: PlaceKind, id: number) => void;
  onRanking: () => void;
}

/** Listas da companhia e do mapa: frota, estações, cidades e indústrias. */
export function Directory({ ui, onTab, onClose, onSelect, onRide, onVisit, onRanking }: DirectoryProps) {
  const { directory: d, list } = ui;
  const form = useForm();
  const { ref, sheet, cover, grip } = useSheet(onClose);
  const [fleet, setFleet] = useState<FleetKind>('rail');
  // abrir um veículo pelo mapa mostra a aba dele
  const opened = ui.vehicle?.row;
  useEffect(() => {
    if (opened) setFleet(fleetKind(opened));
  }, [opened?.key]);
  const problems = ui.vehicles.filter((v) => v.tone === 'bad').length;
  const admin = !!ui.world?.admin;
  const comp = `g-comp ${admin ? 'g-seen' : ''}`;
  const count = (id: ListTab) => (id === 'fleet' ? ui.vehicles.length : d.counts[id]);

  return (
    <aside ref={ref} data-cover={cover} className={`dir panel ${sheet}`} aria-label="Listas">
      <nav className={`dir-tabs ${ui.world ? 'five' : ''}`} {...grip}>
        {TABS.filter((t) => ui.world || t.id !== 'companies').map((t) => (
          <button
            key={t.id}
            className={list === t.id ? 'active' : ''}
            aria-expanded={list === t.id}
            onClick={() => onTab(list === t.id && !form ? null : t.id)}
          >
            <span>{t.label}</span>
            {t.id === 'fleet' && problems > 0 ? <em className="alert" title="Veículos com problema">{problems}</em> : <em>{count(t.id)}</em>}
          </button>
        ))}
      </nav>

      {list === 'fleet' && (
        <>
          <div className="fleet-tabs" role="tablist" aria-label="Tipo de veículo">
            {FLEET_TABS.map((t) => {
              const rows = ui.vehicles.filter((v) => fleetKind(v) === t.id);
              const bad = rows.filter((v) => v.tone === 'bad').length;
              return (
                <button key={t.id} role="tab" aria-selected={fleet === t.id} onClick={() => setFleet(t.id)}>
                  <span className={`kind-${t.id}`}>{t.icon}</span>
                  <span>{t.label}</span>
                  <em>{rows.length}</em>
                  {bad > 0 && <em className="alert" title="Com problema">{bad}</em>}
                </button>
              );
            })}
          </div>
          <FleetList key={fleet} kind={fleet} vehicles={ui.vehicles.filter((v) => fleetKind(v) === fleet)} selected={opened?.key} onSelect={onSelect} onRide={onRide} />
        </>
      )}

      {list === 'stations' && (
        <List
          key="stations"
          rows={d.stations}
          columns={[
            { label: 'Estação', get: (s) => s.name },
            { label: 'Espera', num: true, get: (s) => s.waiting },
            { label: 'Serviço', num: true, get: (s) => s.rating ?? -1 },
          ]}
          grid="g-place"
          empty="Nenhuma estação ainda. Use Estação (5) ou Parada (8)."
          row={(s) => (
            <button key={s.id} className={`dir-row g-place ${ui.station?.id === s.id ? 'selected' : ''}`} onClick={() => onVisit('station', s.id)}>
              <span className="dir-name">
                <span className={`kind-${s.kind === 'rail' ? 'rail' : 'road'}`}>{STATION_ICON[s.kind]}</span>
                <b>{s.name}</b>
              </span>
              <span className="num">
                {s.colors.map((c) => (
                  <i key={c} className="cargo-dot" style={{ background: c }} />
                ))}
                {fmtInt(s.waiting)}
              </span>
              <span className="num">{s.rating === null ? <span className="muted">sem uso</span> : `${s.rating}%`}</span>
            </button>
          )}
        />
      )}

      {list === 'towns' && (
        <List
          key="towns"
          rows={d.towns}
          columns={[
            { label: 'Cidade', get: (t) => t.name },
            { label: 'Habitantes', num: true, get: (t) => t.population },
            { label: 'Prefeitura', num: true, get: (t) => t.rating },
          ]}
          grid="g-place"
          empty="Este mapa não tem cidades."
          row={(t) => (
            <button key={t.id} className={`dir-row g-place ${ui.town?.id === t.id ? 'selected' : ''}`} onClick={() => onVisit('town', t.id)}>
              <span className="dir-name"><b>{t.name}</b></span>
              <span className="num">{fmtInt(t.population)}</span>
              <span className="num" style={{ color: ratingColor(t.rating) }}>{t.ratingLabel}</span>
            </button>
          )}
        />
      )}

      {list === 'industries' && (
        <List
          key="industries"
          rows={d.industries}
          columns={[
            { label: 'Indústria', get: (i) => i.name },
            { label: 'Transportado', num: true, get: (i) => i.transportedPct ?? -1 },
          ]}
          grid="g-ind"
          empty="Este mapa não tem indústrias."
          row={(i) => (
            <button key={i.id} className={`dir-row g-ind ${ui.industry?.id === i.id ? 'selected' : ''}`} onClick={() => onVisit('industry', i.id)}>
              <span className="dir-name">
                <i className="cargo-dot" style={{ background: i.color }} />
                <b>{i.name}</b>
              </span>
              <span className="num ind-pct">
                {i.trend > 0 && <TrendingUp size={15} className="pos" aria-label="Produção subindo" />}
                {i.trend < 0 && <TrendingDown size={15} className="neg" aria-label="Produção caindo" />}
                {i.transportedPct === null ? <span className="muted">—</span> : `${i.transportedPct}%`}
              </span>
            </button>
          )}
        />
      )}

      {list === 'companies' && (
        <div className="dir-online">
          <i className="online-dot on" />
          <span><b>{d.companies.filter((c) => c.online).length} online</b> de {d.companies.length}</span>
          <button className="btn" onClick={onRanking} title="Ranking (J)">
            <Trophy size={16} /> Ranking
          </button>
        </div>
      )}
      {list === 'companies' && (
        <List
          key="companies"
          rows={d.companies}
          columns={[
            { label: 'Companhia', get: (c) => c.name },
            ...(admin ? [{ label: 'Última vez', num: true, get: (c: CompanyRowData) => (c.online ? Number.MAX_SAFE_INTEGER : (c.seen ?? 0)) }] : []),
            { label: 'Trens', icon: <TrainFront size={16} />, num: true, get: (c) => c.trains },
            { label: 'Ônibus e caminhões', icon: <BusFront size={16} />, num: true, get: (c) => c.road },
          ]}
          grid={comp}
          empty="Ninguém entrou neste mundo ainda."
          first={(c) => c.online}
          row={(c) => (
            <div key={c.id} className={`dir-row ${comp} ${c.online ? '' : 'away'}`}>
              <span className="dir-name">
                <i className={`online-dot ${c.online ? 'on' : ''}`} role="img" aria-label={c.online ? 'Online' : 'Fora do jogo'} title={c.online ? 'Online agora' : 'Fora do jogo'} />
                <i className="comp-color" style={{ background: c.color }} />
                <b title={c.name}>{c.name}</b>
                {c.me && <small>você</small>}
              </span>
              {admin && <Seen c={c} />}
              <span className="num">{fmtInt(c.trains)}</span>
              <span className="num">{fmtInt(c.road)}</span>
            </div>
          )}
        />
      )}
    </aside>
  );
}
