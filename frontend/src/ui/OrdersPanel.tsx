import { ArrowDown, ArrowLeftRight, ArrowUp, Clock, CornerDownRight, FastForward, Link2, ListOrdered, Milestone, Plus, SkipForward, Trash2, Unlink, Wrench, X } from 'lucide-react';
import { useState } from 'react';
import { game } from '../engine/Game';
import { useGame, type CondVarUI, type LoadModeUI, type OrderInfo, type UnloadModeUI } from '../store';

const LOAD_OPTS: [LoadModeUI, string][] = [
  ['normal', 'Carregar o que houver'],
  ['full', 'Carga completa'],
  ['none', 'Não carregar'],
];

const UNLOAD_OPTS: [UnloadModeUI, string][] = [
  ['normal', 'Descarregar se aceito'],
  ['unload', 'Descarregar tudo'],
  ['none', 'Não descarregar'],
];

const COND_OPTS: [CondVarUI, string][] = [
  ['load', 'carga'],
  ['reliability', 'confiabilidade'],
  ['service', 'precisa de revisão'],
  ['always', 'sempre'],
];

const PICK_HINT = {
  train: 'Clique em estações, pontos de passagem ou depósitos… (Esc)',
  bus: 'Clique em pontos de ônibus ou garagens… (Esc)',
  truck: 'Clique em terminais de carga ou garagens… (Esc)',
};

const days = (d?: number) => (d === undefined ? '—' : `${d.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} d`);

function JumpRow({ k, i, it, count }: { k: string; i: number; it: OrderInfo; count: number }) {
  return (
    <div className="order-flags jump-flags">
      <span className="muted small">Saltar para</span>
      <select value={it.target} onChange={(e) => game.setOrder(k, i, { target: Number(e.target.value) })}>
        {Array.from({ length: count }, (_, n) => (
          <option key={n} value={n} disabled={n === i}>
            ordem {n + 1}
          </option>
        ))}
      </select>
      <span className="muted small">se</span>
      <select value={it.cond ?? 'always'} onChange={(e) => game.setOrder(k, i, { cond: e.target.value as CondVarUI })}>
        {COND_OPTS.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      {(it.cond === 'load' || it.cond === 'reliability') && (
        <>
          <select value={it.cmp ?? 'lt'} onChange={(e) => game.setOrder(k, i, { cmp: e.target.value as 'lt' | 'ge' })}>
            <option value="lt">&lt;</option>
            <option value="ge">≥</option>
          </select>
          <input
            type="number"
            min={0}
            max={100}
            value={it.value ?? 0}
            onChange={(e) => game.setOrder(k, i, { value: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })}
          />
          <span className="muted small">%</span>
        </>
      )}
      {it.cond === 'service' && (
        <select value={it.cmp ?? 'lt'} onChange={(e) => game.setOrder(k, i, { cmp: e.target.value as 'lt' | 'ge' })}>
          <option value="lt">sim</option>
          <option value="ge">não</option>
        </select>
      )}
    </div>
  );
}

/** Janela de ordens de um veículo (como no OpenTTD): rota, condicionais, compartilhamento e horário. */
export function OrdersPanel() {
  const o = useGame((s) => s.orders);
  const [shareWith, setShareWith] = useState('');
  if (!o) return null;
  const key = o.key;
  const isTrain = o.vehicle === 'train';
  const late = Math.round(o.lateness * 10) / 10;
  return (
    <div className="depot orders-panel panel">
      <div className="depot-head">
        <div className="depot-badge">
          <ListOrdered size={18} />
        </div>
        <div>
          <div className="depot-title">Ordens — {o.name}</div>
          <div className={`muted small ${o.lost ? 'lost' : ''}`}>
            <span className="cargo-dot" style={{ background: o.cargoColor }} /> {o.cargoName} · {o.status}
          </div>
        </div>
        <button className="icon-btn sm" onClick={() => game.openOrders(null)} title="Fechar (Esc)">
          <X size={14} />
        </button>
      </div>

      {o.shared > 0 && (
        <div className="shared-bar">
          <Link2 size={13} /> Ordens compartilhadas com {o.shared} veículo{o.shared > 1 ? 's' : ''}
          <button className="ghost-btn" onClick={() => game.unshareOrders(key)} title="Ficar com uma cópia própria">
            <Unlink size={12} /> Separar
          </button>
        </div>
      )}

      {o.items.length === 0 && (
        <div className="empty-route">
          {isTrain
            ? 'Sem ordens: o trem para em toda estação e escolhe o caminho ao acaso. Adicione estações para montar a rota.'
            : 'Sem ordens: o veículo percorre automaticamente todos os pontos alcançáveis. Adicione pontos para definir a rota.'}
        </div>
      )}
      <ol className="order-list">
        {o.items.map((it, i) => (
          <li key={i} className={`order ${i === o.cur ? 'current' : ''} ${it.missing ? 'missing' : ''} ${it.kind === 'depot' ? 'depot-order' : ''} ${it.kind === 'jump' ? 'jump-order' : ''}`}>
            <div className="order-top">
              <span className="order-num" title={i === o.cur ? 'Ordem atual' : undefined}>
                {i === o.cur ? '▶' : i + 1}
              </span>
              <span className="order-name">
                {it.kind === 'depot' ? (
                  <>
                    <Wrench size={11} /> Manutenção em {it.name}
                  </>
                ) : it.kind === 'waypoint' ? (
                  <>
                    <Milestone size={11} /> Passar por {it.name}
                  </>
                ) : it.kind === 'jump' ? (
                  <>
                    <CornerDownRight size={11} /> Condicional
                  </>
                ) : it.via ? (
                  <>
                    <FastForward size={11} /> Passar direto por {it.name}
                  </>
                ) : (
                  <>Ir para {it.name}</>
                )}
              </span>
              <div className="order-actions">
                <button className="icon-btn xs" title="Ir para esta ordem agora" onClick={() => game.skipToOrder(key, i)}>
                  <SkipForward size={12} />
                </button>
                <button className="icon-btn xs" title="Subir" disabled={i === 0} onClick={() => game.moveOrder(key, i, -1)}>
                  <ArrowUp size={12} />
                </button>
                <button className="icon-btn xs" title="Descer" disabled={i === o.items.length - 1} onClick={() => game.moveOrder(key, i, 1)}>
                  <ArrowDown size={12} />
                </button>
                <button className="icon-btn xs danger" title="Remover ordem" onClick={() => game.removeOrder(key, i)}>
                  <X size={12} />
                </button>
              </div>
            </div>
            {it.kind === 'station' && (
              <div className="order-flags">
                {!it.via && (
                  <>
                    <select value={it.load} onChange={(e) => game.setOrder(key, i, { load: e.target.value as LoadModeUI })} className={it.load !== 'normal' ? 'set' : ''}>
                      {LOAD_OPTS.map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                    <select value={it.unload} onChange={(e) => game.setOrder(key, i, { unload: e.target.value as UnloadModeUI })} className={it.unload !== 'normal' ? 'set' : ''}>
                      {UNLOAD_OPTS.map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </>
                )}
                <button className={`chip ${it.via ? 'on' : ''}`} onClick={() => game.setOrder(key, i, { via: !it.via })} title="Passar direto pela estação, sem parar (só para escolher o caminho)">
                  <FastForward size={11} /> via
                </button>
              </div>
            )}
            {it.kind === 'jump' && <JumpRow k={key} i={i} it={it} count={o.items.length} />}
            {it.kind !== 'jump' && (
              <div className="order-time">
                <Clock size={10} /> viagem {days(it.travel)}
                {it.kind === 'station' && !it.via && (
                  <>
                    {' · '}espera
                    <input
                      type="number"
                      min={0}
                      max={120}
                      value={it.wait ?? ''}
                      placeholder="—"
                      onChange={(e) => game.setOrder(key, i, { wait: e.target.value === '' ? undefined : Math.max(0, Math.min(120, Number(e.target.value) || 0)) })}
                    />
                    d
                  </>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>

      <div className="order-buttons">
        <button className={`ghost-btn ${o.picking ? 'picking' : ''}`} onClick={() => game.setOrderPick(!o.picking)}>
          <Plus size={14} /> {o.picking ? PICK_HINT[o.vehicle] : isTrain ? 'Adicionar destino' : 'Adicionar ponto'}
        </button>
        {o.items.length > 0 && (
          <button className="ghost-btn" onClick={() => game.addJump(key)} title="Ordem condicional: saltar para outra ordem conforme carga, confiabilidade ou revisão">
            <CornerDownRight size={14} /> Condicional
          </button>
        )}
        {isTrain && (
          <button className="ghost-btn" onClick={() => game.reverseTrain(key)} title="Inverter o sentido do trem">
            <ArrowLeftRight size={14} /> Inverter
          </button>
        )}
        {o.items.length > 0 && (
          <button className="ghost-btn" onClick={() => game.clearOrders(key)} title="Apagar todas as ordens (deste veículo)">
            <Trash2 size={14} />
          </button>
        )}
      </div>

      <div className="depot-section">Horário</div>
      <div className="timetable">
        <label className="chip-toggle">
          <input type="checkbox" checked={o.autofill} onChange={(e) => game.setAutofill(key, e.target.checked)} /> Auto-preencher com os tempos reais
        </label>
        <div className="tt-status small">
          {o.cycle !== null && <span>Ciclo: {o.cycle} dias · </span>}
          {o.autofill ? (
            <span className="muted">gravando os tempos…</span>
          ) : late > 0.5 ? (
            <span className="late">Atrasado {days(late)}</span>
          ) : late < -0.5 ? (
            <span className="early">Adiantado {days(-late)} (espera na estação)</span>
          ) : (
            <span className="ontime">Em dia</span>
          )}
          {Math.abs(late) > 0.5 && (
            <button className="ghost-btn tiny" onClick={() => game.resetLateness(key)}>
              zerar
            </button>
          )}
        </div>
      </div>

      {o.others.length > 0 && (
        <>
          <div className="depot-section">Compartilhar</div>
          <div className="share-row">
            <select value={shareWith} onChange={(e) => setShareWith(e.target.value)}>
              <option value="">Escolha um veículo…</option>
              {o.others.map((v) => (
                <option key={v.key} value={v.key}>
                  {v.name}
                  {v.shared ? ' (compartilhando)' : ''}
                </option>
              ))}
            </select>
            <button className="ghost-btn" disabled={!shareWith} onClick={() => game.shareOrders(key, shareWith)} title="Usar a mesma lista de ordens (mudanças valem para os dois)">
              <Link2 size={12} /> Compartilhar
            </button>
            <button className="ghost-btn" disabled={!shareWith} onClick={() => game.copyOrders(key, shareWith)} title="Copiar as ordens (listas independentes)">
              Copiar
            </button>
          </div>
        </>
      )}
      <p className="muted small hint-text">
        {isTrain
          ? 'O trem percorre a lista em ciclo, passa direto pelas estações fora dela (e pelas "via"), calcula o caminho até o próximo destino e inverte na plataforma se preciso.'
          : 'O veículo percorre a lista em ciclo pela malha de ruas, parando só nos pontos das ordens.'}
      </p>
    </div>
  );
}
