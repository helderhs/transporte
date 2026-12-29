import { CircleHelp, Dices, Map as MapIcon, Maximize, Minimize, Play } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { GRAPHICS_OPTS, SCALES, type Prefs } from '../prefs';
import type { CarView } from '../types';
import { ConsistStrip } from './ConsistStrip';
import { Logo } from './icons';
import { Modal } from './Window';

const HELP: [string, [string[], string][]][] = [
  [
    'Câmera',
    [
      [['Arrastar'], 'Mover o mapa'],
      [['Botão direito'], 'Girar e inclinar'],
      [['Roda'], 'Aproximar no cursor'],
      [['W', 'A', 'S', 'D'], 'Mover (Shift acelera)'],
      [['Q', 'E'], 'Girar'],
    ],
  ],
  [
    'Construir',
    [
      [['1', '–', '6'], 'Ferrovia: trilhos a depósito'],
      [['7', '–', '9'], 'Rodovia: estrada, parada, garagem'],
      [['T'], 'Relevo'],
      [['B'], 'Demolir'],
      [['R'], 'Girar a estação'],
      [['H'], 'Voltar a mover'],
    ],
  ],
  [
    'Jogo',
    [
      [['Clique'], 'Abrir trem, estação, cidade, indústria ou depósito'],
      [['Espaço'], 'Pausar e continuar'],
      [['Esc'], 'Cancelar, fechar ou abrir o menu'],
      [['?'], 'Esta ajuda'],
    ],
  ],
];

export function HelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Controles" className="help" onClose={onClose}>
      <div className="help-cols">
        {HELP.map(([group, rows]) => (
          <section key={group}>
            <h3>{group}</h3>
            <dl>
              {rows.map(([keys, what]) => (
                <div key={what}>
                  <dt>{keys.map((k) => (k === '–' ? <span key={k}>a</span> : <kbd key={k}>{k}</kbd>))}</dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Modal>
  );
}

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button className="opt" role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      <span>{label}</span>
      <i className="switch" />
    </button>
  );
}

export interface MenuDialogProps {
  seed: number;
  prefs: Prefs;
  labels: boolean;
  onPrefs: (p: Partial<Prefs>) => void;
  onLabels: () => void;
  onHelp: () => void;
  onNewMap: () => void;
  onClose: () => void;
}

export function MenuDialog(p: MenuDialogProps) {
  const [full, setFull] = useState(!!document.fullscreenElement);
  useEffect(() => {
    const sync = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  const toggleFull = () => (full ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
  const item = (icon: ReactNode, label: string, onClick: () => void, primary = false) => (
    <button className={`menu-item ${primary ? 'primary' : ''}`} onClick={onClick}>
      {icon}
      {label}
    </button>
  );
  return (
    <Modal title="Jogo pausado" className="menu" onClose={p.onClose}>
      <div className="menu-items">
        {item(<Play size={18} />, 'Continuar', p.onClose, true)}
        {item(<MapIcon size={18} />, 'Novo mapa', p.onNewMap)}
        {item(<CircleHelp size={18} />, 'Controles', p.onHelp)}
        {item(full ? <Minimize size={18} /> : <Maximize size={18} />, full ? 'Sair da tela cheia' : 'Tela cheia', toggleFull)}
      </div>
      <h3>Interface</h3>
      <div className="opt">
        <span>Tamanho</span>
        <div className="seg">
          {SCALES.map(([k, label]) => (
            <button key={k} className={p.prefs.scale === k ? 'active' : ''} aria-pressed={p.prefs.scale === k} onClick={() => p.onPrefs({ scale: k })}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="opt">
        <span title="No automático, a qualidade baixa sozinha se o jogo ficar lento">Gráficos</span>
        <div className="seg">
          {GRAPHICS_OPTS.map(([k, label]) => (
            <button key={k} className={p.prefs.graphics === k ? 'active' : ''} aria-pressed={p.prefs.graphics === k} onClick={() => p.onPrefs({ graphics: k })}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <Toggle label="Primeiros passos" on={p.prefs.steps} onChange={(steps) => p.onPrefs({ steps })} />
      <Toggle label="Nomes no mapa" on={p.labels} onChange={p.onLabels} />
      <Toggle label="Quadros por segundo" on={p.prefs.fps} onChange={(fps) => p.onPrefs({ fps })} />
      <p className="muted menu-seed">Mapa nº {p.seed}</p>
    </Modal>
  );
}

const randomSeed = () => String(Math.floor(Math.random() * 1e6));

/** Gerar outro mapa apaga a partida atual: por isso passa por aqui. */
export function NewMapDialog({ seed, onStart, onClose }: { seed: number; onStart: (seed: number) => void; onClose: () => void }) {
  const [value, setValue] = useState(randomSeed);
  const parsed = Number(value);
  const valid = value !== '' && Number.isInteger(parsed) && parsed > 0;
  return (
    <Modal title="Novo mapa" className="newmap" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) onStart(parsed);
        }}
      >
        <p className="warn">A partida atual (mapa nº {seed}) será perdida.</p>
        <label htmlFor="map-seed">Número do mapa</label>
        <div className="seed-row">
          <input id="map-seed" autoFocus inputMode="numeric" value={value} maxLength={9} onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))} />
          <button type="button" className="btn" onClick={() => setValue(randomSeed())}><Dices size={16} /> Sortear</button>
        </div>
        <p className="muted">O mesmo número sempre gera o mesmo mapa.</p>
        <button type="submit" className="menu-item primary" disabled={!valid}>Gerar mapa</button>
      </form>
    </Modal>
  );
}

const LOADING_TRAIN: CarView[] = [
  { spec: 'mogul', cargo: null, fill: 0 },
  { spec: 'coach', cargo: 'pax', fill: 0 },
  { spec: 'coach', cargo: 'pax', fill: 0 },
  { spec: 'coach', cargo: 'mail', fill: 0 },
  { spec: 'hopper', cargo: 'coal', fill: 0.9 },
  { spec: 'hopper', cargo: 'grain', fill: 0.9 },
];

export function LoadingScreen() {
  return (
    <div className="loading">
      <Logo size={76} />
      <h1>Kargo Lines</h1>
      <div className="loading-track">
        <ConsistStrip cars={LOADING_TRAIN} />
      </div>
      <p>Preparando o terreno, as cidades e as linhas</p>
    </div>
  );
}
