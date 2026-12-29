import {
  Building2,
  BusFront,
  ChevronDown,
  Eye,
  Factory,
  Hammer,
  ListOrdered,
  Megaphone,
  Package,
  Pause,
  Play,
  TrainFront,
  Truck,
  Warehouse,
  X,
} from 'lucide-react';
import { presetCost, TRAIN_PRESETS, type TrainKind } from '@engine/sim/catalog';
import type { RoadCargo } from '@engine/sim/CompanyVehicle';
import { COST } from '@engine/world/construction';
import { AD_CAMPAIGN_COST, FUND_BUILDINGS_COST } from '@engine/world/towns';
import { fmtInt, fmtMoney } from '../format';
import type { GameUIState } from '../types';

const PRESET_LIST: TrainKind[] = ['passenger', 'mail', 'coal', 'grain', 'goods'];

const ROAD_CARGOS: { id: RoadCargo; label: string; cost: number }[] = [
  { id: 'bus', label: 'Ônibus (Passageiros)', cost: COST.bus },
  { id: 'coal', label: 'Caminhão · Carvão', cost: COST.truck },
  { id: 'grain', label: 'Caminhão · Grãos', cost: COST.truck },
  { id: 'goods', label: 'Caminhão · Mercadorias', cost: COST.truck },
];

export interface SidePanelsProps {
  ui: GameUIState;
  onToggleVehicles: () => void;
  onToggleStop: (key: string) => void;
  onSelect: (key: string) => void;
  onFollow: (key: string | null) => void;
  onClosePanel: () => void;
  onBuyTrain: (depotId: number, kind: TrainKind) => void;
  onBuyRoad: (depotId: number, cargo: RoadCargo) => void;
  onAdCampaign: (townId: number) => void;
  onFundBuildings: (townId: number) => void;
}

function ratingColor(r: number) {
  if (r < -200) return '#ff6b6b';
  if (r < 0) return '#ff9d5c';
  if (r < 200) return '#f5d26a';
  if (r < 600) return '#9be8b4';
  return '#5dff9a';
}

export function SidePanels(p: SidePanelsProps) {
  const { ui } = p;
  const totalProfit = ui.vehicles.reduce((s, v) => s + v.profit, 0);

  return (
    <>
      {/* Painel direito: Frota de Veículos */}
      <div className={`vehicles-panel glass ${ui.vehiclesOpen ? '' : 'closed'}`}>
        <button className="vp-head" onClick={p.onToggleVehicles}>
          <TrainFront size={15} />
          <span>Frota</span>
          <span className="pill-badge">{ui.vehicles.length}</span>
          {totalProfit > 0 && <span className="vp-profit">{fmtMoney(totalProfit)}</span>}
          <ChevronDown size={15} className="vp-chev" />
        </button>
        {ui.vehiclesOpen && (
          <div className="vp-list">
            {ui.vehicles.length === 0 && (
              <div className="vp-empty">Construa um depósito (6) ou garagem (9) para comprar veículos.</div>
            )}
            {ui.vehicles.map((v) => {
              const Icon = v.type === 'train' ? TrainFront : v.type === 'bus' ? BusFront : Truck;
              const pct = v.capacity ? Math.min(100, (v.load / v.capacity) * 100) : 0;
              return (
                <div key={v.key} className={`vp-row ${ui.vehicle?.row.key === v.key ? 'selected' : ''}`} onClick={() => p.onSelect(v.key)}>
                  <div className={`vp-ico t-${v.type}`}>
                    <Icon size={14} />
                  </div>
                  <div className="vp-main">
                    <div className="vp-name">
                      {v.name} <span className="muted">{v.speedKmh} km/h</span>
                    </div>
                    <div className={`vp-sub tone-${v.tone}`}>
                      <span className="tone-dot" />
                      {v.status}
                    </div>
                    <div className="vp-bar-row">
                      <span className="vp-bar">
                        <span style={{ width: `${pct}%`, background: v.cargoColor }} />
                      </span>
                      <span className="vp-cargo">
                        {v.cargoName} {v.load}/{v.capacity}
                      </span>
                    </div>
                    <div className="vp-foot">
                      <span className={v.profit > 0 ? 'pos' : 'muted'}>{fmtMoney(v.profit)}</span>
                      <div className="vp-acts" onClick={(e) => e.stopPropagation()}>
                        <button onClick={() => p.onToggleStop(v.key)} title={v.stopped ? 'Partir' : 'Parar'}>
                          {v.stopped ? <Play size={13} /> : <Pause size={13} />}
                        </button>
                        <button
                          className={ui.followKey === v.key ? 'on' : ''}
                          onClick={() => p.onFollow(ui.followKey === v.key ? null : v.key)}
                          title="Seguir com a câmera"
                        >
                          <Eye size={13} />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Painel contextual esquerdo: Estação */}
      {ui.station && (
        <div className="ctx-panel glass">
          <div className="ctx-head">
            <div className={`ctx-badge st-${ui.station.kind}`}>
              {ui.station.kind === 'rail' ? <Warehouse size={16} /> : ui.station.kind === 'bus' ? <BusFront size={16} /> : <Package size={16} />}
            </div>
            <div className="ctx-titles">
              <div className="ctx-title">{ui.station.name}</div>
              <div className="ctx-sub">Captação: {ui.station.radius} tiles · {ui.station.pop.toLocaleString('pt-BR')} hab.</div>
            </div>
            <button className="ctx-close" onClick={p.onClosePanel}><X size={14} /></button>
          </div>
          <div className="ctx-sec">Carga esperando</div>
          {ui.station.cargo.length === 0 && <div className="vp-empty">Nenhuma carga produzida na área.</div>}
          <div className="st-cargos">
            {ui.station.cargo.map((c) => (
              <div key={c.id} className="st-cargo-row">
                <span className="cargo-dot" style={{ background: c.color }} />
                <span className="cargo-label">{c.name}</span>
                <span className="cargo-val">{c.enabled ? `${c.waiting} ${c.unit}` : 'aguardando'}</span>
                {c.enabled && <span className="cargo-rate">{c.rating}%</span>}
              </div>
            ))}
          </div>
          <div className="ctx-sec">Aceita</div>
          <div className="ctx-body">{ui.station.accepts.length ? ui.station.accepts.join(', ') : 'Nada'}</div>
          {ui.station.industries.length > 0 && (
            <>
              <div className="ctx-sec">Indústrias próximas</div>
              <div className="ctx-body muted">{ui.station.industries.join(', ')}</div>
            </>
          )}
        </div>
      )}

      {/* Painel contextual esquerdo: Indústria */}
      {ui.industry && (
        <div className="ctx-panel glass">
          <div className="ctx-head">
            <div className={`ctx-badge ind-${ui.industry.kind}`}>
              <Factory size={16} />
            </div>
            <div className="ctx-titles">
              <div className="ctx-title">{ui.industry.name}</div>
              <div className="ctx-sub">
                {ui.industry.produces ? `Produz ${ui.industry.produces.toLowerCase()}` : `Consome ${ui.industry.accepts.join(', ').toLowerCase()}`}
              </div>
            </div>
            <button className="ctx-close" onClick={p.onClosePanel}><X size={14} /></button>
          </div>
          {ui.industry.produces && (
            <>
              <div className="ctx-sec">Transportado no mês passado</div>
              <div className="rate-row">
                <span className="rate-bar">
                  <span style={{ width: `${ui.industry.transportedPct}%`, background: ui.industry.producesColor }} />
                </span>
                <b>{ui.industry.transportedPct}%</b>
              </div>
            </>
          )}
          <div className="town-grid">
            {ui.industry.produces && <div><span>Produção mensal</span><b>{fmtInt(ui.industry.lastProduced)}</b></div>}
            {ui.industry.accepts.length > 0 && <div><span>Aceita</span><b>{ui.industry.accepts.join(', ')}</b></div>}
            {ui.industry.accepts.length > 0 && <div><span>Recebido até hoje</span><b>{fmtInt(ui.industry.delivered)}</b></div>}
            {ui.industry.produces && ui.industry.accepts.length > 0 && <div><span>Estoque a processar</span><b>{fmtInt(ui.industry.stock)}</b></div>}
          </div>
          <div className="ctx-sec">Estações que atendem</div>
          <div className={`ctx-body ${ui.industry.stations.length ? '' : 'muted'}`}>
            {ui.industry.stations.length ? ui.industry.stations.join(', ') : 'Nenhuma. Construa uma estação a até 4 tiles daqui.'}
          </div>
        </div>
      )}

      {/* Painel contextual esquerdo: Cidade */}
      {ui.town && (
        <div className="ctx-panel glass">
          <div className="ctx-head">
            <div className="ctx-badge town">
              <Building2 size={16} />
            </div>
            <div className="ctx-titles">
              <div className="ctx-title">{ui.town.name}</div>
              <div className="ctx-sub">{ui.town.population.toLocaleString('pt-BR')} hab. · {ui.town.houses} edifícios</div>
            </div>
            <button className="ctx-close" onClick={p.onClosePanel}><X size={14} /></button>
          </div>
          <div className="ctx-sec">Avaliação da prefeitura</div>
          <div className="rate-row">
            <span className="rate-bar">
              <span style={{ width: `${((ui.town.rating + 1000) / 2000) * 100}%`, background: ratingColor(ui.town.rating) }} />
            </span>
            <b style={{ color: ratingColor(ui.town.rating) }}>{ui.town.ratingLabel}</b>
          </div>
          <div className="town-grid">
            <div><span>Ritmo</span><b>~{ui.town.growEvery} d/obra{ui.town.funded > 0 ? ` (${ui.town.funded} d)` : ''}</b></div>
            <div><span>Estações atendidas</span><b>{ui.town.served}</b></div>
            <div><span>Obras feitas</span><b>{ui.town.built}</b></div>
          </div>
          <div className="ctx-sec">Ações</div>
          <div className="buy-stack">
            <button className="buy-card" disabled={ui.money < AD_CAMPAIGN_COST} onClick={() => p.onAdCampaign(ui.town!.id)}>
              <Megaphone size={14} />
              <span>Campanha publicitária</span>
              <b>{fmtMoney(AD_CAMPAIGN_COST)}</b>
            </button>
            <button className="buy-card" disabled={ui.money < FUND_BUILDINGS_COST} onClick={() => p.onFundBuildings(ui.town!.id)}>
              <Hammer size={14} />
              <span>Financiar construções</span>
              <b>{fmtMoney(FUND_BUILDINGS_COST)}</b>
            </button>
          </div>
        </div>
      )}

      {/* Painel contextual esquerdo: Depósito Ferroviário */}
      {ui.railDepot && (
        <div className="ctx-panel glass">
          <div className="ctx-head">
            <div className="ctx-badge raildepot">
              <TrainFront size={16} />
            </div>
            <div className="ctx-titles">
              <div className="ctx-title">{ui.railDepot.name}</div>
              <div className="ctx-sub">Depósito ferroviário · comprar trens</div>
            </div>
            <button className="ctx-close" onClick={p.onClosePanel}><X size={14} /></button>
          </div>
          <div className="ctx-sec">Comprar composição pronta</div>
          <div className="buy-stack">
            {PRESET_LIST.map((kind) => {
              const cost = presetCost(kind);
              const pr = TRAIN_PRESETS[kind];
              return (
                <button
                  key={kind}
                  className="buy-card"
                  disabled={ui.money < cost}
                  onClick={() => p.onBuyTrain(ui.railDepot!.id, kind)}
                >
                  <TrainFront size={14} />
                  <span>{pr.label} ({pr.cars.length} veíc.)</span>
                  <b>{fmtMoney(cost)}</b>
                </button>
              );
            })}
          </div>
          {ui.railDepot.trains.length > 0 && (
            <>
              <div className="ctx-sec">Trens neste depósito</div>
              <div className="buy-stack">
                {ui.railDepot.trains.map((t) => (
                  <div key={t.key} className="depot-train-row">
                    <span>{t.name} · {t.cars} veíc. · {t.maxKmh} km/h</span>
                    <button onClick={() => p.onSelect(t.key)} className="mini-btn"><ListOrdered size={12} /> Ordens</button>
                    <button onClick={() => p.onToggleStop(t.key)} className="go-btn">
                      {t.stopped ? <><Play size={11} /> Partir</> : <><Pause size={11} /> Parar</>}
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* Painel contextual esquerdo: Garagem Rodoviária */}
      {ui.depot && (
        <div className="ctx-panel glass">
          <div className="ctx-head">
            <div className="ctx-badge roaddepot">
              <BusFront size={16} />
            </div>
            <div className="ctx-titles">
              <div className="ctx-title">{ui.depot.name}</div>
              <div className="ctx-sub">Garagem · rota automática pelas ruas</div>
            </div>
            <button className="ctx-close" onClick={p.onClosePanel}><X size={14} /></button>
          </div>
          <div className="ctx-sec">Comprar veículo</div>
          <div className="buy-stack">
            {ROAD_CARGOS.map((c) => (
              <button
                key={c.id}
                className="buy-card"
                disabled={ui.money < c.cost}
                onClick={() => p.onBuyRoad(ui.depot!.id, c.id)}
              >
                {c.id === 'bus' ? <BusFront size={14} /> : <Truck size={14} />}
                <span>{c.label}</span>
                <b>{fmtMoney(c.cost)}</b>
              </button>
            ))}
          </div>
          <div className="ctx-sec">Paradas alcançáveis</div>
          <div className="ctx-body muted">
            Ônibus: {ui.depot.busStops.length} · Carga: {ui.depot.truckStops.length}
          </div>
        </div>
      )}
    </>
  );
}
