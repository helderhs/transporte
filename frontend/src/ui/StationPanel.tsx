import { BusFront, Package, Warehouse, X } from 'lucide-react';
import { game } from '../engine/Game';
import { useGame } from '../store';

const KIND_LABEL = { rail: 'Estação ferroviária', bus: 'Ponto de ônibus', truck: 'Terminal de carga' };

/** Janela da estação (como no OpenTTD): carga esperando, avaliação e o que é aceito. */
export function StationPanel() {
  const st = useGame((s) => s.station);
  if (!st) return null;
  return (
    <div className="depot station-panel panel">
      <div className="depot-head">
        <div className={`depot-badge st-${st.kind}`}>
          {st.kind === 'rail' ? <Warehouse size={18} /> : st.kind === 'bus' ? <BusFront size={18} /> : <Package size={18} />}
        </div>
        <div>
          <div className="depot-title">{st.name}</div>
          <div className="muted small">
            {KIND_LABEL[st.kind]} · captação de {st.radius} tiles
          </div>
        </div>
        <button className="icon-btn sm" onClick={() => game.openStation(null)} title="Fechar (Esc)">
          <X size={14} />
        </button>
      </div>

      <div className="depot-section">Carga esperando</div>
      {st.cargo.length === 0 && <div className="empty-route">Nada por aqui ainda. Nenhuma carga é produzida na área desta estação.</div>}
      <div className="cargo-list">
        {st.cargo.map((c) => (
          <div key={c.id} className="cargo-row">
            <span className="cargo-dot" style={{ background: c.color }} />
            <span className="cargo-name">{c.name}</span>
            <span className="cargo-amount">{c.enabled ? `${c.waiting.toLocaleString('pt-BR')} ${c.unit}` : 'aguardando 1º veículo'}</span>
            {c.enabled && (
              <span className="rating" title="Avaliação da estação para esta carga">
                <span className="rating-bar" style={{ width: `${c.rating}%`, background: c.rating >= 60 ? '#7ee787' : c.rating >= 40 ? '#f5b942' : '#ff6b6b' }} />
                <span className="rating-num">{c.rating}%</span>
              </span>
            )}
          </div>
        ))}
      </div>

      <div className="depot-section">Aceita</div>
      <div className="route">{st.accepts.length ? st.accepts.join(', ') : <span className="muted">nada</span>}</div>
      <div className="depot-section">Área de captação</div>
      <div className="route muted small">
        {st.pop.toLocaleString('pt-BR')} moradores{st.industries.length ? ` · ${st.industries.join(', ')}` : ''}
      </div>
      <p className="muted small hint-text">
        A estação só começa a receber uma carga depois que um veículo capaz de levá-la passa por aqui. Visitas frequentes e veículos rápidos aumentam a avaliação — e a fatia da produção que chega.
      </p>
    </div>
  );
}
