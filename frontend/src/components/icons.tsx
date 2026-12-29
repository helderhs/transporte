import type { ReactNode } from 'react';

/** Ícones próprios das ferramentas: mesmo traço dos da lucide (24×24, 1,8 px), mas cada um desenha o que constrói. */
function Icon({ size = 22, children }: { size?: number; children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

type P = { size?: number };

export const RailIcon = (p: P) => (
  <Icon {...p}><path d="M9 3 5.5 21M15 3l3.5 18M8 7.5h8M7 12.5h10M5.8 18h12.4" /></Icon>
);
export const SignalIcon = (p: P) => (
  <Icon {...p}><rect x="8" y="2" width="8" height="13" rx="4" /><circle cx="12" cy="6" r="1.1" fill="currentColor" /><circle cx="12" cy="11" r="1.1" /><path d="M12 15v7M8.5 22h7" /></Icon>
);
export const BridgeIcon = (p: P) => (
  <Icon {...p}><path d="M2 8h20M3 20C4.5 10.5 19.5 10.5 21 20M7 8v5.6M12 8v4.6M17 8v5.6" /></Icon>
);
export const TunnelIcon = (p: P) => (
  <Icon {...p}><path d="M2 21h20M3.5 21v-8a8.5 8.5 0 0 1 17 0v8M8 21v-7a4 4 0 0 1 8 0v7M12 4.5V7M5.7 7.5l1.9 1.6M18.3 7.5l-1.9 1.6" /></Icon>
);
export const StationIcon = (p: P) => (
  <Icon {...p}><path d="M2 9 12 3l10 6M4.5 9v11M19.5 9v11M2 20.5h20" /><circle cx="12" cy="13" r="3.4" /><path d="M12 11.4V13l1.1.8" /></Icon>
);
export const TrainShedIcon = (p: P) => (
  <Icon {...p}><path d="M3 21V9.5L12 4l9 5.5V21M2 21h20M7.5 21v-8.5h9V21M10.5 12.5V21M13.5 12.5V21" /></Icon>
);
export const RoadIcon = (p: P) => (
  <Icon {...p}><path d="M8 3 3.5 21M16 3l4.5 18M12 4v2.5M12 10.5v3M12 17.5V21" /></Icon>
);
export const RoadStopIcon = (p: P) => (
  <Icon {...p}><rect x="4" y="2.5" width="16" height="10.5" rx="2" /><path d="M7 9.8h10M7 5.8h10v4H7zM12 5.8v4M12 13v8.5M8.5 21.5h7" /></Icon>
);
export const GarageIcon = (p: P) => (
  <Icon {...p}><path d="M3 21V6h18v15M2 21h20M6.5 21V11h11v10M6.5 14.3h11M6.5 17.6h11" /></Icon>
);
export const TerrainIcon = (p: P) => (
  <Icon {...p}><path d="M2 21 8.5 10.5l4 6 2.8-3.7L22 21zM17.5 9V2.5M14.8 5.2l2.7-2.7 2.7 2.7" /></Icon>
);
export const DozerIcon = (p: P) => (
  <Icon {...p}><rect x="2" y="15.5" width="13.5" height="5.5" rx="2.75" /><path d="M4.5 15.5V11H7V5.5h5l1.8 10M7 11h5.8M15.5 17.5H18M20 10.5c-2.2 3.4-2 7.4 1.5 10.5" /></Icon>
);

/** Velocidades: uma, duas ou três setas. */
export const SpeedIcon = ({ n }: { n: 1 | 2 | 3 }) => (
  <svg width={n * 7 + 3} height="12" viewBox={`0 0 ${n * 7 + 3} 12`} fill="currentColor" aria-hidden="true">
    {Array.from({ length: n }, (_, i) => (
      <path key={i} d={`M${i * 7 + 1} 1.2v9.6l${n === 1 ? 8 : 7} -4.8z`} />
    ))}
  </svg>
);

/** Marca do jogo: trilhos correndo para o sol no horizonte. */
export const Logo = ({ size = 32 }: P) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
    <rect width="32" height="32" rx="6" fill="#ffc233" />
    <path d="M9 15a7 7 0 0 1 14 0z" fill="#b5341f" />
    <path d="M3 15.2h26" stroke="#2a1c02" strokeWidth="2" strokeLinecap="round" />
    <path d="M14.2 15.5 9 29M17.8 15.5 23 29M12.6 20h6.8M10.9 24.6h10.2" stroke="#2a1c02" strokeWidth="2" strokeLinecap="round" fill="none" />
  </svg>
);
