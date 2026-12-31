import { CalendarDays, Pause, Play, Save, SunMoon, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { fmtDate, fmtHour, fmtMoney, fmtMoneyShort } from '../format';
import type { Prefs } from '../prefs';
import type { Scene3D } from '../scene/Scene3D';
import type { GameUIState } from '../types';
import { Logo, SpeedIcon } from './icons';
import { SkyClock, SkyFace } from './SkyClock';

const SPEEDS = [
  { v: 0, label: 'Pausar (Espaço)', name: 'Pausa', icon: <Pause size={15} fill="currentColor" strokeWidth={1.5} /> },
  { v: 1, label: 'Velocidade normal', name: 'Normal', icon: <SpeedIcon n={1} /> },
  { v: 2, label: 'Velocidade 2×', name: '2×', icon: <SpeedIcon n={2} /> },
  { v: 4, label: 'Velocidade 4×', name: '4×', icon: <SpeedIcon n={3} /> },
];

/** Caixa da companhia, com o ritmo dela embaixo; o que entra aparece por um instante ao lado. Abre as finanças. */
function Cash({ value, monthly, onOpen }: { value: number; monthly: number | null; onOpen: () => void }) {
  const last = useRef(value);
  const [gain, setGain] = useState({ id: 0, value: 0 });
  useEffect(() => {
    const d = value - last.current;
    last.current = value;
    if (d > 0) setGain((g) => ({ id: g.id + 1, value: d }));
  }, [value]);
  return (
    <button className={`cash ${value < 0 ? 'neg' : ''}`} onClick={onOpen} title={`Finanças (F)${monthly === null ? '' : '\nEmbaixo: lucro ou prejuízo por mês, em média, nos últimos 12 meses'}`} aria-label={`Caixa: ${fmtMoney(value)}. Abrir as finanças`}>
      <b>{fmtMoney(value)}</b>
      {monthly !== null && <small className={monthly < 0 ? 'neg' : ''}>{fmtMoneyShort(monthly)}/mês</small>}
      {gain.value > 0 && <i key={gain.id} className="cash-gain" onAnimationEnd={() => setGain({ ...gain, value: 0 })}>+{fmtMoney(gain.value)}</i>}
    </button>
  );
}

export interface TopBarProps {
  ui: GameUIState;
  prefs: Prefs;
  getScene: () => Scene3D | null;
  onSound: () => void;
}

function Company({ ui, getScene, name }: Pick<TopBarProps, 'ui' | 'getScene'> & { name?: string }) {
  return (
    <>
      <button className="menu-btn" onClick={() => getScene()?.setDialog('menu')} title="Menu (Esc)" aria-label="Abrir o menu">
        <Logo size={32} />
        {name && <span className="company-name">{name}</span>}
      </button>
      <Cash key={ui.seed} value={ui.money} monthly={ui.monthly} onOpen={() => getScene()?.setDialog('finances')} />
    </>
  );
}

/** O alto da tela no computador: a companhia à esquerda e o relógio no meio. */
export function TopBar({ ui, prefs, getScene, onSound }: TopBarProps) {
  const world = ui.world;
  return (
    <>
      <div className="company panel">
        <Company ui={ui} getScene={getScene} name={world ? ui.company.name : 'Kargo Lines'} />
        {prefs.fps && <span className="fps">{ui.fps} FPS</span>}
      </div>

      <div className={`clock panel ${ui.speed === 0 ? 'paused' : ''}`}>
        <SkyClock hour={ui.hour} fixed={ui.light !== 'auto'} onAuto={() => getScene()?.setLighting('auto')} />
        <span className="clock-date">
          <CalendarDays size={16} />
          {fmtDate(ui.day)}
        </span>
        {ui.boss ? (
          <div className="speeds">
            {SPEEDS.map((sp) => (
              <button key={sp.v} className={ui.speed === sp.v ? 'active' : ''} aria-pressed={ui.speed === sp.v} onClick={() => getScene()?.setSpeed(sp.v)} title={sp.label} aria-label={sp.label}>
                {sp.icon}
              </button>
            ))}
            {world && (
              <button onClick={() => getScene()?.saveWorld()} title={`Salvar o mundo agora${world.savedAt ? ` (última vez às ${fmtHour(world.savedAt)})` : ''}`} aria-label="Salvar o mundo agora">
                <Save size={16} />
              </button>
            )}
          </div>
        ) : (
          <span className="pace" title="Quem administra o mundo é que pausa e acelera">{ui.speed ? `${ui.speed}×` : 'Pausado'}</span>
        )}
        <button className="sound-btn" aria-pressed={prefs.volume > 0} onClick={onSound} title={prefs.volume ? 'Desligar o som (M)' : 'Ligar o som (M)'} aria-label={prefs.volume ? 'Desligar o som' : 'Ligar o som'}>
          {prefs.volume ? <Volume2 size={17} /> : <VolumeX size={17} />}
        </button>
      </div>
    </>
  );
}

/** O alto da tela no celular: caixa de um lado, relógio e pausa do outro. O resto do relógio abre com um toque nele. */
export function PhoneTop({ ui, prefs, getScene, onSound }: TopBarProps) {
  const [open, setOpen] = useState(false);
  const clock = useRef<HTMLDivElement>(null);
  /** a velocidade a retomar depois da pausa */
  const pace = useRef(1);
  if (ui.speed) pace.current = ui.speed;
  const { world } = ui;
  const paused = ui.speed === 0;

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !clock.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [open]);

  return (
    // fortuna de muitos algarismos: o desenho do céu dá o lugar dele
    <div className={`phone-top ${fmtMoney(ui.money).length > 12 ? 'rich' : ''}`} data-cover="top">
      <div className="company panel">
        <Company ui={ui} getScene={getScene} />
      </div>
      <div ref={clock} className={`clock panel ${paused ? 'paused' : ''}`}>
        <button className="clock-face sky-clock" aria-expanded={open} aria-label="Velocidade e som" onClick={() => setOpen(!open)}>
          <SkyFace hour={ui.hour} sub={fmtDate(ui.day)} />
        </button>
        {ui.boss ? (
          <button className="clock-play" onClick={() => getScene()?.setSpeed(paused ? pace.current : 0)} aria-label={paused ? 'Continuar' : 'Pausar'}>
            {paused ? <Play size={18} fill="currentColor" strokeWidth={1.5} /> : <Pause size={18} fill="currentColor" strokeWidth={1.5} />}
            {ui.speed > 1 && <small>{ui.speed}×</small>}
          </button>
        ) : (
          <span className="pace">{paused ? 'Pausa' : `${ui.speed}×`}</span>
        )}
        {open && (
          <div className="clock-pop panel">
            {ui.boss ? (
              <div className="seg" role="group" aria-label="Velocidade">
                {SPEEDS.map((sp) => (
                  <button key={sp.v} className={ui.speed === sp.v ? 'active' : ''} aria-pressed={ui.speed === sp.v} onClick={() => getScene()?.setSpeed(sp.v)}>
                    {sp.icon}
                    {sp.name}
                  </button>
                ))}
              </div>
            ) : (
              <p className="muted">Quem administra o mundo é que pausa e acelera.</p>
            )}
            <button className="pop-item" onClick={onSound} aria-pressed={prefs.volume > 0}>
              {prefs.volume ? <Volume2 size={19} /> : <VolumeX size={19} />}
              {prefs.volume ? 'Desligar o som' : 'Ligar o som'}
            </button>
            {ui.light !== 'auto' && (
              <button className="pop-item" onClick={() => getScene()?.setLighting('auto')}>
                <SunMoon size={19} />
                Luz seguindo o relógio
              </button>
            )}
            {ui.boss && world && (
              <button className="pop-item" onClick={() => getScene()?.saveWorld()}>
                <Save size={19} />
                Salvar o mundo
                {world.savedAt !== null && <small>última vez às {fmtHour(world.savedAt)}</small>}
              </button>
            )}
          </div>
        )}
      </div>
      {prefs.fps && <span className="fps">{ui.fps} FPS</span>}
    </div>
  );
}
