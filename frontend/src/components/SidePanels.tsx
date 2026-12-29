import { Building2, BusFront, Factory, Hammer, ListOrdered, Megaphone, Package, Pause, Play, TrainFront } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { CARGO, type CargoGroup, type CargoId } from '@engine/economy/cargo';
import { cargoRoute } from '@engine/economy/Economy';
import { CAR_SPECS, presetCost, TRAIN_PRESETS, type TrainKind } from '@engine/sim/catalog';
import { ROAD_VEHICLE_SPEC, type RoadCargo } from '@engine/sim/CompanyVehicle';
import { KMH_PER_TILE } from '@engine/sim/Train';
import { COST } from '@engine/world/construction';
import { AD_CAMPAIGN_COST, FUND_BUILDINGS_COST } from '@engine/world/towns';
import { fmtInt, fmtMoney, ratingColor } from '../format';
import type { CarView, GameUIState, PlaceKind, PlaceRef } from '../types';
import { ConsistStrip } from './ConsistStrip';
import { GarageIcon, StationIcon, TrainShedIcon } from './icons';
import { Section, Window } from './Window';

/** Um item à venda, já com tudo o que a ficha mostra (o catálogo não muda durante o jogo). */
interface Offer<Id extends string> {
  id: Id;
  cargo: CargoId;
  label: string;
  spec: string;
  cost: number;
  view: CarView[];
}

const TRAINS = (Object.keys(TRAIN_PRESETS) as TrainKind[]).map((id): Offer<TrainKind> => {
  const { label, cars } = TRAIN_PRESETS[id];
  const cargo = cars.find(([, c]) => c)?.[1] ?? 'pax';
  const units = cars.reduce((n, [car, c]) => n + (c ? (CAR_SPECS[car].capacity[c] ?? 0) : 0), 0);
  const kmh = Math.round(Math.min(...cars.map(([car]) => CAR_SPECS[car].speed)) * KMH_PER_TILE);
  return { id, cargo, label, spec: `${CAR_SPECS[cars[0][0]].name}, ${units} ${CARGO[cargo].unit}, até ${kmh} km/h`, cost: presetCost(id), view: cars.map(([spec, c]) => ({ spec, cargo: c, fill: 0.8 })) };
});

const ROAD_VEHICLES = (Object.keys(ROAD_VEHICLE_SPEC) as RoadCargo[]).map((id): Offer<RoadCargo> => {
  const s = ROAD_VEHICLE_SPEC[id];
  const bus = id === 'bus';
  return { id, cargo: s.cargo, label: s.label, spec: `${s.capacity} ${CARGO[s.cargo].unit}, até ${Math.round(s.speed * KMH_PER_TILE)} km/h`, cost: bus ? COST.bus : COST.truck, view: [{ spec: bus ? 'bus' : 'truck', cargo: s.cargo, fill: 0.8 }] };
});

const GROUPS: { id: CargoGroup; label: string }[] = [
  { id: 'people', label: 'Pessoas' },
  { id: 'raw', label: 'Matéria-prima' },
  { id: 'product', label: 'Produtos' },
];
/** a última prateleira aberta continua aberta no próximo depósito */
let lastGroup: CargoGroup = 'people';

export interface SidePanelsProps {
  ui: GameUIState;
  onToggleStop: (key: string) => void;
  onSelect: (key: string) => void;
  onVisit: (kind: PlaceKind, id: number) => void;
  onClose: () => void;
  onBuyTrain: (depotId: number, kind: TrainKind) => void;
  onBuyRoad: (depotId: number, cargo: RoadCargo) => void;
  onAdCampaign: (townId: number) => void;
  onFundBuildings: (townId: number) => void;
}

/** Só a primeira letra maiúscula. */
const sentence = (s: string) => s[0] + s.slice(1).toLowerCase();

/** Compra: os veículos separados pelo tipo de carga, cada um com de onde sai e para onde vai o que ele leva. */
function Shop<Id extends string>({ title, offers, money, onBuy }: { title: string; offers: Offer<Id>[]; money: number; onBuy: (id: Id) => void }) {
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
        const { from, to } = cargoRoute(o.cargo);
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

const Meter = ({ pct, color, label }: { pct: number; color: string; label: ReactNode }) => (
  <div className="meter">
    <span><i style={{ width: `${pct}%`, background: color }} /></span>
    <b>{label}</b>
  </div>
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
        <Section title="Carga na estação">
          {station.cargo.length ? (
            <table className="cargo-table">
              <thead>
                <tr><th>Carga</th><th>Espera</th><th title="Qualidade do serviço: quanto maior, mais carga vem para cá">Serviço</th></tr>
              </thead>
              <tbody>
                {station.cargo.map((c) => (
                  <tr key={c.id}>
                    <td><i className="cargo-dot" style={{ background: c.color }} />{c.name}</td>
                    {c.enabled ? (
                      <>
                        <td>{fmtInt(c.waiting)}{c.unit === 't' && ' t'}</td>
                        <td>{c.rating}%</td>
                      </>
                    ) : (
                      <td colSpan={2} className="muted">sem veículo</td>
                    )}
                  </tr>
                ))}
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
    const names = (list: { name: string }[]) => list.map((c) => c.name.toLowerCase()).join(', ');
    return (
      <Window
        tone="industry"
        icon={<Factory size={20} />}
        title={industry.name}
        sub={[industry.takes.length && `Recebe ${names(industry.takes)}`, industry.makes.length && `Produz ${names(industry.makes)}`].filter(Boolean).join(' · ')}
        onLocate={() => p.onVisit('industry', industry.id)}
        onClose={p.onClose}
      >
        {industry.missing && <p className="notice">Parada: falta {industry.missing}.</p>}
        {industry.makes.length > 0 && (
          <Section title={{ last: 'Produção no mês passado', expected: 'Produção prevista por mês', now: 'Produção neste mês' }[industry.period]}>
            {industry.makes.map((c) => (
              <div key={c.id} className="made">
                <p>
                  <span><i className="cargo-dot" style={{ background: c.color }} />{c.name}</span>
                  <b>{fmtInt(c.amount)} {c.unit}</b>
                </p>
                {c.pct !== null && <Meter pct={c.pct} color={c.color} label={`${c.pct}% levado`} />}
              </div>
            ))}
          </Section>
        )}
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
      <Window tone="train" icon={<TrainShedIcon size={22} />} title={railDepot.name} sub="Compra e manutenção de trens" onLocate={() => p.onVisit('railDepot', railDepot.id)} onClose={p.onClose}>
        {railDepot.trains.length > 0 && (
          <Section title="Trens aqui dentro">
            {railDepot.trains.map((t) => (
              <div key={t.key} className="shed-row">
                <TrainFront size={16} />
                <span><b>{t.name}</b>{t.cars} veículos, até {t.maxKmh} km/h</span>
                <button className="btn" onClick={() => p.onSelect(t.key)}><ListOrdered size={14} /> Ordens</button>
                <button className={`btn ${t.stopped ? 'go' : ''}`} onClick={() => p.onToggleStop(t.key)}>
                  {t.stopped ? <><Play size={13} /> Partir</> : <><Pause size={13} /> Parar</>}
                </button>
              </div>
            ))}
          </Section>
        )}
        <Shop title="Comprar trem" offers={TRAINS} money={money} onBuy={(kind) => p.onBuyTrain(railDepot.id, kind)} />
      </Window>
    );
  }

  if (depot) {
    return (
      <Window tone="road" icon={<GarageIcon size={22} />} title={depot.name} sub="Ônibus e caminhões" onLocate={() => p.onVisit('depot', depot.id)} onClose={p.onClose}>
        <Section title="Pontos que dá para alcançar daqui">
          <p>
            {fmtInt(depot.busStops.length)} de ônibus, {fmtInt(depot.truckStops.length)} de carga
            {depot.busStops.length + depot.truckStops.length < 2 && <span className="muted">. Um veículo precisa de pelo menos dois do mesmo tipo.</span>}
          </p>
        </Section>
        <Shop title="Comprar veículo" offers={ROAD_VEHICLES} money={money} onBuy={(cargo) => p.onBuyRoad(depot.id, cargo)} />
      </Window>
    );
  }

  return null;
}
