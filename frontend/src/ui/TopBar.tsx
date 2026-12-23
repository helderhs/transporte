import { CalendarDays, CircleHelp, FastForward, Pause, Play, Wallet } from 'lucide-react';
import { game } from '../engine/Game';
import { useGame, type GameSpeed } from '../store';
import { fmtDate, fmtMoney } from './format';

const SPEEDS: { v: GameSpeed; label: string; icon: JSX.Element }[] = [
  { v: 0, label: 'Pausar (Espaço)', icon: <Pause size={15} /> },
  { v: 1, label: 'Velocidade normal', icon: <Play size={15} /> },
  { v: 2, label: 'Rápido 2x', icon: <FastForward size={15} /> },
  { v: 4, label: 'Muito rápido 4x', icon: <span className="x4">4x</span> },
];

export function TopBar() {
  const money = useGame((s) => s.money);
  const day = useGame((s) => s.day);
  const speed = useGame((s) => s.speed);
  const vehicleCount = useGame((s) => s.vehicles.length);
  const paused = speed === 0;

  return (
    <div className={`topbar panel ${paused ? 'paused' : ''}`}>
      <div className="brand">
        <div className="logo">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden>
            <path d="M12 2 22 7v10l-10 5L2 17V7z" fill="currentColor" opacity=".25" />
            <path d="M6 15h12M8 11h8M7 19l2-8M17 19l-2-8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" fill="none" />
          </svg>
        </div>
        <div>
          <div className="brand-title">Ferrovias Horizonte</div>
          <div className={`brand-sub ${paused ? 'is-paused' : ''}`}>
            {paused ? 'Simulação pausada' : `${vehicleCount} veículo${vehicleCount === 1 ? '' : 's'} em operação`}
          </div>
        </div>
      </div>
      <div className="divider" />
      <div className={`stat money ${money < 0 ? 'neg' : ''}`} title="Caixa da companhia">
        <Wallet size={16} />
        <span>{fmtMoney(money)}</span>
      </div>
      <div className="stat" title="Data do jogo">
        <CalendarDays size={16} />
        <span>{fmtDate(day)}</span>
      </div>
      <div className="divider" />
      <div className="segmented" role="group" aria-label="Velocidade do jogo">
        {SPEEDS.map((s) => (
          <button key={s.v} className={speed === s.v ? 'active' : ''} title={s.label} onClick={() => game.setSpeed(s.v)}>
            {s.icon}
          </button>
        ))}
      </div>
      <button className="icon-btn" title="Atalhos e controles (?)" onClick={() => useGame.setState((st) => ({ showHelp: !st.showHelp }))}>
        <CircleHelp size={17} />
      </button>
    </div>
  );
}
