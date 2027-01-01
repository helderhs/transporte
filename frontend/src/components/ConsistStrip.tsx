import type { ReactNode } from 'react';
import { CARGO, type CargoId } from '@engine/economy/cargo';
import { ENGINE_IDS } from '@engine/sim/catalog';
import type { CarView } from '../types';
import { keep } from './keep';

const W = 46;
const H = 24;
const GAP = 1.5;

// as mesmas pinturas dos modelos 3D, com o preto clareado para aparecer no painel escuro
const IRON = '#5b6873';
const DARK = '#3c4751';
const GLASS = '#cfe3ee';
const ROOF = '#7c8893';
/** a cor da companhia, que ônibus e caminhão levam na rua */
const OWN = { fill: 'var(--company)' };

const Wheels = ({ at, r = 2.4, fill = '#8b98a3' }: { at: number[]; r?: number; fill?: string }) => (
  <>
    {at.map((x) => (
      <circle key={x} cx={x} cy={H - 1 - r} r={r} fill={fill} />
    ))}
  </>
);
const Frame = () => <rect x="1" y="17" width={W - 2} height="2.2" rx="0.6" fill={DARK} />;
const Windows = ({ from, n, w = 5, step = 7.4 }: { from: number; n: number; w?: number; step?: number }) => (
  <>
    {Array.from({ length: n }, (_, i) => (
      <rect key={i} x={from + i * step} y="8" width={w} height="4" rx="0.7" fill={GLASS} />
    ))}
  </>
);

/** Monte de carga a granel saindo da caçamba conforme enche. */
const Heap = ({ fill, color, x0 = 4, x1 = 42, y = 10 }: { fill: number; color: string; x0?: number; x1?: number; y?: number }) =>
  fill > 0.02 ? <path d={`M${x0} ${y} C${x0 + 6} ${y - 1 - fill * 7} ${x1 - 6} ${y - 1 - fill * 7} ${x1} ${y}z`} fill={color} /> : null;

/** Toras vistas de lado, uma fileira a mais conforme enche. */
const Logs = ({ fill, x0, x1, y }: { fill: number; x0: number; x1: number; y: number }) => (
  <>
    {Array.from({ length: Math.ceil(Math.min(1, fill) * 4 - 0.05) }, (_, i) => (
      <g key={i}>
        <rect x={x0 + (i % 2)} y={y - 2.6 * (i + 1)} width={x1 - x0 - 2} height="2.3" rx="0.5" fill={i % 2 ? '#8a5f3c' : '#a07248'} />
        <circle cx={x0 + 1 + (i % 2)} cy={y - 2.6 * i - 1.45} r="1.15" fill="#e3c08c" />
      </g>
    ))}
  </>
);

/** Bobinas de aço, uma a mais conforme enche. */
const Coils = ({ fill, at, y, r }: { fill: number; at: number[]; y: number; r: number }) => (
  <>
    {at.slice(0, Math.ceil(Math.min(1, fill) * at.length - 0.05)).map((x) => (
      <g key={x}>
        <circle cx={x} cy={y - r} r={r} fill="#aeb9c4" />
        <circle cx={x} cy={y - r} r={r * 0.38} fill={DARK} />
      </g>
    ))}
  </>
);

/** Gaiola de ripas com o gado dentro. */
const Cage = ({ fill, x0, x1, y0, y1 }: { fill: number; x0: number; x1: number; y0: number; y1: number }) => {
  const n = Math.round((x1 - x0) / 9);
  return (
    <>
      <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill="#4a3525" />
      {Array.from({ length: Math.ceil(Math.min(1, fill) * n - 0.05) }, (_, i) => (
        <path key={i} d={`M${x0 + 2 + i * 9} ${y1 - 1}v-5.6h5v-1.6h2.4v3h-1v4.2h-1.3v-2.6h-3.4v2.6z`} fill={['#f4f0e8', '#c98a5c', '#eadfcf', '#b5764a'][i % 4]} />
      ))}
      <path d={[0.12, 0.5, 0.88].map((t) => `M${x0} ${y0 + (y1 - y0) * t}H${x1}`).join('')} stroke="#b57d4b" strokeWidth="1.5" />
      <path d={Array.from({ length: n + 1 }, (_, i) => `M${x0 + 0.6 + (i * (x1 - x0 - 1.2)) / n} ${y0}V${y1}`).join('')} stroke="#8a5a36" strokeWidth="1.2" />
    </>
  );
};

/** Carga a granel: cor do monte e da caçamba. */
const BULK: Partial<Record<CargoId, [string, string]>> = {
  coal: ['#55606a', '#8d725c'],
  iron: ['#c2623d', '#93493d'],
  stone: ['#d6d0c1', '#71808d'],
  grain: ['#f6de82', '#d8b44c'],
  cane: ['#b5cf63', '#5c8d56'],
};
/** Vagões e baús fechados: corpo e faixa. */
const BOX: Partial<Record<CargoId, [string, string?]>> = { food: ['#e9eef0', '#4b9ac6'], coffee: ['#4f8a5e', '#e6d3ac'], roast: ['#7d4e37', '#e2bc52'] };
const TANK: Partial<Record<CargoId, [string, string]>> = { oil: ['#4a4a52', '#e0b13c'], fuel: ['#d5dbdf', '#d2503f'] };

function steam(cab: string, big: boolean): ReactNode {
  return (
    <>
      <rect x="4" y="7.5" width="26" height="8.5" rx="4" fill={IRON} />
      <rect x="4" y="7.5" width="5" height="8.5" rx="2.5" fill={DARK} />
      <path d="M7 8V3.2h-1V2h6v1.2h-1V8z" fill={DARK} />
      <path d="M18 7.8a2.4 2.4 0 0 1 4.8 0z" fill="#f0c65a" />
      <path d="M29 4h15v13H29z" fill={cab} />
      <rect x="27.5" y="2.6" width="17.5" height="2" rx="1" fill={ROOF} />
      <rect x="32.5" y="7" width="7.5" height="4.6" rx="0.8" fill={GLASS} />
      <path d="M4 17h41v1.8H6.2L1 21.6z" fill="#c8402f" />
      <Wheels at={big ? [17, 25.5, 34] : [17.5, 25.5, 33.5]} r={big ? 3.9 : 3.5} fill="#d06a52" />
      <Wheels at={big ? [6.5, 11, 42] : [9, 41]} r={2.1} />
    </>
  );
}

function diesel(body: string, stripe: string, sleek: boolean): ReactNode {
  return (
    <>
      <path d={sleek ? 'M2 17c0-6 4-12 12-12h28a2 2 0 0 1 2 2v10z' : 'M2 17V9.5L6 5h36a2 2 0 0 1 2 2v10z'} fill={body} />
      <path d={sleek ? 'M7.4 8.4 12 6.6v4.6H5.6z' : 'M5 9.4 7.4 6.6H12v4.6H5z'} fill={GLASS} />
      <rect x="2.4" y="13" width="41.6" height="1.7" fill={stripe} />
      <path d="M18 7.6h20M18 9.6h20" stroke="#0004" strokeWidth="1" />
      <Frame />
      <Wheels at={[7, 12.5, 33.5, 39]} />
    </>
  );
}

/** Carroceria do caminhão conforme a carga. */
function truckLoad(cargo: CargoId, fill: number): ReactNode {
  const deck = <path d="M15 5.4v12h29v-1.6H16.6V5.4z" fill="#5c8067" />;
  if (cargo === 'wood') return <><Logs fill={fill} x0={16} x1={44} y={16.6} />{deck}<path d="M25 7v9.6M34 7v9.6M42.6 7v9.6" stroke="#8b98a3" strokeWidth="1" /></>;
  if (cargo === 'steel') return <><Coils fill={fill} at={[24, 34]} y={16} r={4.4} />{deck}</>;
  if (cargo === 'cattle') return <Cage fill={fill} x0={15} x1={44} y0={5.6} y1={17.4} />;
  if (cargo === 'cement') return <><path d="M15 5.6h29v5l-4 7H19l-4-7z" fill="#c3c8c4" /><rect x="18" y="8.6" width="23" height="2" fill="#4a98a0" /></>;
  const tank = TANK[cargo];
  if (tank) return <><rect x="15" y="5.8" width="29" height="11" rx="5" fill={tank[0]} /><rect x="26.5" y="5.8" width="6" height="11" fill={tank[1]} /></>;
  const box = cargo === 'coffee' ? undefined : BOX[cargo];
  if (box) return <><rect x="15" y="4.6" width="29" height="13" rx="1" fill={box[0]} /><rect x="15" y="12" width="29" height="1.9" fill={box[1]} /></>;
  const [load, body] = BULK[cargo] ?? (cargo === 'coffee' ? ['#cdb483', '#4f8a5e'] : ['#d9cfb8', '#3a66a5']);
  return <><Heap fill={fill} color={load} x0={16} x1={43} y={9.5} /><path d="M15 9h29v9H15z" fill={body} /></>;
}

/** Locomotivas têm frente: de costas, aparecem viradas. */
const FACING: readonly CarView['spec'][] = ENGINE_IDS;

function draw(c: CarView): ReactNode {
  return c.flip && FACING.includes(c.spec) ? <g transform={`translate(${W} 0) scale(-1 1)`}>{body(c)}</g> : body(c);
}

function body(c: CarView): ReactNode {
  switch (c.spec) {
    case 'mogul':
      return steam('#35815a', false);
    case 'pacific':
      return steam('#6f7f8c', true);
    case 'u20':
      return diesel('#d2453a', '#f4eee2', false);
    case 'expresso':
      return diesel('#2f6fbe', '#f5c04e', true);
    case 'automotriz':
      return (
        <>
          <path d="M2 17V9c0-2.6 1.6-4 4-4h34c2.4 0 4 1.4 4 4v8z" fill="#36946f" />
          <Windows from={4.5} n={5} />
          <rect x="2" y="13.4" width="42" height="1.4" fill="#f4eee2" />
          <Frame />
          <Wheels at={[8, 13, 33, 38]} />
        </>
      );
    case 'coach': {
      const mail = c.cargo === 'mail';
      return (
        <>
          <rect x="1.5" y="5.5" width="43" height="12" rx="1.4" fill={mail ? '#cf4c3c' : '#a4463d'} />
          <rect x="1" y="4" width="44" height="2.4" rx="1.2" fill={ROOF} />
          {mail ? <rect x="4" y="8.4" width="38" height="3" fill="#f4eee0" /> : <Windows from={4.5} n={5} />}
          {mail && <path d="M17 6.4h12v10.6H17z" fill="#a93527" />}
          <Frame />
          <Wheels at={[8, 13, 33, 38]} />
        </>
      );
    }
    case 'hopper': {
      const [load, body] = BULK[c.cargo ?? 'coal'] ?? BULK.coal!;
      return (
        <>
          <Heap fill={c.fill} color={load} />
          <path d="M2 9.5h42l-2 8H4z" fill={body} />
          <path d="M13 9.5v8M23 9.5v8M33 9.5v8" stroke="#0003" strokeWidth="1.3" />
          <Frame />
          <Wheels at={[8, 13, 33, 38]} />
        </>
      );
    }
    case 'boxcar': {
      const [body, band] = BOX[c.cargo ?? 'goods'] ?? ['#ad6641'];
      return (
        <>
          <rect x="1.5" y="5" width="43" height="12.5" rx="0.8" fill={body} />
          <rect x="1" y="3.8" width="44" height="2" rx="1" fill={ROOF} />
          {band && <rect x="1.5" y="12.6" width="43" height="1.8" fill={band} />}
          <rect x="16.5" y="6.4" width="13" height="10.6" fill="#0002" />
          <path d="M23 6.4V17M7 6.4V17M39 6.4V17" stroke="#0003" strokeWidth="1.1" />
          <Frame />
          <Wheels at={[8, 13, 33, 38]} />
        </>
      );
    }
    case 'flatcar':
      return (
        <>
          {c.cargo === 'steel' ? <Coils fill={c.fill} at={[8.5, 18, 28, 37.5]} y={15.6} r={4.3} /> : <Logs fill={c.fill} x0={3} x1={43} y={15.6} />}
          <rect x="1.5" y="15.4" width="43" height="2" rx="0.6" fill="#5c8067" />
          <path d={c.cargo === 'steel' ? 'M3 12v4M13.2 12v4M23 12v4M32.8 12v4M43 12v4' : 'M7 6v10M18 6v10M28 6v10M39 6v10'} stroke="#8b98a3" strokeWidth="1.3" />
          <Frame />
          <Wheels at={[8, 13, 33, 38]} />
        </>
      );
    case 'stockcar':
      return (
        <>
          <Cage fill={c.fill} x0={2} x1={44} y0={5.4} y1={17} />
          <rect x="1" y="3.8" width="44" height="2" rx="1" fill="#7c8a75" />
          <Frame />
          <Wheels at={[8, 13, 33, 38]} />
        </>
      );
    case 'tanker': {
      const [body, band] = TANK[c.cargo ?? 'oil'] ?? TANK.oil!;
      return (
        <>
          <rect x="20" y="3.4" width="6" height="3" rx="0.8" fill={body} />
          <rect x="2.5" y="5.4" width="41" height="11" rx="5" fill={body} />
          <rect x="19.5" y="5.4" width="7" height="11" fill={band} />
          <path d="M7 8.2h32" stroke="#fff4" strokeWidth="1.1" />
          <Frame />
          <Wheels at={[8, 13, 33, 38]} />
        </>
      );
    }
    case 'silo':
      return (
        <>
          <path d="M2 5.4h42v4.4l-6 7.6H8L2 9.8z" fill="#c3c8c4" />
          <rect x="8" y="8.4" width="30" height="2.2" fill="#4a98a0" />
          <path d="M14 5.4v12M23 5.4v12M32 5.4v12" stroke="#0002" strokeWidth="1.3" />
          <path d="M9 5.4V4h5v1.4M20.5 5.4V4h5v1.4M32 5.4V4h5v1.4" fill={ROOF} />
          <Frame />
          <Wheels at={[8, 13, 33, 38]} />
        </>
      );
    case 'bus':
      return (
        <>
          <rect x="3" y="4" width="40" height="15" rx="2.6" style={OWN} />
          <Windows from={6} n={5} w={5.6} step={7.2} />
          <rect x="3" y="14" width="40" height="1.5" fill="#fff8" />
          <Wheels at={[11.5, 34.5]} r={3.1} fill={IRON} />
        </>
      );
    case 'truck':
      return (
        <>
          {truckLoad(c.cargo ?? 'goods', c.fill)}
          <path d="M2 19v-7l4-6h7.5v13z" style={OWN} />
          <path d="M4.6 11.6 7.4 7.4h3.8v4.2z" fill={GLASS} />
          <rect x="2" y="17.4" width="42" height="1.8" fill={DARK} />
          <Wheels at={[8, 31, 38.5]} r={3} fill={IRON} />
        </>
      );
  }
}

/** Uma peça só, com o pedaço de trilho e o engate dela: em fila, uma encosta na outra e formam o trem. */
export const CarDrawing = keep(({ car, hitched = false }: { car: CarView; hitched?: boolean }) => (
  <svg className="car-svg" viewBox={`${-GAP / 2} 0 ${W + GAP} ${H}`} aria-hidden="true">
    <path d={`M${-GAP / 2} ${H - 0.5}h${W + GAP}`} stroke="#fff" strokeOpacity="0.22" />
    {hitched && <path d="M-1.5 17.8h4" stroke={IRON} strokeWidth="1.4" />}
    {draw(car)}
  </svg>
));

/** largura do "×15" ao lado de uma peça que representa várias */
const countW = (n: number) => (n > 1 ? 14 + 8.5 * String(n).length : 0);

/** Junta as peças iguais que vão seguidas numa só, com a média da carga. */
function runs(cars: CarView[]) {
  const out: { car: CarView; n: number }[] = [];
  for (const c of cars) {
    const last = out[out.length - 1];
    if (last && last.car.spec === c.spec && last.car.cargo === c.cargo && (!FACING.includes(c.spec) || !last.car.flip === !c.flip)) last.car = { ...last.car, fill: (last.car.fill * last.n + c.fill) / ++last.n };
    else out.push({ car: { ...c }, n: 1 });
  }
  return out;
}

/**
 * Perfil da composição (locomotiva à esquerda). Com `loads`, cada vagão mostra embaixo o quanto está cheio.
 * Trem que não cabe em `rows` linhas de `perRow` peças sai resumido: "locomotiva ×3, vagão ×15".
 */
export const ConsistStrip = keep(({ cars, loads = false, perRow = 7, rows = 1 }: { cars: CarView[]; loads?: boolean; perRow?: number; rows?: number }) => {
  const all = cars.length <= perRow * rows ? cars.map((car) => ({ car, n: 1 })) : runs(cars);
  const lineW = perRow * (W + GAP) - GAP;
  const placed: { car: CarView; n: number; x: number; row: number }[] = [];
  let x = 0;
  let row = 0;
  let left = 0;
  for (const r of all) {
    const w = W + countW(r.n);
    if (x > 0 && x + w > lineW + 0.1) {
      if (row === rows - 1) {
        left += r.n;
        continue;
      }
      x = 0;
      row++;
    }
    if (left) left += r.n;
    else placed.push({ ...r, x, row });
    x += w + GAP;
  }
  // nem resumido coube: o fim da última linha diz quantas peças faltam
  if (left) left += placed.pop()!.n;
  const height = H + (loads ? 5 : 0);
  const step = height + 4;
  const n = placed[placed.length - 1].row + 1;
  const total = n > 1 || left ? lineW : placed.reduce((m, p) => Math.max(m, p.x + W + countW(p.n)), 0);
  const end = placed[placed.length - 1];
  return (
    <svg className={`strip ${n > 1 ? 'is-tall' : ''}`} viewBox={`0 0 ${total} ${n * step - 4}`} preserveAspectRatio="xMinYMid meet" aria-hidden="true">
      {left > 0 && <text x={end.x + W + countW(end.n) + 6} y={end.row * step + 16.5} className="strip-count">+{left}</text>}
      {placed.map(({ car: c, n: count, x: at, row: line }, i) => (
        <g key={i} transform={`translate(${at} ${line * step})`}>
          <path d={`M0 ${H - 0.5}h${W + GAP}`} stroke="#fff" strokeOpacity="0.22" />
          {at > 0 && placed[i - 1].n === 1 && <path d={`M${-GAP - 1} 17.8h${GAP + 2}`} stroke={IRON} strokeWidth="1.4" />}
          {draw(c)}
          {count > 1 && <text x={W + 2.5} y="16.5" className="strip-count">×{count}</text>}
          {loads && c.cargo && (
            <>
              <rect x="3" y={H + 2} width={W - 6} height="2.6" rx="1.3" fill="#fff" fillOpacity="0.15" />
              <rect x="3" y={H + 2} width={(W - 6) * Math.min(1, c.fill)} height="2.6" rx="1.3" fill={CARGO[c.cargo].css} />
            </>
          )}
        </g>
      ))}
    </svg>
  );
});
