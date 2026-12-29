import type { ReactNode } from 'react';
import { CARGO, type CargoId } from '@engine/economy/cargo';
import type { CarView } from '../types';

const W = 46;
const H = 24;
const GAP = 1.5;

// as mesmas pinturas dos modelos 3D, com o preto clareado para aparecer no painel escuro
const IRON = '#5b6873';
const DARK = '#3c4751';
const GLASS = '#cfe3ee';
const ROOF = '#7c8893';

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

const HEAP: Partial<Record<CargoId, string>> = { coal: '#55606a', grain: '#f6de82', goods: '#c98a5c' };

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

function draw(c: CarView): ReactNode {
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
      const grain = c.cargo === 'grain';
      return (
        <>
          <Heap fill={c.fill} color={HEAP[c.cargo ?? 'coal'] ?? '#55606a'} />
          <path d="M2 9.5h42l-2 8H4z" fill={grain ? '#d8b44c' : '#8d725c'} />
          <path d="M13 9.5v8M23 9.5v8M33 9.5v8" stroke="#0003" strokeWidth="1.3" />
          <Frame />
          <Wheels at={[8, 13, 33, 38]} />
        </>
      );
    }
    case 'boxcar':
      return (
        <>
          <rect x="1.5" y="5" width="43" height="12.5" rx="0.8" fill="#ad6641" />
          <rect x="1" y="3.8" width="44" height="2" rx="1" fill={ROOF} />
          <rect x="16.5" y="6.4" width="13" height="10.6" fill="#8d4f2f" />
          <path d="M23 6.4V17M7 6.4V17M39 6.4V17" stroke="#0003" strokeWidth="1.1" />
          <Frame />
          <Wheels at={[8, 13, 33, 38]} />
        </>
      );
    case 'bus':
      return (
        <>
          <rect x="3" y="4" width="40" height="15" rx="2.6" fill="#f5c04e" />
          <Windows from={6} n={5} w={5.6} step={7.2} />
          <rect x="3" y="14" width="40" height="1.5" fill="#fff8" />
          <Wheels at={[11.5, 34.5]} r={3.1} fill={IRON} />
        </>
      );
    case 'truck':
      return (
        <>
          <Heap fill={c.fill} color={HEAP[c.cargo ?? 'goods'] ?? '#c98a5c'} x0={16} x1={43} y={9.5} />
          <path d="M15 9h29v9H15z" fill="#3a66a5" />
          <path d="M2 19v-7l4-6h7.5v13z" fill="#f5c04e" />
          <path d="M4.6 11.6 7.4 7.4h3.8v4.2z" fill={GLASS} />
          <rect x="2" y="17.4" width="42" height="1.8" fill={DARK} />
          <Wheels at={[8, 31, 38.5]} r={3} fill={IRON} />
        </>
      );
  }
}

/** Perfil da composição (locomotiva à esquerda). Com `loads`, cada vagão mostra embaixo o quanto está cheio. */
export function ConsistStrip({ cars, loads = false, className = '' }: { cars: CarView[]; loads?: boolean; className?: string }) {
  const total = cars.length * (W + GAP) - GAP;
  const height = H + (loads ? 5 : 0);
  return (
    <svg className={`strip ${className}`} viewBox={`0 0 ${total} ${height}`} preserveAspectRatio="xMinYMid meet" aria-hidden="true">
      <path d={`M0 ${H - 0.5}H${total}`} stroke="#fff" strokeOpacity="0.22" />
      {cars.map((c, i) => (
        <g key={i} transform={`translate(${i * (W + GAP)} 0)`}>
          {i > 0 && <path d={`M${-GAP - 1} 17.8h${GAP + 2}`} stroke={IRON} strokeWidth="1.4" />}
          {draw(c)}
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
}
