import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  BusFront,
  ChevronDown,
  Clock,
  CornerDownRight,
  FastForward,
  Link2,
  MapPin,
  Milestone,
  Pause,
  Play,
  Plus,
  SkipForward,
  TrainFront,
  Trash2,
  Truck,
  Unlink,
  Navigation,
  Video,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { OrderAction } from '@engine/sim/orderEdit';
import type { CondVar, LoadMode, UnloadMode } from '@engine/sim/orders';
import { fmtDays, fmtEta, fmtMoney } from '../format';
import type { OrderRowData, VehiclePanelData } from '../types';
import { ConsistStrip } from './ConsistStrip';
import { Section, Window } from './Window';

const LOAD_OPTS: [LoadMode, string][] = [
  ['normal', 'Carregar o que houver'],
  ['full', 'Esperar carga completa'],
  ['none', 'Não carregar'],
];

const UNLOAD_OPTS: [UnloadMode, string][] = [
  ['normal', 'Descarregar se aceito'],
  ['unload', 'Descarregar tudo'],
  ['none', 'Não descarregar'],
];

const COND_OPTS: [CondVar, string][] = [
  ['load', 'carga'],
  ['reliability', 'confiabilidade'],
  ['service', 'revisão vencida'],
  ['always', 'sempre'],
];

const PICK_HINT = {
  train: 'Clique em estações, depósitos ou pontos de passagem',
  bus: 'Clique em pontos de ônibus ou garagens',
  truck: 'Clique em terminais de carga ou garagens',
};

export interface VehiclePanelProps {
  v: VehiclePanelData;
  onClose: () => void;
  onToggleStop: (key: string) => void;
  onReverse: (key: string) => void;
  onSendToDepot: (key: string) => void;
  onFollow: (key: string | null) => void;
  onRide: (key: string) => void;
  onLocate: (key: string) => void;
  onSell: (key: string) => void;
  onOrder: (key: string, a: OrderAction) => void;
  onPick: (on: boolean) => void;
  onCopyFrom: (key: string, from: string, share: boolean) => void;
  following: boolean;
}

const clampPct = (s: string) => Math.max(0, Math.min(100, Math.round(Number(s) || 0)));

function JumpEditor({ o, i, count, edit }: { o: OrderRowData; i: number; count: number; edit: (a: OrderAction) => void }) {
  const set = (patch: Extract<OrderAction, { type: 'set' }>['patch']) => edit({ type: 'set', i, patch });
  const numeric = o.cond === 'load' || o.cond === 'reliability';
  return (
    <div className="ord-opts">
      <span>ir à</span>
      <select value={o.target} onChange={(e) => set({ target: Number(e.target.value) })} aria-label="Ordem de destino do salto">
        {Array.from({ length: count }, (_, n) => (
          <option key={n} value={n} disabled={n === i}>
            ordem {n + 1}
          </option>
        ))}
      </select>
      <span>se</span>
      <select value={o.cond ?? 'always'} onChange={(e) => set({ cond: e.target.value as CondVar })} aria-label="Condição">
        {COND_OPTS.map(([k, l]) => (
          <option key={k} value={k}>
            {l}
          </option>
        ))}
      </select>
      {numeric && (
        <>
          <select value={o.cmp ?? 'lt'} onChange={(e) => set({ cmp: e.target.value as 'lt' | 'ge' })} aria-label="Comparação">
            <option value="lt">&lt;</option>
            <option value="ge">≥</option>
          </select>
          <input type="number" min={0} max={100} value={o.value ?? 0} onChange={(e) => set({ value: clampPct(e.target.value) })} aria-label="Porcentagem" />
          <span>%</span>
        </>
      )}
      {o.cond === 'service' && (
        <select value={o.cmp ?? 'lt'} onChange={(e) => set({ cmp: e.target.value as 'lt' | 'ge' })} aria-label="Revisão vencida?">
          <option value="lt">sim</option>
          <option value="ge">não</option>
        </select>
      )}
    </div>
  );
}

function OrderItem({ o, i, v, timetable, edit }: { o: OrderRowData; i: number; v: VehiclePanelData; timetable: boolean; edit: (a: OrderAction) => void }) {
  const [open, setOpen] = useState(false);
  const current = i === v.cur;
  const isStop = o.kind === 'station' && !o.via;
  const flags = [
    isStop && o.load !== 'normal' && LOAD_OPTS.find(([k]) => k === o.load)![1],
    isStop && o.unload !== 'normal' && UNLOAD_OPTS.find(([k]) => k === o.unload)![1],
  ].filter(Boolean);
  const editable = o.kind === 'station' || o.kind === 'jump';
  const expanded = editable && (open || o.kind === 'jump');

  return (
    <li className={`ord ${current ? 'current' : ''} ${o.missing ? 'missing' : ''}`}>
      <div className="ord-top">
        <button className="ord-num" onClick={() => edit({ type: 'skipTo', i })} title={current ? 'Destino atual' : 'Ir para esta ordem agora'}>
          <span>{i + 1}</span>
          <SkipForward size={11} />
        </button>
        <button className="ord-name" onClick={() => editable && setOpen(!open)} disabled={!editable || o.kind === 'jump'} title={editable ? 'Opções de carga e descarga' : undefined}>
          {o.kind === 'depot' && <Wrench size={12} />}
          {o.kind === 'waypoint' && <Milestone size={12} />}
          {o.kind === 'jump' && <CornerDownRight size={12} />}
          {o.kind === 'station' && o.via && <FastForward size={12} />}
          <span>
            {o.kind === 'jump' ? 'Condicional' : o.name}
            {o.missing && ' (demolido)'}
          </span>
          {o.kind === 'station' && <ChevronDown size={12} className={`ord-chev ${open ? 'open' : ''}`} />}
        </button>
        <div className="ord-acts">
          <button disabled={i === 0} onClick={() => edit({ type: 'move', i, d: -1 })} title="Subir">
            <ArrowUp size={12} />
          </button>
          <button disabled={i === v.orders.length - 1} onClick={() => edit({ type: 'move', i, d: 1 })} title="Descer">
            <ArrowDown size={12} />
          </button>
          <button className="bad" onClick={() => edit({ type: 'remove', i })} title="Remover ordem">
            <X size={12} />
          </button>
        </div>
      </div>
      {!expanded && flags.length > 0 && <div className="ord-flags">{flags.join(' · ')}</div>}
      {expanded && o.kind === 'jump' && <JumpEditor o={o} i={i} count={v.orders.length} edit={edit} />}
      {expanded && o.kind === 'station' && (
        <div className="ord-opts">
          {isStop && (
            <>
              <select value={o.load} onChange={(e) => edit({ type: 'set', i, patch: { load: e.target.value as LoadMode } })} aria-label="Carregamento">
                {LOAD_OPTS.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
              <select value={o.unload} onChange={(e) => edit({ type: 'set', i, patch: { unload: e.target.value as UnloadMode } })} aria-label="Descarga">
                {UNLOAD_OPTS.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </>
          )}
          <label className="ord-check">
            <input type="checkbox" checked={o.via} onChange={(e) => edit({ type: 'set', i, patch: { via: e.target.checked } })} />
            Passar sem parar
          </label>
        </div>
      )}
      {timetable && o.kind !== 'jump' && (
        <div className="ord-time">
          <Clock size={12} /> viagem {fmtDays(o.travel)}
          {isStop && (
            <>
              {' · espera '}
              <input
                type="number"
                min={0}
                max={120}
                placeholder="—"
                value={o.wait ?? ''}
                aria-label="Dias de espera"
                onChange={(e) =>
                  edit({ type: 'set', i, patch: { wait: e.target.value === '' ? undefined : Math.max(0, Math.min(120, Number(e.target.value) || 0)) } })
                }
              />
              {' d'}
            </>
          )}
        </div>
      )}
    </li>
  );
}

/** Janela do veículo: estado, comandos e ordens (rota, condicionais, compartilhamento e horário). */
export function VehiclePanel(p: VehiclePanelProps) {
  const { v } = p;
  const { row } = v;
  const [advanced, setAdvanced] = useState(false);
  const [from, setFrom] = useState('');
  // vender não tem volta: o primeiro clique só arma o botão
  const [selling, setSelling] = useState(false);
  useEffect(() => {
    if (!selling) return;
    const id = setTimeout(() => setSelling(false), 2500);
    return () => clearTimeout(id);
  }, [selling]);
  const edit = (a: OrderAction) => p.onOrder(row.key, a);
  const isTrain = row.type === 'train';
  const Icon = isTrain ? TrainFront : row.type === 'bus' ? BusFront : Truck;
  const pct = row.capacity ? Math.min(100, (row.load / row.capacity) * 100) : 0;
  const late = Math.round(v.lateness * 10) / 10;
  const source = v.others.some((o) => o.key === from) ? from : '';

  return (
    <Window
      className="veh-panel"
      tone={isTrain ? 'train' : 'road'}
      icon={<Icon size={20} />}
      title={row.name}
      sub={`${v.model}, até ${v.maxKmh} km/h`}
      onLocate={() => p.onLocate(row.key)}
      onClose={p.onClose}
    >
      <ConsistStrip cars={row.cars} loads />

      <div className={`veh-status tone-${row.tone}`}>
        <span className="tone-dot" />
        <span>
          {row.status}
          {row.eta !== null && <small>{row.eta ? `Chega em ${fmtEta(row.eta)}` : 'Chegando'}</small>}
        </span>
        <b>{row.speedKmh} km/h</b>
      </div>

      <div className="veh-stats">
        <div>
          <span>{row.cargoName}</span>
          <b>
            {row.load} de {row.capacity}
          </b>
          <i>
            <em style={{ width: `${pct}%`, background: row.cargoColor }} />
          </i>
        </div>
        <div title="Abaixo de 85% o veículo pode quebrar no caminho">
          <span>Confiabilidade</span>
          <b>{row.reliability}%</b>
          <i>
            <em style={{ width: `${row.reliability}%`, background: row.reliability < 60 ? '#ff7056' : row.reliability < 78 ? '#f5c04e' : '#7ce897' }} />
          </i>
        </div>
        <div>
          <span>Receita</span>
          <b className={row.profit > 0 ? 'pos' : ''}>{fmtMoney(row.profit)}</b>
          <small>{v.serviceIn < 0 ? 'Revisão vencida' : `Revisão em ${v.serviceIn} d`}</small>
        </div>
      </div>

      <div className="veh-cmds">
        <button className={row.stopped ? 'go' : ''} onClick={() => p.onToggleStop(row.key)}>
          {row.stopped ? <Play size={16} /> : <Pause size={16} />}
          {row.stopped ? 'Partir' : 'Parar'}
        </button>
        {isTrain && (
          <button onClick={() => p.onReverse(row.key)} disabled={row.inDepot}>
            <ArrowLeftRight size={16} />
            Inverter
          </button>
        )}
        <button onClick={() => p.onSendToDepot(row.key)} disabled={row.inDepot}>
          <Wrench size={16} />
          Revisar
        </button>
        <button className={p.following ? 'on' : ''} onClick={() => p.onFollow(p.following ? null : row.key)}>
          <Navigation size={16} />
          {p.following ? 'Seguindo' : 'Seguir'}
        </button>
        <button onClick={() => p.onRide(row.key)} title="Viajar na cabine (C)">
          <Video size={16} />
          Cabine
        </button>
        <button className={`bad ${selling ? 'armed' : ''}`} onClick={() => (selling ? p.onSell(row.key) : setSelling(true))}>
          <Trash2 size={16} />
          {selling ? 'Confirmar' : 'Vender'}
        </button>
      </div>

      <Section
        title="Ordens"
        aside={
          v.shared > 0 && (
            <button className="link-btn" onClick={() => edit({ type: 'unshare' })} title="Ficar com uma cópia própria da lista">
              <Unlink size={13} /> Separar de {v.shared} {v.shared === 1 ? 'veículo' : 'veículos'}
            </button>
          )
        }
      >
      {v.orders.length === 0 && (
        <p className="muted ord-empty">
          {isTrain
            ? 'Sem ordens o trem para em toda estação e escolhe o caminho ao acaso. Adicione pelo menos dois destinos.'
            : 'Sem ordens ele percorre sozinho todos os pontos que alcançar. Adicione destinos para fixar a rota.'}
        </p>
      )}
      {v.orders.length > 0 && (
        <ol className="ord-list">
          {v.orders.map((o, i) => (
            <OrderItem key={i} o={o} i={i} v={v} timetable={advanced} edit={edit} />
          ))}
        </ol>
      )}

      <button className={`ord-add ${v.picking ? 'picking' : ''}`} onClick={() => p.onPick(!v.picking)}>
        {v.picking ? <MapPin size={16} /> : <Plus size={16} />}
        <span>{v.picking ? PICK_HINT[row.type] : 'Adicionar destino no mapa'}</span>
        {v.picking && <kbd>Esc</kbd>}
      </button>

      <button className="adv-toggle" onClick={() => setAdvanced(!advanced)} aria-expanded={advanced}>
        <ChevronDown size={15} className={advanced ? 'open' : ''} /> Horário, condições e compartilhamento
      </button>
      {advanced && (
        <div className="adv">
          <label className="ord-check">
            <input type="checkbox" checked={v.autofill} onChange={(e) => edit({ type: 'autofill', on: e.target.checked })} />
            Preencher o horário com os tempos reais
          </label>
          <div className="adv-row muted">
            {v.autofill ? 'Gravando os tempos…' : late > 0.5 ? `Atrasado ${fmtDays(late)}` : late < -0.5 ? `Adiantado ${fmtDays(-late)}` : 'Em dia'}
            {v.cycle !== null && ` · ciclo de ${v.cycle} dias`}
            {Math.abs(late) > 0.5 && (
              <button className="link-btn" onClick={() => edit({ type: 'resetLateness' })}>
                zerar
              </button>
            )}
          </div>
          <div className="adv-row">
            <button className="btn" disabled={!v.orders.length} onClick={() => edit({ type: 'addJump' })}>
              <CornerDownRight size={14} /> Ordem condicional
            </button>
            <button className="btn" disabled={!v.orders.length} onClick={() => edit({ type: 'clear' })}>
              <Trash2 size={14} /> Limpar ordens
            </button>
          </div>
          {v.others.length > 0 && (
            <div className="adv-row">
              <select value={source} onChange={(e) => setFrom(e.target.value)} aria-label="Veículo de origem das ordens">
                <option value="">Ordens de outro veículo…</option>
                {v.others.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.name}
                    {o.shared ? ' (compartilhando)' : ''}
                  </option>
                ))}
              </select>
              <button className="btn" disabled={!source} onClick={() => p.onCopyFrom(row.key, source, true)} title="Usar a mesma lista: mudanças valem para os dois">
                <Link2 size={14} /> Usar
              </button>
              <button className="btn" disabled={!source} onClick={() => p.onCopyFrom(row.key, source, false)} title="Copiar para uma lista própria">
                Copiar
              </button>
            </div>
          )}
        </div>
      )}
      </Section>
    </Window>
  );
}
