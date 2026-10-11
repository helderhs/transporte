import { ListOrdered, Play, Plus, Trash2, Wrench, X } from 'lucide-react';
import { useState } from 'react';
import { CARGO, type CargoId } from '../engine/economy/cargo';
import { game } from '../engine/Game';
import { CAR_SPECS, ENGINE_IDS, presetCost, TRAIN_PRESETS, WAGON_IDS, type CarSpecId, type TrainKind } from '../engine/sim/catalog';
import { KMH_PER_TILE } from '../engine/sim/Train';
import { useGame, type ConsistInfo } from '../store';
import { fmtMoney } from './format';
import { RailDepotIcon } from './icons';

const PRESETS = Object.keys(TRAIN_PRESETS) as TrainKind[];
const PRESET_COLOR: Record<TrainKind, string> = {
  passenger: CARGO.pax.css,
  mail: CARGO.mail.css,
  coal: CARGO.coal.css,
  grain: CARGO.grain.css,
  goods: CARGO.goods.css,
};

/** Opções "vagão × carga" para engatar. */
const WAGON_OPTS = WAGON_IDS.flatMap((id) =>
  (Object.keys(CAR_SPECS[id].capacity) as CargoId[]).map((c) => ({
    value: `${id}:${c}`,
    label: `${CAR_SPECS[id].name} — ${CARGO[c].name} (${CAR_SPECS[id].capacity[c]}) · ${fmtMoney(CAR_SPECS[id].cost)}`,
  })),
);

const kmh = (v: number) => Math.round(v * KMH_PER_TILE);

/** Imagem lateral do veículo (sprite de verdade, virado para a esquerda como no OpenTTD). */
function CarImg({ sprite, title }: { sprite: string; title?: string }) {
  return (
    <span className="car-frame" title={title}>
      <img src={game.spriteURL(`veh.${sprite}.3`)} alt="" draggable={false} />
    </span>
  );
}

function TrainCard({ t, money }: { t: ConsistInfo; money: number }) {
  const sel = useGame((s) => s.depotSel);
  const [carIdx, setCarIdx] = useState<number | null>(null);
  const active = sel === t.key;
  const car = carIdx !== null ? t.cars[carIdx] : null;
  const refitCargos = [...new Set(t.cars.flatMap((c) => (c.type === 'wagon' ? c.refits.map((r) => r.cargo) : [])))];
  return (
    <div className={`consist ${active ? 'active' : ''}`} onClick={() => game.selectDepotTrain(t.key)}>
      <div className="consist-head">
        <b>{t.name}</b>
        <span className="muted small">
          {t.maxSpeedKmh} km/h · {t.power.toLocaleString('pt-BR')} hp · {t.weight} t
        </span>
      </div>
      <div className="consist-strip">
        {t.cars.map((c, i) => (
          <button
            key={i}
            className={`car-chip ${carIdx === i ? 'sel' : ''} ${c.type}`}
            onClick={(e) => {
              e.stopPropagation();
              game.selectDepotTrain(t.key);
              setCarIdx(carIdx === i ? null : i);
            }}
            title={`${c.name}${c.cargoName ? ` · ${c.cargoName} ${c.capacity}` : ''}`}
          >
            <CarImg sprite={c.sprite} />
            {c.cargoColor && <span className="car-cargo" style={{ background: c.cargoColor }} />}
          </button>
        ))}
      </div>
      <div className="consist-cap small">
        {t.capacity.length ? (
          t.capacity.map((c) => (
            <span key={c.cargo}>
              <span className="cargo-dot" style={{ background: c.color }} /> {c.amount} {c.unit}
            </span>
          ))
        ) : (
          <span className="muted">Sem vagões — engate vagões para levar carga</span>
        )}
        <span className="muted">· valor {fmtMoney(t.value)}</span>
      </div>

      {car && carIdx !== null && (
        <div className="car-detail" onClick={(e) => e.stopPropagation()}>
          <div>
            <b>{car.name}</b>
            <div className="muted small">
              {car.cargoName ? `${car.cargoName} · ${car.capacity}` : 'Locomotiva'} · revenda {fmtMoney(car.value)}
            </div>
          </div>
          {car.refits.length > 1 && (
            <select value={car.cargo ?? ''} onChange={(e) => game.refit(t.key, carIdx, e.target.value as CargoId)} title="Reformar: troca a carga (R$ 400)">
              {car.refits.map((r) => (
                <option key={r.cargo} value={r.cargo}>
                  {r.name} ({r.capacity})
                </option>
              ))}
            </select>
          )}
          <button
            className="icon-btn xs danger"
            title="Vender este veículo"
            onClick={() => {
              game.removeCar(t.key, carIdx);
              setCarIdx(null);
            }}
          >
            <Trash2 size={12} />
          </button>
        </div>
      )}

      <div className="consist-actions" onClick={(e) => e.stopPropagation()}>
        <select
          value=""
          onChange={(e) => {
            const [id, c] = e.target.value.split(':');
            if (id) game.addCar(t.key, id as CarSpecId, c as CargoId);
          }}
          disabled={t.cars.length >= 10}
          title="Engatar um vagão no fim do trem"
        >
          <option value="">＋ Vagão…</option>
          {WAGON_OPTS.map((o) => (
            <option key={o.value} value={o.value} disabled={money < CAR_SPECS[o.value.split(':')[0] as CarSpecId].cost}>
              {o.label}
            </option>
          ))}
        </select>
        <select value="" onChange={(e) => e.target.value && game.addCar(t.key, e.target.value as CarSpecId)} disabled={t.cars.length >= 10} title="Engatar outra locomotiva (mais força)">
          <option value="">＋ Locomotiva…</option>
          {ENGINE_IDS.map((id) => (
            <option key={id} value={id} disabled={money < CAR_SPECS[id].cost}>
              {CAR_SPECS[id].name} · {fmtMoney(CAR_SPECS[id].cost)}
            </option>
          ))}
        </select>
        {refitCargos.length > 1 && (
          <select value="" onChange={(e) => e.target.value && game.refit(t.key, -1, e.target.value as CargoId)} title="Reformar todos os vagões que aceitam a carga">
            <option value="">Carga de todos…</option>
            {refitCargos.map((c) => (
              <option key={c} value={c}>
                {CARGO[c as CargoId].name}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="consist-buttons" onClick={(e) => e.stopPropagation()}>
        <button className="ghost-btn go" onClick={() => game.toggleStop(t.key)} disabled={!t.cars.some((c) => c.type === 'engine')}>
          <Play size={13} /> Partir
        </button>
        <button className="ghost-btn" onClick={() => game.openOrders(t.key)}>
          <ListOrdered size={13} /> Ordens
        </button>
        <span className="spacer" />
        <button className="icon-btn xs danger" title={`Vender o trem (${fmtMoney(t.value)})`} onClick={() => game.sellVehicle(t.key)}>
          <Trash2 size={12} />
        </button>
      </div>
    </div>
  );
}

/** Janela do depósito ferroviário: comprar, montar e reformar trens (como no OpenTTD). */
export function RailDepotPanel() {
  const d = useGame((s) => s.railDepot);
  const money = useGame((s) => s.money);
  const [tab, setTab] = useState<'ready' | 'engines'>('ready');
  if (!d) return null;
  return (
    <div className="depot raildepot panel">
      <div className="depot-head">
        <div className="depot-badge">
          <RailDepotIcon size={18} />
        </div>
        <div>
          <div className="depot-title">{d.name}</div>
          <div className="muted small">Depósito ferroviário · compra, montagem e manutenção</div>
        </div>
        <button className="icon-btn sm" onClick={() => game.openRailDepot(null)} title="Fechar (Esc)">
          <X size={14} />
        </button>
      </div>

      <div className="seg-tabs">
        <button className={tab === 'ready' ? 'active' : ''} onClick={() => setTab('ready')}>
          Composições prontas
        </button>
        <button className={tab === 'engines' ? 'active' : ''} onClick={() => setTab('engines')}>
          Locomotivas
        </button>
      </div>

      {tab === 'ready' ? (
        <div className="train-buy">
          {PRESETS.map((k) => (
            <button key={k} className="buy small-buy" disabled={money < presetCost(k)} onClick={() => game.buyTrainAtDepot(d.id, k)} title={fmtMoney(presetCost(k))}>
              <span className="cargo-dot" style={{ background: PRESET_COLOR[k] }} />
              <span>{TRAIN_PRESETS[k].label}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="engine-list">
          {ENGINE_IDS.map((id) => {
            const e = CAR_SPECS[id];
            const cap = Object.entries(e.capacity)
              .map(([c, v]) => `${v} ${CARGO[c as CargoId].unit}`)
              .join(' / ');
            return (
              <div key={id} className="engine-row">
                <CarImg sprite={id === 'mogul' ? 'steam' : id === 'pacific' ? 'steam_big' : id === 'u20' ? 'diesel' : id === 'expresso' ? 'diesel_fast' : 'railcar'} />
                <div className="engine-info">
                  <b>{e.name}</b>
                  <div className="muted small">
                    {kmh(e.speed)} km/h · {e.power.toLocaleString('pt-BR')} hp · {e.weight} t{cap ? ` · leva ${cap}` : ''}
                  </div>
                  <div className="muted small">{e.blurb}</div>
                </div>
                <button className="buy small-buy" disabled={money < e.cost} onClick={() => game.buyEngine(d.id, id)}>
                  <Plus size={12} /> {fmtMoney(e.cost)}
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div className="depot-section">No depósito · {d.trains.length}</div>
      <div className="depot-list consist-list">
        {d.trains.length === 0 && (
          <div className="empty">Nenhum trem aqui. Compre uma composição pronta ou uma locomotiva e engate vagões. Trens novos ficam parados até você clicar em Partir.</div>
        )}
        {d.trains.map((t) => (
          <TrainCard key={t.key} t={t} money={money} />
        ))}
      </div>
      <p className="muted small hint-text">
        <Wrench size={11} /> Só dá para mexer na composição com o trem parado aqui dentro. A cada 150 dias os trens procuram o depósito mais próximo para a revisão.
      </p>
    </div>
  );
}
