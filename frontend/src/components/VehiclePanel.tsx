import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  BusFront,
  ChevronDown,
  Clock,
  CornerDownRight,
  FastForward,
  Hammer,
  Link2,
  MapPin,
  Milestone,
  Pause,
  Play,
  Plus,
  SkipForward,
  TrainFront,
  TriangleAlert,
  Trash2,
  Truck,
  Unlink,
  Navigation,
  Video,
  Warehouse,
  Wrench,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type { OrderAction } from '@engine/sim/orderEdit';
import type { CondVar, LoadMode, UnloadMode } from '@engine/sim/orders';
import { say } from '../device';
import { fmtDays, fmtEta, fmtInt, fmtMoney } from '../format';
import type { OrderRowData, VehiclePanelData } from '../types';
import { ConsistStrip } from './ConsistStrip';
import { Owned } from './SidePanels';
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
  onRename: (key: string, name: string) => void;
  /** chama para a oficina ou a garagem; já lá, abre a janela dela */
  onCallIn: (key: string) => void;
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
        <button className="ord-num" onClick={() => edit({ type: 'skipTo', i })} title={current ? 'Destino atual' : 'Ir já para esta ordem, com a carga que tiver'}>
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

/** Para onde o botão Pular manda: o próximo destino da lista, sem contar as condicionais (-1 = não há outro). */
function nextStop({ orders, cur }: VehiclePanelData) {
  for (let k = 1; k < orders.length; k++) {
    const i = (cur + k) % orders.length;
    if (orders[i].kind !== 'jump' && !orders[i].missing) return i;
  }
  return -1;
}

/** Janela do veículo: estado, comandos e ordens (rota, condicionais, compartilhamento e horário). */
export function VehiclePanel(p: VehiclePanelProps) {
  const { v } = p;
  const { row } = v;
  const [advanced, setAdvanced] = useState(false);
  const [from, setFrom] = useState('');
  const edit = (a: OrderAction) => p.onOrder(row.key, a);
  const isTrain = row.type === 'train';
  const Icon = isTrain ? TrainFront : row.type === 'bus' ? BusFront : Truck;
  const pct = row.capacity ? Math.min(100, (row.load / row.capacity) * 100) : 0;
  const late = Math.round(v.lateness * 10) / 10;
  const source = v.others.some((o) => o.key === from) ? from : '';
  // ônibus e caminhão não saem da garagem sem saber para onde ir
  const waiting = !isTrain && v.shop === 'here' && !v.orders.length;
  const next = nextStop(v);

  return (
    <Window
      className="veh-panel"
      tone={isTrain ? 'train' : 'road'}
      icon={<Icon size={20} />}
      title={row.name}
      sub={`${v.model}, até ${v.maxKmh} km/h`}
      onLocate={() => p.onLocate(row.key)}
      onRename={v.owner ? undefined : (name) => p.onRename(row.key, name)}
      onClose={p.onClose}
    >
      <ConsistStrip cars={row.cars} loads rows={3} />
      {v.owner && <Owned by={v.owner} />}
      {v.shop && !v.owner && (
        <button className="btn veh-change" onClick={() => p.onCallIn(row.key)} title={v.shop === 'away' ? `${isTrain ? 'O trem vai até o depósito mais próximo' : 'Ele vai até a garagem'} e espera lá dentro` : undefined}>
          {v.shop === 'going' ? <X size={16} /> : isTrain ? <Hammer size={16} /> : <Warehouse size={16} />}
          {`${v.shop === 'going' ? 'Cancelar a ida à' : v.shop === 'here' ? 'Abrir a' : 'Levar à'} ${isTrain ? 'oficina' : 'garagem'}`}
          {v.shop !== 'going' && <small>{isTrain && 'peças, '}duplicar, vender</small>}
        </button>
      )}

      <div className={`veh-status tone-${row.tone}`}>
        <span className="tone-dot" />
        <span>
          {row.status}
          {row.eta !== null && <small>{row.eta ? `Chega em ${fmtEta(row.eta)}` : 'Chegando'}</small>}
        </span>
        <b>{row.speedKmh} km/h</b>
      </div>
      {v.issues.map((text) => <p key={text} className="veh-issue"><TriangleAlert size={16} /><span>{text}</span></p>)}

      <div className="veh-stats">
        <div>
          <span>{row.mixed.length || !row.capacity ? 'Carga' : row.cargoName}</span>
          <b>{!row.capacity ? 'Sem vagões' : row.mixed.length ? `${Math.round(pct)}% cheio` : `${fmtInt(row.load)} de ${fmtInt(row.capacity)}`}</b>
          <i>
            {row.mixed.length
              ? row.mixed.map((c) => <em key={c.name} style={{ width: `${(c.load / row.capacity) * 100}%`, background: c.color }} />)
              : <em style={{ width: `${pct}%`, background: row.cargoColor }} />}
          </i>
        </div>
        <div title="Abaixo de 85% o veículo pode quebrar no caminho">
          <span>Confiabilidade</span>
          <b>{row.reliability}%</b>
          <i>
            <em style={{ width: `${row.reliability}%`, background: row.reliability < 60 ? '#ff7056' : row.reliability < 78 ? '#f5c04e' : '#7ce897' }} />
          </i>
        </div>
        <div title={`Nos últimos 12 meses, já sem o custo dele\nNeste mês: ${fmtMoney(row.month)}\nDesde a compra: ${fmtMoney(row.profit)}`}>
          <span>Lucro no ano</span>
          <b className={row.year > 0 ? 'pos' : row.year < 0 ? 'neg' : ''}>{fmtMoney(row.year)}</b>
          <small>{v.serviceIn < 0 ? 'Revisão vencida' : `Revisão em ${v.serviceIn} d`}</small>
        </div>
      </div>
      {v.running > 0 && <p className="muted veh-running" title="Pessoal, combustível e conservação. Guardado e parado não gasta">Custa {fmtMoney(v.running)} por dia rodando</p>}

      {row.mixed.length > 0 && (
        <ul className="veh-mixed">
          {row.mixed.map((c) => (
            <li key={c.name}><i className="cargo-dot" style={{ background: c.color }} />{c.name}<b>{fmtInt(c.load)} de {fmtInt(c.capacity)}{c.unit.length < 3 && ` ${c.unit}`}</b></li>
          ))}
        </ul>
      )}

      <div className="veh-cmds">
        {!v.owner && <button className={row.stopped ? 'go' : ''} onClick={() => p.onToggleStop(row.key)} disabled={waiting} title={waiting ? 'Escolha antes por onde ele passa' : undefined}>
          {row.stopped ? <Play size={16} /> : <Pause size={16} />}
          {row.stopped ? 'Partir' : 'Parar'}
        </button>}
        {isTrain && !v.owner && (
          <button onClick={() => p.onReverse(row.key)} disabled={row.inDepot}>
            <ArrowLeftRight size={16} />
            Inverter
          </button>
        )}
        {!v.owner && (
          <button onClick={() => p.onSendToDepot(row.key)} disabled={row.inDepot}>
            <Wrench size={16} />
            Revisar
          </button>
        )}
        <button className={p.following ? 'on' : ''} onClick={() => p.onFollow(p.following ? null : row.key)}>
          <Navigation size={16} />
          {p.following ? 'Seguindo' : 'Seguir'}
        </button>
        <button onClick={() => p.onRide(row.key)} title="Viajar na cabine (C)">
          <Video size={16} />
          Cabine
        </button>
      </div>

      {!v.owner && <Section
        title="Ordens"
        aside={
          <>
            {v.shared > 0 && (
              <button className="link-btn" onClick={() => edit({ type: 'unshare' })} title="Ficar com uma cópia própria da lista">
                <Unlink size={13} /> Separar de {v.shared} {v.shared === 1 ? 'veículo' : 'veículos'}
              </button>
            )}
            {next >= 0 && (
              <button className="ord-skip" onClick={() => edit({ type: 'skipTo', i: next })} title={`Ir já para ${v.orders[next].name}, com a carga que tiver`}>
                <SkipForward size={14} /> <span>{v.shared > 0 ? 'Pular' : `Pular para ${v.orders[next].name}`}</span>
              </button>
            )}
          </>
        }
      >
      {v.orders.length === 0 && (
        <p className="muted ord-empty">
          {isTrain
            ? 'Sem ordens o trem para em toda estação e escolhe o caminho ao acaso. Adicione pelo menos dois destinos.'
            : waiting
              ? say('Está na garagem, esperando a rota. Escolha pelo menos dois pontos e clique em Partir.')
              : 'Sem ordens ele volta para a garagem e espera lá. Adicione pelo menos dois pontos.'}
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
        <span>{v.picking ? say(PICK_HINT[row.type]) : 'Adicionar destino no mapa'}</span>
        {v.picking && <kbd>Esc</kbd>}
      </button>
      {v.orders.length === 0 && v.others.length > 0 && (
        <select className="ord-copy" value="" onChange={(e) => p.onCopyFrom(row.key, e.target.value, false)} aria-label="Copiar as ordens de outro veículo">
          <option value="">Ou copiar as ordens de outro…</option>
          {v.others.map((o) => <option key={o.key} value={o.key}>{o.name}{o.route && `: ${o.route}`}</option>)}
        </select>
      )}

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
                    {o.name}{o.route && `: ${o.route}`}{o.shared ? ' (compartilhando)' : ''}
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
      </Section>}
    </Window>
  );
}
