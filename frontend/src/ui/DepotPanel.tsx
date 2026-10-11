import { BusFront, Truck, X } from 'lucide-react';
import { game } from '../engine/Game';
import { CARGO } from '../engine/economy/cargo';
import { COST } from '../engine/world/construction';
import { useGame } from '../store';
import { fmtMoney } from './format';
import { GarageIcon } from './icons';
import { VehicleRow } from './TrainsPanel';

function Route({ stops, empty }: { stops: string[]; empty: string }) {
  if (!stops.length) return <div className="route empty-route">{empty}</div>;
  return (
    <div className="route">
      {stops.map((s, i) => (
        <span key={s + i} className="route-stop">
          {s}
          {i < stops.length - 1 && <span className="route-arrow">→</span>}
        </span>
      ))}
      {stops.length > 1 && <span className="route-arrow">↺</span>}
    </div>
  );
}

/** Janela da garagem (como no OpenTTD): comprar veículos e ver a rota automática. */
export function DepotPanel() {
  const depot = useGame((s) => s.depot);
  const money = useGame((s) => s.money);
  const vehicles = useGame((s) => s.vehicles);
  if (!depot) return null;
  const mine = vehicles.filter((v) => v.depotId === depot.id);

  return (
    <div className="depot panel">
      <div className="depot-head">
        <div className="depot-badge">
          <GarageIcon size={18} />
        </div>
        <div>
          <div className="depot-title">{depot.name}</div>
          <div className="muted small">Garagem rodoviária</div>
        </div>
        <button className="icon-btn sm" onClick={() => game.openDepot(null)} title="Fechar (Esc)">
          <X size={14} />
        </button>
      </div>

      <div className="buy-grid">
        <button className="buy" disabled={money < COST.bus} onClick={() => game.buyRoadVehicle(depot.id, 'bus')}>
          <BusFront size={22} />
          <span>Comprar ônibus</span>
          <b>{fmtMoney(COST.bus)}</b>
        </button>
        <div className="buy truck-buy">
          <Truck size={22} />
          <span>Caminhão · {fmtMoney(COST.truck)}</span>
          <div className="truck-cargo">
            {(['coal', 'grain', 'goods'] as const).map((c) => (
              <button key={c} disabled={money < COST.truck} onClick={() => game.buyRoadVehicle(depot.id, c)} title={`Comprar caminhão de ${CARGO[c].name.toLowerCase()}`}>
                <span className="cargo-dot" style={{ background: CARGO[c].css }} />
                {CARGO[c].name}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="depot-section">Rota dos ônibus</div>
      <Route stops={depot.bus} empty="Nenhum ponto de ônibus ligado por estrada. Use a ferramenta Ponto (8)." />
      <div className="depot-section">Rota dos caminhões</div>
      <Route stops={depot.truck} empty="Nenhum terminal de carga ligado por estrada." />

      <div className="depot-section">Veículos desta garagem · {mine.length}</div>
      <div className="depot-list">
        {mine.length === 0 && <div className="empty">Nenhum veículo ainda.</div>}
        {mine.map((v) => (
          <VehicleRow key={v.id} v={v} compact />
        ))}
      </div>
    </div>
  );
}
