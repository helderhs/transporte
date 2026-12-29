import { Building2, BusFront, Factory, Hammer, ListOrdered, Megaphone, Package, Pause, Play, TrainFront } from 'lucide-react';
import type { ReactNode } from 'react';
import { CARGO } from '@engine/economy/cargo';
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

/** Ficha de cada composição pronta (o catálogo não muda durante o jogo). */
const TRAINS = (Object.keys(TRAIN_PRESETS) as TrainKind[]).map((kind) => {
  const { label, cars } = TRAIN_PRESETS[kind];
  const cargo = cars.find(([, c]) => c)?.[1] ?? 'pax';
  const units = cars.reduce((n, [id, c]) => n + (c ? (CAR_SPECS[id].capacity[c] ?? 0) : 0), 0);
  return {
    kind,
    label,
    engine: CAR_SPECS[cars[0][0]].name,
    load: `${units} ${CARGO[cargo].unit}`,
    kmh: Math.round(Math.min(...cars.map(([id]) => CAR_SPECS[id].speed)) * KMH_PER_TILE),
    cost: presetCost(kind),
    view: cars.map(([spec, c]): CarView => ({ spec, cargo: c, fill: 0.8 })),
  };
});

const ROAD_VEHICLES = (Object.keys(ROAD_VEHICLE_SPEC) as RoadCargo[]).map((id) => {
  const s = ROAD_VEHICLE_SPEC[id];
  return {
    id,
    label: s.label,
    load: `${s.capacity} ${CARGO[s.cargo].unit}`,
    kmh: Math.round(s.speed * KMH_PER_TILE),
    cost: id === 'bus' ? COST.bus : COST.truck,
    view: [{ spec: id === 'bus' ? 'bus' : 'truck', cargo: s.cargo, fill: 0.8 }] as CarView[],
  };
});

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

function BuyCard(p: { view: CarView[]; name: string; spec: string; cost: number; money: number; onBuy: () => void }) {
  const short = p.cost - p.money;
  return (
    <button className="buy" disabled={short > 0} onClick={p.onBuy} title={short > 0 ? `Faltam ${fmtMoney(short)}` : undefined}>
      <ConsistStrip cars={p.view} />
      <span className="buy-name">
        <b>{p.name}</b>
        <b>{fmtMoney(p.cost)}</b>
      </span>
      <span className="buy-spec">{p.spec}</span>
    </button>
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
                    <td><i className="cargo-dot" style={{ background: c.color }} /> {c.name}</td>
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
    const facts: [string, ReactNode][] = [];
    if (industry.produces) facts.push([industry.hasHistory ? 'Produção no mês passado' : 'Produção mensal prevista', fmtInt(industry.lastProduced)]);
    if (industry.accepts.length) facts.push(['Recebido até hoje', fmtInt(industry.delivered)]);
    if (industry.produces && industry.accepts.length) facts.push(['Estoque a processar', fmtInt(industry.stock)]);
    return (
      <Window
        tone="industry"
        icon={<Factory size={20} />}
        title={industry.name}
        sub={[industry.accepts.length && `Recebe ${industry.accepts.join(', ').toLowerCase()}`, industry.produces && `Produz ${industry.produces.toLowerCase()}`].filter(Boolean).join(' · ')}
        onLocate={() => p.onVisit('industry', industry.id)}
        onClose={p.onClose}
      >
        {industry.produces && (
          <Section title="Transportado no mês passado">
            {industry.hasHistory ? (
              <Meter pct={industry.transportedPct} color={industry.producesColor} label={`${industry.transportedPct}%`} />
            ) : (
              <p className="muted">O primeiro mês ainda não fechou.</p>
            )}
          </Section>
        )}
        <Facts rows={facts} />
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
        <Section title="Comprar trem">
          {TRAINS.map((t) => (
            <BuyCard key={t.kind} view={t.view} name={t.label} spec={`${t.engine}, ${t.load}, até ${t.kmh} km/h`} cost={t.cost} money={money} onBuy={() => p.onBuyTrain(railDepot.id, t.kind)} />
          ))}
        </Section>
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
        <Section title="Comprar veículo">
          {ROAD_VEHICLES.map((v) => (
            <BuyCard key={v.id} view={v.view} name={v.label} spec={`${v.load}, até ${v.kmh} km/h`} cost={v.cost} money={money} onBuy={() => p.onBuyRoad(depot.id, v.id)} />
          ))}
        </Section>
      </Window>
    );
  }

  return null;
}
