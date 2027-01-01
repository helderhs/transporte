import { ArrowRight, Building2, BusFront, Check, Copy, Factory, Hammer, Info, ListOrdered, Megaphone, Minus, Package, Pause, Play, Plus, Trash2, TrendingDown, TrendingUp, TriangleAlert, Users } from 'lucide-react';
import { Fragment, useState, type ReactNode } from 'react';
import { CARGO, type CargoGroup, type CargoId } from '@engine/economy/cargo';
import { cargoRoute } from '@engine/economy/Economy';
import { ROAD_VEHICLE_SPEC, type RoadCargo } from '@engine/sim/CompanyVehicle';
import { KMH_PER_TILE } from '@engine/sim/Train';
import { roadPrice } from '@engine/game/Game';
import type { WorldSettings } from '@engine/game/settings';
import { GROW_AT } from '@engine/world/industry';
import { AD_CAMPAIGN_COST, FUND_BUILDINGS_COST } from '@engine/world/towns';
import { fmtInt, fmtMoney, ratingColor } from '../format';
import type { CarView, CrewData, DepotPanelData, GameUIState, GrowthData, OwnerTag, PlaceKind, PlaceRef, ServiceData } from '../types';
import { ConsistStrip } from './ConsistStrip';
import { GarageIcon, StationIcon, TrainShedIcon } from './icons';
import { useArmed } from './useArmed';
import { Section, Window } from './Window';

/** Um item à venda, já com tudo o que a ficha mostra. */
interface Offer<Id extends string> {
  id: Id;
  cargo: CargoId;
  label: string;
  spec: string;
  cost: number;
  view: CarView[];
}

const roadVehicles = (rules: WorldSettings) =>
  (Object.keys(ROAD_VEHICLE_SPEC) as RoadCargo[]).map((id): Offer<RoadCargo> => {
    const s = ROAD_VEHICLE_SPEC[id];
    const speed = Math.round(s.speed * KMH_PER_TILE * rules.roadSpeed);
    return { id, cargo: s.cargo, label: s.label, spec: `${s.capacity} ${CARGO[s.cargo].unit}, até ${speed} km/h`, cost: roadPrice(rules, id), view: [{ spec: id === 'bus' ? 'bus' : 'truck', cargo: s.cargo, fill: 0.8 }] };
  });

const GROUPS: { id: CargoGroup; label: string }[] = [
  { id: 'people', label: 'Pessoas' },
  { id: 'raw', label: 'Matéria-prima' },
  { id: 'product', label: 'Produtos' },
];
/** a última prateleira aberta continua aberta na próxima garagem */
let lastGroup: CargoGroup = 'people';

export interface SidePanelsProps {
  ui: GameUIState;
  onToggleStop: (key: string) => void;
  onSelect: (key: string) => void;
  onVisit: (kind: PlaceKind, id: number) => void;
  onClose: () => void;
  onBuildTrain: (depotId: number) => void;
  onChangeTrain: (key: string) => void;
  /** `twinOf`: já vem com o nome e uma cópia das ordens deste */
  onBuyRoad: (depotId: number, cargo: RoadCargo, twinOf?: string) => void;
  /** abre o veículo para escolher por onde ele passa */
  onRoute: (key: string) => void;
  onSell: (key: string) => void;
  onAdCampaign: (townId: number) => void;
  onFundBuildings: (townId: number) => void;
}

/** Só a primeira letra maiúscula. */
const sentence = (s: string) => s[0] + s.slice(1).toLowerCase();

/** Compra: os veículos separados pelo tipo de carga, cada um com de onde sai e para onde vai o que ele leva. */
function Shop<Id extends string>({ title, offers, money, rules, onBuy }: { title: string; offers: Offer<Id>[]; money: number; rules: WorldSettings; onBuy: (id: Id) => void }) {
  const [group, setGroup] = useState(lastGroup);
  return (
    <Section title={title}>
      <div className="seg shop-tabs">
        {GROUPS.map((g) => (
          <button key={g.id} className={g.id === group ? 'active' : ''} onClick={() => setGroup((lastGroup = g.id))}>{g.label}</button>
        ))}
      </div>
      {offers.filter((o) => CARGO[o.cargo].group === group).map((o) => {
        const short = o.cost - money;
        const { from, to } = cargoRoute(o.cargo, rules);
        return (
          <button key={o.id} className="buy" disabled={short > 0} onClick={() => onBuy(o.id)} title={short > 0 ? `Faltam ${fmtMoney(short)}` : undefined}>
            <ConsistStrip cars={o.view} />
            <span className="buy-name">
              <b>{o.label}</b>
              <b>{fmtMoney(o.cost)}</b>
            </span>
            <span className="buy-spec">{o.spec}</span>
            <span className="buy-route"><i className="cargo-dot" style={{ background: CARGO[o.cargo].css }} />{sentence(`${from.join(' ou ')} → ${to.join(' ou ')}`)}</span>
          </button>
        );
      })}
    </Section>
  );
}

/** Comprar um veículo igual a outro, com a rota dele: a janela não muda, dá para clicar várias vezes. */
function CopyShop({ models, money, onBuy }: { models: DepotPanelData['models']; money: number; onBuy: (m: DepotPanelData['models'][number]) => void }) {
  const [key, setKey] = useState('');
  const m = models.find((q) => q.key === key) ?? models[0];
  return (
    <Section title="Igual a outro, com as mesmas ordens">
      <div className="copy-shop">
        <select value={m.key} onChange={(e) => setKey(e.target.value)} aria-label="Veículo a duplicar">
          {models.map((q) => <option key={q.key} value={q.key}>{q.name}{q.route && `: ${q.route}`}</option>)}
        </select>
        <button className="btn main" disabled={m.cost > money} title={m.cost > money ? `Faltam ${fmtMoney(m.cost - money)}` : undefined} onClick={() => onBuy(m)}>
          <Copy size={14} /> {fmtMoney(m.cost)}
        </button>
      </div>
    </Section>
  );
}

/** Ônibus ou caminhão guardado na garagem. */
function Parked({ v, money, onRoute, onCopy, onSell, onToggleStop }: { v: DepotPanelData['parked'][number]; money: number; onRoute: () => void; onCopy: () => void; onSell: () => void; onToggleStop: () => void }) {
  const sale = useArmed(onSell);
  return (
    <div className="shed is-road">
      <p>
        <ConsistStrip cars={v.cars} />
        <span><b>{v.name}</b><small className={v.orders ? '' : 'warn'}>{v.orders ? v.route : 'Sem rota ainda'}</small></span>
      </p>
      <div>
        <button className={`btn ${v.orders ? '' : 'main'}`} onClick={onRoute}><ListOrdered size={14} /> {v.orders ? 'Ordens' : 'Dar a rota'}</button>
        {v.orders > 0 && !sale.armed && <button className="btn" onClick={onCopy} disabled={v.cost > money} title={`Comprar outro igual, com o mesmo nome e as mesmas ordens, por ${fmtMoney(v.cost)}`}><Copy size={14} /> Duplicar</button>}
        {v.orders > 0 && !sale.armed && <button className={`btn ${v.stopped ? 'go' : ''}`} onClick={onToggleStop}>{v.stopped ? <><Play size={13} /> Partir</> : <><Pause size={13} /> Parar</>}</button>}
        <button className={`btn sell ${sale.armed ? 'armed' : ''}`} onClick={sale.press} title={`Vender por ${fmtMoney(v.value)}`} aria-label="Vender">
          <Trash2 size={14} />{sale.armed && ` Vender por ${fmtMoney(v.value)}`}
        </button>
      </div>
    </div>
  );
}

/** Garagem: comprar e cuidar de quem está guardado, uma aba para cada. */
function Garage({ depot, money, p }: { depot: DepotPanelData; money: number; p: SidePanelsProps }) {
  const n = depot.parked.length;
  const [tab, setTab] = useState<'in' | 'buy'>(n ? 'in' : 'buy');
  return (
    <Window
      tone="road"
      icon={<GarageIcon size={22} />}
      title={depot.name}
      sub={`${fmtInt(depot.busStops)} ${depot.busStops === 1 ? 'ponto' : 'pontos'} de ônibus e ${fmtInt(depot.truckStops)} de carga`}
      onLocate={() => p.onVisit('depot', depot.id)}
      onClose={p.onClose}
      tabs={
        <div className="fleet-tabs win-tabs" role="tablist" aria-label="Garagem">
          <button role="tab" aria-selected={tab === 'in'} onClick={() => setTab('in')}>
            Aqui dentro <em key={n}>{n}</em>
          </button>
          <button role="tab" aria-selected={tab === 'buy'} onClick={() => setTab('buy')}>Comprar</button>
        </div>
      }
    >
      {tab === 'in' ? (
        <>
          {!n && <p className="muted">Nenhum veículo guardado. O que você comprar espera aqui até você dar a rota.</p>}
          {depot.parked.map((v) => (
            <Parked key={v.key} v={v} money={money} onRoute={() => p.onRoute(v.key)} onCopy={() => p.onBuyRoad(depot.id, v.type, v.key)} onSell={() => p.onSell(v.key)} onToggleStop={() => p.onToggleStop(v.key)} />
          ))}
        </>
      ) : (
        <>
          {depot.busStops < 2 && depot.truckStops < 2 && <p className="muted garage-note">Para ter uma rota, ligue a esta garagem pelo menos dois pontos do mesmo tipo.</p>}
          {depot.models.length > 0 && <CopyShop models={depot.models} money={money} onBuy={(m) => p.onBuyRoad(depot.id, m.type, m.key)} />}
          <Shop title="Veículo novo" offers={roadVehicles(p.ui.rules)} money={money} rules={p.ui.rules} onBuy={(cargo) => p.onBuyRoad(depot.id, cargo)} />
        </>
      )}
    </Window>
  );
}

const Facts = ({ rows }: { rows: [string, ReactNode][] }) => (
  <dl className="facts">
    {rows.map(([k, v]) => (
      <div key={k}>
        <dt>{k}</dt>
        <dd>{v}</dd>
      </div>
    ))}
  </dl>
);

const Meter = ({ pct, color, label, goal }: { pct: number; color: string; label: ReactNode; goal?: { at: number; title: string } }) => (
  <div className="meter">
    <span title={goal?.title}>
      <i style={{ width: `${pct}%`, background: color }} />
      {goal && <em style={{ left: `${goal.at}%` }} />}
    </span>
    <b>{label}</b>
  </div>
);

const times = (n: number) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ${n >= 2 ? 'vezes' : 'vez'} o normal`;

/** Se a produção sobe, cai ou está parada, e o que falta para crescer. */
function Growth({ g, unit }: { g: GrowthData; unit: string }) {
  // o passo de um mês pode ser bem menor que 1
  const amount = (n: number) => `${n.toLocaleString('pt-BR', n < 1 ? { maximumSignificantDigits: 1 } : { maximumFractionDigits: n < 10 ? 1 : 0 })} ${unit}`;
  const full = g.level >= g.maxLevel && g.change >= 0;
  const [tone, title] = full
    ? ['up', `No máximo: ${times(g.level)}`]
    : g.change > 0
      ? ['up', `Crescendo ${amount(g.change)} por mês`]
      : g.change < 0
        ? ['down', `Caindo ${amount(-g.change)} por mês`]
        : ['', g.level >= 1.05 ? `Estável em ${times(g.level)}` : 'Produção normal'];
  return (
    <div className={`growth ${tone}`}>
      {tone === 'up' ? <TrendingUp size={17} /> : tone === 'down' ? <TrendingDown size={17} /> : <ArrowRight size={17} />}
      <p>
        <b>{title}</b>
        {!full && g.change > 0 && `Vai até ${amount(g.max)}, ${times(g.maxLevel)}.`}
        {g.change < 0 && (g.level > g.maxLevel ? `Vai até ${amount(g.max)}, o máximo deste mundo. ` : `Volta até ${amount(g.normal)}, o normal. `)}
        {g.tip}
      </p>
    </div>
  );
}

/** O "i" que abre a explicação do serviço. */
const Why = ({ open, onToggle }: { open: boolean; onToggle: () => void }) => (
  <button className={`why ${open ? 'on' : ''}`} aria-expanded={open} aria-label="De onde vem este número" title="De onde vem este número e como melhorar" onClick={onToggle}>
    <Info size={17} />
  </button>
);

/** De onde vem o serviço: os pontos de cada parte e, no que falta, o que fazer. `named` = diz de que estação se fala. */
function Service({ s, named }: { s: ServiceData; named?: boolean }) {
  const way = s.goal > s.now + 1 ? `, subindo para ${s.goal}%` : s.goal < s.now - 1 ? `, caindo para ${s.goal}%` : '';
  return (
    <div className="service">
      <p>{named ? <>Serviço da sua estação {s.station}: </> : 'Agora em '}<b>{s.now}%</b>{way}.</p>
      {s.parts.map((p) => {
        const full = p.got >= p.max;
        return (
          <div key={p.name} className={full ? 'full' : p.top ? 'top' : ''}>
            {full ? <Check size={16} /> : p.top ? <Minus size={16} /> : <TriangleAlert size={16} />}
            <span>{p.name}</span>
            <Meter pct={Math.max(0, (p.got / p.max) * 100)} color={`var(--${full ? 'good' : p.top ? 'muted' : 'accent'})`} label={p.got < 0 ? `−${-p.got}` : `${p.got} de ${p.max}`} />
            {p.tip && <small>{p.tip}</small>}
          </div>
        );
      })}
    </div>
  );
}

/** Quantos trabalhadores o jogador tem aqui e quanta carga a mais isso rende. `raw` = o que ela transforma: o bônus não gasta mais disso. */
function Crew({ c, raw }: { c: CrewData; raw: string }) {
  const full = c.people >= c.goal;
  const plus = (n: number) => `+${n.toLocaleString('pt-BR', { maximumFractionDigits: n < 10 ? 1 : 0 })}%`;
  const need = `${fmtInt(c.passengers)} ${c.passengers === 1 ? 'passageiro' : 'passageiros'} por mês`;
  const free = raw && `, sem gastar mais ${raw}`;
  return (
    <Section title="Seus trabalhadores">
      <Meter pct={Math.min(100, (c.people / c.goal) * 100)} color={CARGO.pax.css} label={full ? `${fmtInt(c.people)}, equipe completa` : `${fmtInt(c.people)} de ${fmtInt(c.goal)}`} />
      <div className={`growth ${c.bonus ? 'up' : ''}`}>
        <Users size={17} />
        <p>
          <b>{c.bonus ? `${plus(c.bonus)} de carga para você` : 'Ainda sem bônus'}</b>
          {full
            ? 'É o máximo. Eles vão embora aos poucos: continue trazendo gente.'
            : c.bonus
              ? `Vai até ${plus(c.maxBonus)}, com ${need}${free}.`
              : `Traga gente da cidade, de trem ou de ônibus. Com ${need}, sai ${c.maxBonus}% mais carga para você${free}.`}
        </p>
      </div>
    </Section>
  );
}

/** De quem é o que está aberto, quando não é do jogador. */
export const Owned = ({ by }: { by: OwnerTag }) => (
  <p className="owned"><i style={{ background: by.color }} />De {by.name}. Só para olhar.</p>
);

/** Nomes que abrem a janela correspondente. */
const Links = ({ items, onOpen, empty }: { items: PlaceRef[]; onOpen: (id: number) => void; empty: string }) =>
  items.length ? (
    <div className="links">
      {items.map((s) => (
        <button key={s.id} onClick={() => onOpen(s.id)}>{s.name}</button>
      ))}
    </div>
  ) : (
    <p className="muted">{empty}</p>
  );

/** Janela do que foi clicado no mapa: estação, indústria, cidade, depósito ou garagem. */
export function SidePanels(p: SidePanelsProps) {
  const { station, industry, town, railDepot, depot, money } = p.ui;
  // de que carga, e em que janela, está aberta a explicação do serviço
  const [why, setWhy] = useState('');
  const whyOf = (key: string) => ({ open: why === key, onToggle: () => setWhy(why === key ? '' : key) });

  if (station) {
    const rail = station.kind === 'rail';
    return (
      <Window
        tone={rail ? 'rail' : 'road'}
        icon={rail ? <StationIcon size={22} /> : station.kind === 'bus' ? <BusFront size={20} /> : <Package size={20} />}
        title={station.name}
        sub={`${rail ? 'Estação ferroviária' : station.kind === 'bus' ? 'Ponto de ônibus' : 'Terminal de carga'} · atende ${fmtInt(station.pop)} hab.`}
        onLocate={() => p.onVisit('station', station.id)}
        onClose={p.onClose}
      >
        {station.owner && <Owned by={station.owner} />}
        <Section title="Carga na estação">
          {station.cargo.length ? (
            <table className="cargo-table">
              <thead>
                <tr><th>Carga</th><th>Espera</th><th title="Quanto do que é produzido por perto vem para cá. Bem atendida, a estação chega a 100%">Serviço</th></tr>
              </thead>
              <tbody>
                {station.cargo.map((c) => {
                  const info = whyOf(`s${station.id}:${c.id}`);
                  return (
                    <Fragment key={c.id}>
                      <tr>
                        <td><i className="cargo-dot" style={{ background: c.color }} />{c.name}</td>
                        {c.service ? (
                          <>
                            <td>{fmtInt(c.waiting)}{c.unit === 't' && ' t'}</td>
                            <td><span className="rated">{c.rating}%<Why {...info} /></span></td>
                          </>
                        ) : (
                          <td colSpan={2} className="muted">sem veículo</td>
                        )}
                      </tr>
                      {c.service && info.open && <tr className="why-row"><td colSpan={3}><Service s={c.service} /></td></tr>}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <p className="muted">Nada é produzido por perto.</p>
          )}
        </Section>
        <Section title="Aceita entregas de">
          <p className={station.accepts.length ? '' : 'muted'}>{station.accepts.join(', ') || 'Nenhuma carga'}</p>
        </Section>
        <Section title="Veículos com parada aqui">
          {station.vehicles.length ? (
            <div className="links">
              {station.vehicles.map((v) => (
                <button key={v.key} onClick={() => p.onSelect(v.key)}>{v.name}</button>
              ))}
            </div>
          ) : (
            <p className="muted">Nenhum veículo tem ordem de parar aqui.</p>
          )}
        </Section>
        {station.industries.length > 0 && (
          <Section title="Indústrias por perto">
            <Links items={station.industries} onOpen={(id) => p.onVisit('industry', id)} empty="" />
          </Section>
        )}
      </Window>
    );
  }

  if (industry) {
    const names = (list: { name: string }[]) => list.map((c) => c.name.toLowerCase()).join(', ').replace(/, ([^,]+)$/, ' e $1');
    const takes = [...industry.takes, ...(industry.crew ? [{ name: 'trabalhadores' }] : [])];
    return (
      <Window
        tone="industry"
        icon={<Factory size={20} />}
        title={industry.name}
        sub={[takes.length && `Recebe ${names(takes)}`, industry.makes.length && `Produz ${names(industry.makes)}`].filter(Boolean).join(' · ')}
        onLocate={() => p.onVisit('industry', industry.id)}
        onClose={p.onClose}
      >
        {industry.missing && <p className="notice">Parada: falta {industry.missing}.</p>}
        {industry.makes.length > 0 && (
          <Section title={{ last: 'Produção no mês passado', expected: 'Produção prevista por mês', now: 'Produção neste mês' }[industry.period]}>
            {industry.makes.map((c) => {
              const info = whyOf(`i${industry.id}:${c.id}`);
              return (
                <div key={c.id} className="made">
                  <p>
                    <span><i className="cargo-dot" style={{ background: c.color }} />{c.name}</span>
                    <b>{fmtInt(c.amount)} {c.unit}</b>
                  </p>
                  {c.pct !== null && (
                    <Meter
                      pct={c.pct}
                      color={c.color}
                      label={c.service ? <span className="rated">{c.pct}% levado<Why {...info} /></span> : `${c.pct}% levado`}
                      goal={c.growth ? { at: GROW_AT, title: `Com ${GROW_AT}% ou mais levado no mês, a produção cresce` } : undefined}
                    />
                  )}
                  {c.pct !== null && c.service && info.open && <Service s={c.service} named />}
                  {c.growth && <Growth g={c.growth} unit={c.unit} />}
                </div>
              );
            })}
          </Section>
        )}
        {industry.crew && <Crew c={industry.crew} raw={names(industry.takes)} />}
        {industry.takes.length > 0 && (
          <Section title={industry.recipes.length ? 'Ingredientes' : 'Recebido'}>
            <table className="cargo-table">
              <thead>
                <tr><th>Carga</th>{industry.recipes.length > 0 && <th title="Chegou e ainda não foi usado">Guardado</th>}<th>Até hoje</th></tr>
              </thead>
              <tbody>
                {industry.takes.map((c) => (
                  <tr key={c.id}>
                    <td><i className="cargo-dot" style={{ background: c.color }} />{c.name}</td>
                    {c.stock !== null && <td>{fmtInt(c.stock)}</td>}
                    <td>{fmtInt(c.got)} {c.unit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {industry.recipes.map((r) => <p key={r} className="muted recipe">{r}</p>)}
          </Section>
        )}
        <Section title="Estações que atendem">
          <Links items={industry.stations} onOpen={(id) => p.onVisit('station', id)} empty="Nenhuma. Construa uma estação a até 4 quadros daqui." />
        </Section>
      </Window>
    );
  }

  if (town) {
    return (
      <Window
        tone="town"
        icon={<Building2 size={20} />}
        title={town.name}
        sub={`${fmtInt(town.population)} habitantes · ${fmtInt(town.houses)} edifícios`}
        onLocate={() => p.onVisit('town', town.id)}
        onClose={p.onClose}
      >
        <Section title="Opinião da prefeitura">
          <Meter pct={((town.rating + 1000) / 2000) * 100} color={ratingColor(town.rating)} label={town.ratingLabel} />
        </Section>
        <Facts
          rows={[
            ['Nova construção', `a cada ${town.growEvery} dias`],
            ...(town.funded > 0 ? ([['Obras financiadas', `mais ${town.funded} dias`]] as [string, ReactNode][]) : []),
            ['Construções desde o início', fmtInt(town.built)],
            ['Estações em uso no mês', fmtInt(town.served)],
          ]}
        />
        <Section title="O que chega na cidade">
          <p className="grow">
            {town.boost >= 1.05 ? <>Crescendo <b>{town.boost.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}× mais rápido</b> com as entregas.</> : 'Cada produto entregue aqui faz a cidade crescer mais rápido. O cimento é o que mais ajuda.'}
          </p>
          {town.supplies.map((c) => (
            <div key={c.id} className="supply">
              <span><i className="cargo-dot" style={{ background: c.color }} />{c.name}</span>
              <Meter pct={c.level * 100} color={c.color} label={c.gain > 0.004 ? `+${Math.round(c.gain * 100)}%` : '—'} />
            </div>
          ))}
        </Section>
        <Section title="Suas estações na cidade">
          <Links items={town.stations} onOpen={(id) => p.onVisit('station', id)} empty="Nenhuma. Estações com serviço regular fazem a cidade crescer." />
        </Section>
        <Section title="Investir na cidade">
          <button className="act" disabled={money < AD_CAMPAIGN_COST} onClick={() => p.onAdCampaign(town.id)}>
            <Megaphone size={17} />
            <span><b>Campanha publicitária</b>A prefeitura passa a ver você com melhores olhos</span>
            <b>{fmtMoney(AD_CAMPAIGN_COST)}</b>
          </button>
          <button className="act" disabled={money < FUND_BUILDINGS_COST} onClick={() => p.onFundBuildings(town.id)}>
            <Hammer size={17} />
            <span><b>Financiar construções</b>Cresce mais rápido por 3 meses</span>
            <b>{fmtMoney(FUND_BUILDINGS_COST)}</b>
          </button>
        </Section>
      </Window>
    );
  }

  if (railDepot) {
    return (
      <Window tone="train" icon={<TrainShedIcon size={22} />} title={railDepot.name} sub="Montagem e revisão de trens" onLocate={() => p.onVisit('railDepot', railDepot.id)} onClose={p.onClose}>
        <button className="ord-add" onClick={() => p.onBuildTrain(railDepot.id)}>
          <Plus size={16} />
          <span>Montar um trem novo</span>
        </button>
        <Section title="Trens aqui dentro">
          {railDepot.trains.length === 0 && <p className="muted">Nenhum. Escolha as locomotivas e os vagões, na ordem e na quantidade que quiser.</p>}
          {railDepot.trains.map((t) => (
            <div key={t.key} className="shed">
              <p><b>{t.name}</b><span>{t.cars.length} {t.cars.length === 1 ? 'peça' : 'peças'}, até {t.maxKmh} km/h</span></p>
              <ConsistStrip cars={t.cars} />
              <div>
                <button className="btn" onClick={() => p.onChangeTrain(t.key)}><Hammer size={14} /> Oficina</button>
                <button className="btn" onClick={() => p.onSelect(t.key)}><ListOrdered size={14} /> Ordens</button>
                <button className={`btn ${t.stopped ? 'go' : ''}`} onClick={() => p.onToggleStop(t.key)}>
                  {t.stopped ? <><Play size={13} /> Partir</> : <><Pause size={13} /> Parar</>}
                </button>
              </div>
            </div>
          ))}
        </Section>
      </Window>
    );
  }

  if (depot) return <Garage key={depot.id} depot={depot} money={money} p={p} />;

  return null;
}
