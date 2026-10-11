import { Building2, Hammer, Megaphone, X } from 'lucide-react';
import { game } from '../engine/Game';
import { AD_CAMPAIGN_COST, FUND_BUILDINGS_COST } from '../engine/world/towns';
import { useGame } from '../store';
import { fmtMoney } from './format';

/** Cor da avaliação (−1000..1000). */
function ratingColor(r: number) {
  if (r < -200) return '#ff6b6b';
  if (r < 0) return '#ff9d5c';
  if (r < 200) return '#f5d26a';
  if (r < 600) return '#9be8b4';
  return '#5dff9a';
}

/** Janela da cidade: população, crescimento e avaliação da prefeitura (como no OpenTTD). */
export function TownPanel() {
  const t = useGame((s) => s.town);
  const money = useGame((s) => s.money);
  if (!t) return null;
  const pct = ((t.rating + 1000) / 2000) * 100;
  return (
    <div className="depot town-panel panel">
      <div className="depot-head">
        <div className="depot-badge town-badge">
          <Building2 size={18} />
        </div>
        <div>
          <div className="depot-title">{t.name}</div>
          <div className="muted small">
            {t.population.toLocaleString('pt-BR')} habitantes · {t.houses} edifícios
          </div>
        </div>
        <button className="icon-btn sm" onClick={() => game.openTown(null)} title="Fechar (Esc)">
          <X size={14} />
        </button>
      </div>

      <div className="depot-section">Avaliação da prefeitura</div>
      <div className="rating-row">
        <span className="rating-bar">
          <span style={{ width: `${pct}%`, background: ratingColor(t.rating) }} />
          <i style={{ left: '40%' }} title="Abaixo disto a prefeitura recusa estações" />
        </span>
        <b style={{ color: ratingColor(t.rating) }}>{t.ratingLabel}</b>
      </div>
      <p className="muted small hint-text">
        Sobe todo mês se a companhia atende a cidade; cai ao demolir casas e derrubar árvores. Abaixo de "Ruim" a prefeitura recusa novas estações.
      </p>

      <div className="depot-section">Crescimento</div>
      <div className="town-stats small">
        <div>
          <span className="muted">Ritmo</span>
          <b>
            uma obra a cada ~{t.growEvery} dias{t.funded > 0 ? ` (financiado: ${t.funded} d)` : ''}
          </b>
        </div>
        <div>
          <span className="muted">Estações atendidas</span>
          <b>{t.served}</b>
        </div>
        <div>
          <span className="muted">Obras desde o início</span>
          <b>{t.built}</b>
        </div>
      </div>
      {t.stations.length > 0 && <div className="muted small town-st">Estações da companhia: {t.stations.join(', ')}</div>}
      {t.served === 0 && <p className="muted small hint-text">Sem estações atendidas a cidade cresce devagar. Leve passageiros e correio daqui!</p>}

      <div className="depot-section">Ações da prefeitura</div>
      <div className="town-actions">
        <button className="buy small-buy" disabled={money < AD_CAMPAIGN_COST} onClick={() => game.townAdCampaign(t.id)} title="Melhora a avaliação e a das estações da cidade">
          <Megaphone size={13} /> Campanha publicitária · {fmtMoney(AD_CAMPAIGN_COST)}
        </button>
        <button className="buy small-buy" disabled={money < FUND_BUILDINGS_COST} onClick={() => game.townFundBuildings(t.id)} title="A cidade cresce 3× mais rápido por 3 meses">
          <Hammer size={13} /> Financiar construções · {fmtMoney(FUND_BUILDINGS_COST)}
        </button>
      </div>
    </div>
  );
}
