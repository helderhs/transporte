import { ChevronLeft, ChevronRight, Copy, CopyPlus, FlipHorizontal2, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { CARGO, CARGO_IDS, type CargoGroup, type CargoId } from '@engine/economy/cargo';
import { cargoRoute } from '@engine/economy/Economy';
import { assemblyCost, assemblyIssue, CAR_SPECS, ENGINE_IDS, isEngine, newPiece, presetPieces, REFIT_COST, TRAIN_PRESETS, WAGON_IDS, type CarSpecId, type Piece, type TrainKind } from '@engine/sim/catalog';
import { HILL, KMH_PER_TILE, trainSpecs } from '@engine/sim/Train';
import type { WorldSettings } from '@engine/game/settings';
import { say, TOUCH } from '../device';
import { fmtInt, fmtMoney } from '../format';
import type { CarView, VehicleRowData, WorkshopData } from '../types';
import { CarDrawing } from './ConsistStrip';
import { useForm } from './Sheet';
import { useArmed } from './useArmed';
import { Modal } from './Window';

// ------------------------------------------------------------ prateleira de peças

interface Part {
  spec: CarSpecId;
  cargo: CargoId | null;
  title: string;
  line: string;
  hint: (rules: WorldSettings) => string;
}

const kmh = (speed: number) => `${Math.round(speed * KMH_PER_TILE)} km/h`;

const ENGINES = ENGINE_IDS.map((id): Part => {
  const s = CAR_SPECS[id];
  const cargo = newPiece(id).cargo;
  return {
    spec: id,
    cargo,
    title: s.name,
    line: `${fmtInt(s.power)} hp, até ${kmh(s.speed)}`,
    hint: () => `${s.blurb}\n${s.weight} t, confiabilidade de ${s.reliability}%${cargo ? `, leva ${s.capacity[cargo]} ${CARGO[cargo].unit}` : ''}`,
  };
});

/** um vagão por carga (dois, quando a carga vai em dois tipos de vagão) */
const wagonsFor = (cargo: CargoId): Part[] => {
  const fits = WAGON_IDS.filter((id) => CAR_SPECS[id].capacity[cargo]);
  return fits.map((id) => {
    const s = CAR_SPECS[id];
    const room = `${s.capacity[cargo]} ${CARGO[cargo].unit}`;
    return {
      spec: id,
      cargo,
      title: CARGO[cargo].name,
      // a mesma carga em dois vagões: diz o que muda de um para o outro
      line: fits.length < 2 ? room : `${room}, ${fits.some((o) => CAR_SPECS[o].speed !== s.speed) ? `até ${kmh(s.speed)}` : id === 'boxcar' ? 'fechado' : 'aberto'}`,
      hint: (rules) => {
        const { from, to } = cargoRoute(cargo, rules);
        return `${s.name}, até ${kmh(s.speed)}\nDe: ${from.join(', ')}\nPara: ${to.join(', ')}`;
      },
    };
  });
};

const shelf = (group: CargoGroup) => CARGO_IDS.filter((c) => CARGO[c].group === group).flatMap(wagonsFor);

const SHELVES: { label: string; parts: Part[] }[] = [
  { label: 'Locomotivas', parts: ENGINES },
  { label: 'Pessoas', parts: shelf('people') },
  { label: 'Matéria-prima', parts: shelf('raw') },
  { label: 'Produtos', parts: shelf('product') },
];

const STEPS = [1, 2, 3];

// ------------------------------------------------------------ montagem

interface Item extends Piece {
  id: number;
}

/** onde a peça arrastada vai entrar: antes ou depois da peça `i` */
interface Slot {
  i: number;
  after: boolean;
}

type Held = { ids: number[] } | { part: Part };

let nextId = 1;
const items = (pieces: readonly Piece[]): Item[] => pieces.map((p) => ({ ...p, id: nextId++ }));
const plain = ({ id: _, ...piece }: Item): Piece => piece;
const view = (p: Pick<Piece, 'spec' | 'cargo' | 'flip'>): CarView => ({ spec: p.spec, cargo: p.cargo, flip: p.flip, fill: 0.8 });
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** o que estava sendo montado, para fechar sem querer não custar o trabalho (`like` = trem de onde copiar as ordens) */
let draft: { id: string; pieces: Piece[]; like: string | null } | null = null;

const copyOf = (cars: readonly Pick<CarView, 'spec' | 'cargo' | 'flip'>[]): Piece[] => cars.map((c) => ({ ...newPiece(c.spec as CarSpecId, c.cargo ?? undefined), flip: !!c.flip }));

/** Peça mais perto do mouse, com folga em volta da linha de trilho (null = longe do trem). */
function slotAt(box: HTMLElement, x: number, y: number): Slot | null {
  const r = box.getBoundingClientRect();
  if (x < r.left - 30 || x > r.right + 30 || y < r.top - 30 || y > r.bottom + 30) return null;
  let best: Slot = { i: 0, after: false };
  let bestD = Infinity;
  box.querySelectorAll('.ws-car').forEach((el, i) => {
    const q = el.getBoundingClientRect();
    const cx = (q.left + q.right) / 2;
    const d = Math.max(q.top - y, y - q.bottom, 0) * 1000 + Math.abs(x - cx);
    if (d < bestD) {
      bestD = d;
      best = { i, after: x > cx };
    }
  });
  return best;
}

export interface WorkshopProps {
  shop: WorkshopData;
  rules: WorldSettings;
  money: number;
  fleet: VehicleRowData[];
  /** `twinOf`: é um trem novo, cópia deste no nome e, se `withOrders`, nas ordens */
  onDone: (pieces: Piece[], twinOf?: string, withOrders?: boolean) => void;
  onSell: (key: string) => void;
  onClose: () => void;
}

/**
 * Oficina do depósito: o trem em cima, montado peça por peça até o tamanho que o mundo permite; as peças à venda embaixo.
 * Com um trem que já existe, é também o único lugar onde ele é duplicado ou vendido.
 */
export function Workshop({ shop, rules, money, fleet, onDone, onSell, onClose }: WorkshopProps) {
  const { train } = shop;
  const today = train?.cars ?? [];
  const id = train ? `${train.key} ${today.map((c) => `${c.spec}.${c.cargo}.${c.flip}`).join()}` : 'novo';
  const original = () => today.map((c, own): Piece => ({ spec: c.spec, cargo: c.cargo, flip: c.flip, own }));
  const form = useForm();
  const [cars, setCars] = useState(() => items(draft?.id === id ? draft.pieces : original()));
  const [like, setLike] = useState(draft?.id === id ? draft.like : null);
  const [withOrders, setWithOrders] = useState(true);
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  const [step, setStep] = useState(1);
  const [held, setHeld] = useState<Held | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  /** última peça clicada, para o Shift escolher daqui até ali */
  const anchor = useRef(0);
  /** o clique que o navegador manda depois de soltar uma peça arrastada não conta */
  const dropped = useRef(false);

  // trem bem comprido passa da caixa: ela acompanha o fim, que é onde os vagões entram
  const size = useRef(cars.length);
  useEffect(() => {
    if (cars.length > size.current) box.current?.scrollTo({ top: box.current.scrollHeight });
    size.current = cars.length;
  }, [cars.length]);

  const change = (next: Item[], from = like) => {
    draft = { id, pieces: next.map(plain), like: from };
    setCars(next);
    setLike(from);
  };

  const picked = cars.filter((c) => chosen.has(c.id));

  // ---- pôr, tirar, mudar

  const insert = (part: Part, n: number, at?: number) => {
    const fresh = items(Array.from({ length: n }, () => newPiece(part.spec, part.cargo)));
    let k = at;
    if (k === undefined) {
      // locomotiva vai para junto das da frente; vagão, para o fim, antes de uma locomotiva que empurre
      let lead = 0;
      while (lead < cars.length && isEngine(cars[lead].spec)) lead++;
      k = cars.length;
      while (k > lead && isEngine(cars[k - 1].spec)) k--;
      if (isEngine(part.spec)) k = lead;
    }
    change([...cars.slice(0, k), ...fresh, ...cars.slice(k)]);
  };

  const remove = () => {
    if (!picked.length) return;
    const first = cars.indexOf(picked[0]);
    const rest = cars.filter((c) => !chosen.has(c.id));
    change(rest);
    // a vizinha fica escolhida: dá para tirar várias seguidas sem mexer o mouse
    const next = picked.length === 1 ? (rest[first] ?? rest[first - 1]) : undefined;
    setChosen(new Set(next && [next.id]));
  };

  /** Põe as peças no lugar `at` (contado antes de tirá-las de onde estão). */
  const move = (ids: ReadonlySet<number>, at: number) => {
    const rest = cars.filter((c) => !ids.has(c.id));
    const k = at - cars.slice(0, at).filter((c) => ids.has(c.id)).length;
    change([...rest.slice(0, k), ...cars.filter((c) => ids.has(c.id)), ...rest.slice(k)]);
  };

  const shift = (d: -1 | 1) => {
    const at = cars.map((c, i) => (chosen.has(c.id) ? i : -1)).filter((i) => i >= 0);
    move(chosen, d < 0 ? Math.max(0, at[0] - 1) : Math.min(cars.length, at[at.length - 1] + 2));
  };

  const patch = (p: (c: Item) => Partial<Piece>) => change(cars.map((c) => (chosen.has(c.id) ? { ...c, ...p(c) } : c)));

  const repeat = () => {
    const last = cars.indexOf(picked[picked.length - 1]) + 1;
    const copies = items(picked.map((c) => ({ ...plain(c), own: null })));
    change([...cars.slice(0, last), ...copies, ...cars.slice(last)]);
    setChosen(new Set(copies.map((c) => c.id)));
  };

  const choose = (e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }, i: number) => {
    const c = cars[i];
    if (e.shiftKey) {
      const [a, b] = [Math.min(anchor.current, i), Math.max(anchor.current, i)];
      setChosen(new Set(cars.slice(a, b + 1).map((x) => x.id)));
      return;
    }
    anchor.current = i;
    if (e.ctrlKey || e.metaKey) {
      const next = new Set(chosen);
      if (!next.delete(c.id)) next.add(c.id);
      setChosen(next);
    } else setChosen(new Set(chosen.size === 1 && chosen.has(c.id) ? [] : [c.id]));
  };

  // na fase de captura: Esc solta as peças escolhidas antes de fechar a oficina
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (!chosen.size || (e.target as HTMLElement | null)?.matches?.('select')) return;
    if (e.key === 'Escape') setChosen(new Set());
    else if (e.key === 'Delete' || e.key === 'Backspace') remove();
    else return;
    e.stopPropagation();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, []);

  // ---- arrastar

  /** Segurar e mover uma peça: do trem para outro lugar dele, ou da prateleira direto para onde ela vai. */
  const grab = (e: ReactPointerEvent, what: Held) => {
    dropped.current = false;
    // com o dedo, arrastar rola a tela: a peça muda de lugar pelas setas
    if (e.button !== 0 || e.pointerType === 'touch') return;
    const from = { x: e.clientX, y: e.clientY };
    let at: Slot | null = null;
    let moving = false;
    const onMove = (m: PointerEvent) => {
      if (!moving && Math.hypot(m.clientX - from.x, m.clientY - from.y) < 6) return;
      moving = true;
      setHeld(what);
      at = box.current && slotAt(box.current, m.clientX, m.clientY);
      setSlot((s) => (s?.i === at?.i && s?.after === at?.after ? s : at));
      // direto no elemento: a tela não precisa ser refeita a cada passo do mouse
      const place = () => ghost.current && (ghost.current.style.transform = `translate(${m.clientX}px, ${m.clientY}px)`);
      if (!place()) requestAnimationFrame(place);
    };
    const end = (u: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      if (!moving) return;
      dropped.current = true;
      setHeld(null);
      setSlot(null);
      if (!at || u.type === 'pointercancel') return;
      const k = cars.length ? at.i + (at.after ? 1 : 0) : 0;
      if ('part' in what) insert(what.part, step, k);
      else move(new Set(what.ids), k);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  // ---- contas

  const specs = useMemo(() => (cars.length ? trainSpecs(cars) : null), [cars]);
  const issue = assemblyIssue(cars, rules.maxCars);
  const cost = assemblyCost(cars, today, rules.trainCost);
  const short = cost - money;
  const same = !!train && cars.length === today.length && cars.every((c, i) => c.own === i && c.cargo === today[i].cargo && c.flip === today[i].flip);
  const engines = cars.filter((c) => isEngine(c.spec)).length;

  const first = picked[0];
  const cargos = first && picked.every((c) => c.spec === first.spec) ? (Object.keys(CAR_SPECS[first.spec].capacity) as CargoId[]) : [];
  const twins = first && picked.every((c) => c.spec === first.spec && c.cargo === first.cargo) ? cars.filter((c) => c.spec === first.spec && c.cargo === first.cargo) : [];
  const turnable = picked.some((c) => isEngine(c.spec) && c !== cars[0]);
  const trains = fleet.filter((v) => v.type === 'train');
  const inHand = held && ('part' in held ? Array.from({ length: step }, () => view({ ...held.part, flip: false })) : cars.filter((c) => held.ids.includes(c.id)).map(view));

  const copyFrom = (value: string) => {
    const own = trains.find((t) => t.key === value);
    change(items(own ? copyOf(own.cars) : presetPieces(value as TrainKind)), own?.key ?? null);
    setWithOrders(true);
    setChosen(new Set());
  };
  const twin = trains.find((t) => t.key === like);
  const source = twin?.orders ? twin : undefined;

  const go = () => {
    draft = null;
    onDone(cars.map(plain), twin?.key, withOrders);
  };

  const twinCost = train ? assemblyCost(copyOf(today), [], rules.trainCost) : 0;
  const sale = useArmed(() => {
    draft = null;
    onSell(train!.key);
  });

  return (
    <Modal title={train ? `${train.name} na oficina` : 'Montar um trem'} className="workshop" onClose={onClose}>
      <div
        className="ws"
        onClickCapture={(e) => {
          if (!dropped.current) return;
          dropped.current = false;
          e.stopPropagation();
        }}
      >
        <div className={`ws-train ${held ? 'is-target' : ''} ${cars.length ? '' : 'is-empty'} ${cars.length > 28 ? 'is-long' : ''}`} ref={box} onClick={(e) => e.target === e.currentTarget && setChosen(new Set())}>
          {cars.map((c, i) => (
            <button
              key={c.id}
              className={`ws-car ${chosen.has(c.id) ? 'on' : ''} ${held && 'ids' in held && held.ids.includes(c.id) ? 'held' : ''} ${slot?.i === i ? (slot.after ? 'drop-after' : 'drop-before') : ''}`}
              aria-pressed={chosen.has(c.id)}
              aria-label={`${i + 1}: ${CAR_SPECS[c.spec].name}${c.cargo ? `, ${CARGO[c.cargo].name}` : ''}`}
              onPointerDown={(e) => grab(e, { ids: chosen.has(c.id) ? picked.map((x) => x.id) : [c.id] })}
              onClick={(e) => choose(e, i)}
            >
              <CarDrawing car={view({ ...c, flip: c.flip && i > 0 })} hitched={i > 0} />
              {c.cargo && <i style={{ background: CARGO[c.cargo].css }} />}
            </button>
          ))}
          {!cars.length && <p>{say('Clique nas peças à venda, começando por uma locomotiva.')}</p>}
        </div>

        <div className="ws-bar">
          {first ? (
            <>
              <b>{picked.length === 1 ? `${CAR_SPECS[first.spec].name}${first.cargo ? `, ${CARGO[first.cargo].name.toLowerCase()}` : ''}` : `${picked.length} peças escolhidas`}</b>
              {twins.length > picked.length && <button className="link-btn" onClick={() => setChosen(new Set(twins.map((c) => c.id)))}>Escolher as {twins.length} iguais</button>}
              <span className="ws-acts">
                {cargos.length > 1 && (
                  <select
                    value={twins.length ? first.cargo! : ''}
                    onChange={(e) => patch(() => ({ cargo: e.target.value as CargoId }))}
                    aria-label="Carga"
                    title={picked.some((c) => c.own !== null) ? `Trocar a carga de um vagão que já é seu custa ${fmtMoney(REFIT_COST * rules.trainCost)}, e o que ele tem a bordo se perde` : undefined}
                  >
                    {!twins.length && <option value="" disabled>Cargas diferentes</option>}
                    {cargos.map((c) => <option key={c} value={c}>{CARGO[c].name}</option>)}
                  </select>
                )}
                <button className="btn" onClick={() => shift(-1)} disabled={chosen.has(cars[0].id)} data-tip="Para a frente" aria-label="Para a frente"><ChevronLeft size={16} /></button>
                <button className="btn" onClick={() => shift(1)} disabled={chosen.has(cars[cars.length - 1].id)} data-tip="Para trás" aria-label="Para trás"><ChevronRight size={16} /></button>
                {turnable && <button className="btn" onClick={() => patch((c) => (isEngine(c.spec) ? { flip: !c.flip } : {}))}><FlipHorizontal2 size={14} /> Virar</button>}
                <button className="btn" onClick={repeat}><CopyPlus size={14} /> Repetir</button>
                <button className="btn" onClick={remove}><Trash2 size={14} /> Tirar</button>
              </span>
            </>
          ) : (
            <span className="muted">{TOUCH ? `${cars.length ? 'Toque' : 'Depois, toque'} numa peça do trem para trocar a carga, mudar de lugar, repetir ou tirar.` : cars.length ? 'Clique numa peça para trocar a carga, repetir ou tirar. Arraste para mudar de lugar.' : 'Também dá para arrastar a peça até o trilho.'}</span>
          )}
        </div>

        <dl className="ws-specs">
          <div>
            <dt>Tamanho</dt>
            <dd>{specs ? count(Math.ceil(specs.length), 'quadro', 'quadros') : '—'}</dd>
            <small>para caber na estação</small>
          </div>
          <div>
            <dt>Velocidade</dt>
            <dd>{specs?.power ? kmh(specs.flat) : '—'}</dd>
            <small>{!specs?.power ? 'com os vagões cheios' : specs.maxSpeed - specs.flat > 0.06 ? `cheio; vazio, até ${kmh(specs.maxSpeed)}` : cars.some((c) => c.spec !== specs.slowest) ? `limite: ${CAR_SPECS[specs.slowest].name}` : 'mesmo cheio'}</small>
          </div>
          <div className={specs?.power && specs.climb < 0.5 ? 'bad' : ''}>
            <dt>Na subida</dt>
            <dd>{specs?.power ? kmh(specs.climb) : '—'}</dd>
            <small>{specs?.power && specs.climb < 0.5 ? 'falta força: ponha mais uma locomotiva' : `cheio, morro de altura ${HILL}`}</small>
          </div>
          <div>
            <dt>Força e peso</dt>
            <dd>{specs ? `${fmtInt(specs.power)} hp` : '—'}</dd>
            <small>{specs ? `para ${fmtInt(Math.round(specs.mass))} t, cheio` : 'das locomotivas'}</small>
          </div>
          <div className="ws-loads">
            <dt>Leva</dt>
            <dd>
              {(Object.entries(specs?.capacity ?? {}) as [CargoId, number][]).map(([c, n]) => (
                <span key={c}><i className="cargo-dot" style={{ background: CARGO[c].css }} />{fmtInt(n)} {CARGO[c].unit === CARGO[c].name.toLowerCase() ? CARGO[c].unit : `${CARGO[c].unit} de ${CARGO[c].name.toLowerCase()}`}</span>
              ))}
              {!Object.keys(specs?.capacity ?? {}).length && '—'}
            </dd>
          </div>
        </dl>

        <div className="ws-shop">
          <header>
            <h3>Peças</h3>
            {!train && (
              <select value="" onChange={(e) => copyFrom(e.target.value)} aria-label="Começar de um trem pronto">
                <option value="">{form === 'wide' ? 'Trem pronto…' : 'Começar de um trem pronto…'}</option>
                {trains.length > 0 && (
                  <optgroup label="Duplicar um dos seus">
                    {trains.map((t) => <option key={t.key} value={t.key}>{t.name}, {count(t.cars.length, 'peça', 'peças')}</option>)}
                  </optgroup>
                )}
                <optgroup label="Modelos">
                  {(Object.keys(TRAIN_PRESETS) as TrainKind[]).map((k) => <option key={k} value={k}>{TRAIN_PRESETS[k].label}</option>)}
                </optgroup>
              </select>
            )}
            <span className="muted">Adicionar de cada vez</span>
            <div className="seg">
              {STEPS.map((n) => <button key={n} className={n === step ? 'active' : ''} aria-pressed={n === step} onClick={() => setStep(n)}>{n}</button>)}
            </div>
          </header>
          {SHELVES.map((s) => (
            <section key={s.label}>
              <h4>{s.label}</h4>
              <div>
                {s.parts.map((p) => (
                  <button key={p.spec + p.cargo} className="ws-part" title={p.hint(rules)} onPointerDown={(e) => grab(e, { part: p })} onClick={() => insert(p, step)}>
                    <CarDrawing car={view({ ...p, flip: false })} />
                    <b>{p.title}</b>
                    <span>{p.line}</span>
                    <em>{fmtMoney(CAR_SPECS[p.spec].cost * rules.trainCost)}</em>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>

        <footer>
          <span>
            {cars.length > 0 && <b>{[engines && count(engines, 'locomotiva', 'locomotivas'), cars.length - engines && count(cars.length - engines, 'vagão', 'vagões')].filter(Boolean).join(' e ')}</b>}
            {cars.length > 0 && issue && <em>{issue}</em>}
            {!issue && short > 0 ? <em>Faltam {fmtMoney(short)}</em> : <span className="muted">Em caixa: {fmtMoney(money)}</span>}
          </span>
          {source && (
            <label className="ord-check">
              <input type="checkbox" checked={withOrders} onChange={(e) => setWithOrders(e.target.checked)} />
              Com {source.orders === 1 ? 'a ordem' : `as ${source.orders} ordens`} do {source.name}
            </label>
          )}
          {(train ? !same : cars.length > 0) && (
            <button className="link-btn" onClick={() => { change(items(original()), null); setChosen(new Set()); }}>{train ? 'Voltar como estava' : 'Esvaziar'}</button>
          )}
          {same ? (
            <>
              <button className={`btn ws-deal bad ${sale.armed ? 'armed' : ''}`} onClick={sale.press}>
                <Trash2 size={16} /> {sale.armed ? 'Confirmar a venda' : `Vender por ${fmtMoney(today.reduce((s, c) => s + c.value, 0))}`}
              </button>
              <button
                className="btn ws-deal"
                disabled={twinCost > money}
                title={twinCost > money ? `Faltam ${fmtMoney(twinCost - money)}` : 'Compra outro trem igual, com o mesmo nome e as mesmas ordens'}
                onClick={() => onDone(copyOf(today), train!.key)}
              >
                <Copy size={16} /> Duplicar por {fmtMoney(twinCost)}
              </button>
            </>
          ) : (
            <button className="ws-go" disabled={!!issue || short > 0} onClick={go}>
              {!train ? (cars.length ? `Comprar por ${fmtMoney(cost)}` : 'Comprar') : cost > 0 ? `Trocar e pagar ${fmtMoney(cost)}` : cost < 0 ? `Trocar e receber ${fmtMoney(-cost)}` : 'Trocar'}
            </button>
          )}
        </footer>
      </div>

      {inHand && (
        <div ref={ghost} className={`ws-ghost ${slot ? '' : 'off'}`} style={{ '--n': Math.min(3, inHand.length) } as CSSProperties}>
          {inHand.slice(0, 3).map((c, i) => <CarDrawing key={i} car={c} hitched={i > 0} />)}
          {inHand.length > 3 && <b>+{inHand.length - 3}</b>}
        </div>
      )}
    </Modal>
  );
}
