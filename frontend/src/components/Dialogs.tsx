import { CircleHelp, Dices, LogOut, Map as MapIcon, Maximize, Minimize, Play } from 'lucide-react';
import { COMPANY_COLORS } from '@engine/world/company';
import { useEffect, useState, type ReactNode } from 'react';
import { TOUCH } from '../device';
import { hexColor } from '../format';
import { GRAPHICS_OPTS, SCALES, VOLUMES, type Prefs } from '../prefs';
import type { CarView } from '../types';
import { ConsistStrip } from './ConsistStrip';
import { Logo } from './icons';
import { InstallItem } from './InstallItem';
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
      [['C'], 'Ver da cabine do veículo aberto'],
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
      [['G'], 'Ver as alturas do terreno'],
      [['N'], 'Mapa grande'],
      [['F'], 'Finanças'],
      [['J'], 'Ranking dos jogadores'],
      [['Enter'], 'Chat do mundo'],
      [['P'], 'Modo foto'],
      [['M'], 'Ligar e desligar o som'],
      [['?'], 'Esta ajuda'],
    ],
  ],
];

/** O mesmo, com os dedos. */
const HELP_TOUCH: [string, [string[], string][]][] = [
  [
    'Mapa',
    [
      [['1 dedo'], 'Mover o mapa'],
      [['2 dedos'], 'Afastar, aproximar e girar'],
      [['2 dedos', '↕'], 'Deitar ou levantar a câmera'],
      [['Toque'], 'Abrir trem, estação, cidade, indústria ou depósito'],
    ],
  ],
  [
    'Construir',
    [
      [['1 dedo'], 'Desenhar a obra: encoste e arraste'],
      [['2 dedos'], 'Mover o mapa sem largar a ferramenta'],
      [['Na ponta'], 'Puxar a ponta da obra continua o desenho'],
      [['Na borda'], 'O mapa anda junto com o dedo'],
    ],
  ],
  [
    'Janelas e cabine',
    [
      [['Puxar', '↑'], 'A janela ocupa a tela'],
      [['Puxar', '↓'], 'A janela diminui e fecha'],
      [['1 dedo'], 'Na cabine, olhar em volta'],
      [['2 toques'], 'Na cabine, olhar para a frente'],
    ],
  ],
];

export function HelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Controles" className="help" onClose={onClose}>
      <div className="help-cols">
        {(TOUCH ? HELP_TOUCH : HELP).map(([group, rows]) => (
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

/** Escolha entre poucas opções, uma sempre ligada. */
function Pick<T extends string | number>({ label, title, value, options, onPick }: { label: string; title?: string; value: T; options: [T, string][]; onPick: (v: T) => void }) {
  return (
    <div className="opt">
      <span title={title}>{label}</span>
      <div className="seg">
        {options.map(([k, name]) => (
          <button key={k} className={value === k ? 'active' : ''} aria-pressed={value === k} onClick={() => onPick(k)}>
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

export interface MenuDialogProps {
  seed: number;
  prefs: Prefs;
  labels: boolean;
  /** nome e cor da companhia; `taken` = cores que outras já usam */
  company: { name: string; color: number; taken: readonly number[] };
  /** nome do mundo de vários jogadores (null = jogando sozinho) */
  world: string | null;
  onColor: (hex: number) => void;
  onCompanyName: (name: string) => void;
  /** sair do jogo, para a lista de mundos ou a página inicial */
  onLeave?: () => void;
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
    <Modal title={p.world ?? 'Jogo pausado'} className="menu" onClose={p.onClose}>
      <div className="menu-items">
        {item(<Play size={18} />, 'Continuar', p.onClose, true)}
        {!p.world && item(<MapIcon size={18} />, 'Novo mapa', p.onNewMap)}
        {item(<CircleHelp size={18} />, 'Controles', p.onHelp)}
        {/* o iPhone não tem tela cheia numa página: lá é instalando o jogo */}
        {document.fullscreenEnabled && item(full ? <Minimize size={18} /> : <Maximize size={18} />, full ? 'Sair da tela cheia' : 'Tela cheia', toggleFull)}
        <InstallItem />
        {p.onLeave && item(<LogOut size={18} />, p.world ? 'Voltar aos mundos' : 'Página inicial', p.onLeave)}
      </div>
      <div className="menu-prefs">
        {p.world && (
          <>
            <h3>Nome da companhia</h3>
            <CompanyName key={p.company.name} name={p.company.name} onName={p.onCompanyName} />
          </>
        )}
        <h3 id="company-color">Cor da companhia</h3>
        <div className="swatches" role="radiogroup" aria-labelledby="company-color">
          {COMPANY_COLORS.map((c) => {
            const taken = p.company.taken.includes(c.hex);
            return <button key={c.hex} role="radio" aria-checked={p.company.color === c.hex} aria-label={c.name} title={taken ? `${c.name}: já é de outra companhia` : c.name} disabled={taken} style={{ background: hexColor(c.hex) }} onClick={() => p.onColor(c.hex)} />;
          })}
        </div>
        <p className="muted swatches-hint">Pinta a cerca da sua ferrovia, as estações, os depósitos e as pontes.</p>
        <h3>Interface</h3>
        <Pick label="Tamanho" value={p.prefs.scale} options={SCALES} onPick={(scale) => p.onPrefs({ scale })} />
        <Pick label="Gráficos" title="No automático, a qualidade baixa sozinha se o jogo ficar lento" value={p.prefs.graphics} options={GRAPHICS_OPTS} onPick={(graphics) => p.onPrefs({ graphics })} />
        <Pick label="Som" value={p.prefs.volume} options={VOLUMES} onPick={(volume) => p.onPrefs({ volume })} />
        {TOUCH && <Toggle label="Confirmar antes de construir" on={p.prefs.confirm} onChange={(confirm) => p.onPrefs({ confirm })} />}
        <Toggle label="Primeiros passos" on={p.prefs.steps} onChange={(steps) => p.onPrefs({ steps })} />
        <Toggle label="Nomes no mapa" on={p.labels} onChange={p.onLabels} />
        <Toggle label="Quadros por segundo" on={p.prefs.fps} onChange={(fps) => p.onPrefs({ fps })} />
        {!p.world && <p className="muted menu-seed">Mapa nº {p.seed}</p>}
      </div>
    </Modal>
  );
}

function CompanyName({ name, onName }: { name: string; onName: (name: string) => void }) {
  const [draft, setDraft] = useState(name);
  const save = () => {
    const next = draft.trim();
    if (next && next !== name) onName(next);
    else setDraft(name);
  };
  return <input className="company-input" value={draft} maxLength={28} aria-label="Nome da companhia" onChange={(e) => setDraft(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />;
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

export function LoadingScreen({ text = 'Preparando o terreno, as cidades e as linhas' }: { text?: string }) {
  return (
    <div className="loading">
      <Logo size={76} />
      <h1>Kargo Lines</h1>
      <div className="loading-track">
        <ConsistStrip cars={LOADING_TRAIN} />
      </div>
      <p>{text}</p>
    </div>
  );
}
