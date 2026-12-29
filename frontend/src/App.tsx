import {
  CalendarDays,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  Eye,
  FastForward,
  Globe,
  Info,
  Moon,
  Newspaper,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  Sun,
  Sunset,
  Tag,
  TrainFront,
  Wallet,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BuildDock } from './components/BuildDock';
import { HelpDialog, LoadingScreen, NewMapDialog } from './components/Dialogs';
import { Minimap } from './components/Minimap';
import { SidePanels } from './components/SidePanels';
import { VehiclePanel } from './components/VehiclePanel';
import { fmtDate, fmtMoney } from './format';
import { Scene3D } from './scene/Scene3D';
import type { GameUIState, LightingMode } from './types';

const SPEEDS = [
  { v: 0, label: 'Pausar (Espaço)', icon: <Pause size={14} /> },
  { v: 1, label: '1×', icon: <Play size={14} /> },
  { v: 2, label: '2×', icon: <FastForward size={14} /> },
  { v: 4, label: '4×', icon: <span className="x4">4×</span> },
];

const LIGHTS: { id: LightingMode; label: string; icon: JSX.Element }[] = [
  { id: 'day', label: 'Dia', icon: <Sun size={13} /> },
  { id: 'golden', label: 'Dourado', icon: <Sunset size={13} /> },
  { id: 'night', label: 'Noite', icon: <Moon size={13} /> },
];

const TOAST_ICONS = {
  error: CircleAlert,
  success: CircleCheck,
  info: Info,
  news: Newspaper,
};

/** Roda depois que o navegador pintou o que já foi renderizado (a geração do mapa trava a página por alguns segundos). */
function afterPaint(fn: () => void) {
  let id = requestAnimationFrame(() => {
    id = requestAnimationFrame(fn);
  });
  return () => cancelAnimationFrame(id);
}

export default function App() {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<Scene3D | null>(null);
  const [loading, setLoading] = useState(true);
  const [askNewMap, setAskNewMap] = useState(false);
  const [ui, setUi] = useState<GameUIState>({
    seed: 0,
    day: 0,
    money: 750000,
    speed: 1,
    light: 'golden',
    fps: 60,
    trainCount: 0,
    roadCount: 0,
    tool: 'pan',
    signalType: 0,
    bridgeKind: 'rail',
    stationMode: 'station',
    stationAxis: 0,
    roadStopKind: 'bus',
    terraMode: 'raise',
    labels: true,
    orbit: false,
    followKey: null,
    vehiclesOpen: true,
    vehicles: [],
    vehicle: null,
    station: null,
    industry: null,
    town: null,
    railDepot: null,
    depot: null,
    hover: null,
    cursorTag: null,
    toasts: [],
    showHelp: false,
  });

  useEffect(() => {
    const cancel = afterPaint(() => {
      if (!hostRef.current) return;
      const scene = new Scene3D(hostRef.current, setUi);
      sceneRef.current = scene;
      // acesso pelo console e pelos testes automáticos
      if (import.meta.env.DEV) Object.assign(window, { __scene: scene });
      setLoading(false);
    });
    return () => {
      cancel();
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, []);

  const s = useCallback(() => sceneRef.current, []);
  const cursorRef = useCallback((el: HTMLDivElement | null) => sceneRef.current?.attachCursorTag(el), []);

  const newMap = (seed: number) => {
    setAskNewMap(false);
    setLoading(true);
    afterPaint(() => {
      s()?.loadSeed(seed);
      setLoading(false);
    });
  };

  return (
    <div className="app">
      <div ref={hostRef} className="viewport" />
      <div className="vignette" />

      {/* TopBar moderna e completa */}
      <div className={`topbar glass ${ui.speed === 0 ? 'paused' : ''}`}>
        <div className="brand">
          <div className="logo">
            <TrainFront size={18} />
          </div>
          <div>
            <div className="title">Ferrovias Horizonte 3D</div>
            <div className="sub">
              {ui.speed === 0
                ? 'Pausado'
                : `${ui.trainCount} ${ui.trainCount === 1 ? 'trem' : 'trens'} · ${ui.roadCount} rodoviário${ui.roadCount === 1 ? '' : 's'} · ${ui.fps} FPS`}
            </div>
          </div>
        </div>
        <div className="divider" />
        <div className={`stat money ${ui.money < 0 ? 'neg' : ''}`} title="Caixa da companhia">
          <Wallet size={15} />
          <span>{fmtMoney(ui.money)}</span>
        </div>
        <div className="stat" title="Data atual">
          <CalendarDays size={15} />
          <span>{fmtDate(ui.day)}</span>
        </div>
        <div className="divider" />
        <div className="segmented">
          {SPEEDS.map((sp) => (
            <button key={sp.v} className={ui.speed === sp.v ? 'active' : ''} onClick={() => s()?.setSpeed(sp.v)} title={sp.label}>
              {sp.icon}
            </button>
          ))}
        </div>
        <button className="icon-btn" onClick={() => s()?.toggleHelp()} title="Atalhos (?)">
          <CircleHelp size={16} />
        </button>
      </div>

      {/* Controles de clima e câmera no topo direito */}
      <div className="top-right-group">
        <div className="hud-chip glass">
          <div className="segmented">
            {LIGHTS.map((m) => (
              <button key={m.id} className={ui.light === m.id ? 'active' : ''} onClick={() => s()?.setLighting(m.id)} title={m.label}>
                {m.icon}
                <span>{m.label}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="hud-chip glass cam-mini">
          <button onClick={() => s()?.focusNextTrain()} title="Seguir próximo trem"><Eye size={14} /></button>
          <button onClick={() => s()?.focusOverview()} title="Visão geral"><Globe size={14} /></button>
          <button className={ui.orbit ? 'active' : ''} onClick={() => s()?.toggleAutoOrbit()} title="Girar câmera"><RotateCw size={14} /></button>
          <button className={ui.labels ? 'active' : ''} onClick={() => s()?.toggleLabels()} title="Mostrar/ocultar nomes"><Tag size={14} /></button>
          <button onClick={() => setAskNewMap(true)} title={`Novo mapa (atual #${ui.seed})`}><RefreshCw size={14} /></button>
        </div>
      </div>

      {/* Painéis laterais: Frota + Contextual (Estação / Cidade / Depósito / Garagem) */}
      <SidePanels
        ui={ui}
        onToggleVehicles={() => s()?.toggleVehicles()}
        onToggleStop={(k) => s()?.toggleStop(k)}
        onSelect={(k) => {
          s()?.selectVehicle(k);
          s()?.focusVehicle(k);
        }}
        onFollow={(k) => s()?.follow(k)}
        onClosePanel={() => s()?.closePanels()}
        onBuyTrain={(d, kind) => s()?.buyTrainPreset(d, kind)}
        onBuyRoad={(d, c) => s()?.buyRoadVehicle(d, c)}
        onAdCampaign={(id) => s()?.townAdCampaign(id)}
        onFundBuildings={(id) => s()?.townFundBuildings(id)}
      />

      {ui.vehicle && (
        <VehiclePanel
          key={ui.vehicle.row.key}
          v={ui.vehicle}
          following={ui.followKey === ui.vehicle.row.key}
          onClose={() => s()?.closePanels()}
          onToggleStop={(k) => s()?.toggleStop(k)}
          onReverse={(k) => s()?.reverseTrain(k)}
          onSendToDepot={(k) => s()?.sendToDepot(k)}
          onFollow={(k) => s()?.follow(k)}
          onSell={(k) => s()?.sellVehicle(k)}
          onOrder={(k, a) => s()?.editOrders(k, a)}
          onPick={(on) => s()?.setOrderPick(on)}
          onCopyFrom={(k, from, share) => s()?.copyOrdersFrom(k, from, share)}
        />
      )}

      <Minimap getScene={s} />

      {/* Info compacta do tile sob o mouse */}
      {ui.hover && (
        <div className="tile-info glass">
          <div className="ti-title">{ui.hover.title}</div>
          <div className="ti-sub">
            {ui.hover.sub ? `${ui.hover.sub} · ` : ''}
            {ui.hover.altitude} m{ui.hover.slope ? ' (encosta)' : ''} · {ui.hover.coords}
          </div>
        </div>
      )}

      {/* Dock principal de construção */}
      <BuildDock
        ui={ui}
        onTool={(t) => s()?.setTool(t)}
        onSignalType={(t) => s()?.setSignalType(t)}
        onBridgeKind={(k) => s()?.setBridgeKind(k)}
        onStationMode={(m) => s()?.setStationMode(m)}
        onRotateAxis={() => s()?.rotateStationAxis()}
        onRoadStopKind={(k) => s()?.setRoadStopKind(k)}
        onTerraMode={(m) => s()?.setTerraMode(m)}
      />

      {/* Toasts */}
      <div className="toasts">
        {ui.toasts.map((t) => {
          const Icon = TOAST_ICONS[t.kind];
          return (
            <div key={t.id} className={`toast glass t-${t.kind}`}>
              <Icon size={16} />
              <div>
                <div className="toast-title">{t.title}</div>
                {t.text && <div className="toast-text">{t.text}</div>}
              </div>
            </div>
          );
        })}
      </div>

      {/* Etiqueta de custo/erro seguindo o cursor */}
      {ui.cursorTag && (
        <div ref={cursorRef} className={`cursor-tag tag-${ui.cursorTag.kind}`}>
          <div>{ui.cursorTag.text}</div>
          {ui.cursorTag.sub && <div className="cursor-sub">{ui.cursorTag.sub}</div>}
        </div>
      )}

      {ui.showHelp && <HelpDialog onClose={() => s()?.toggleHelp()} />}
      {askNewMap && <NewMapDialog seed={ui.seed} onStart={newMap} onClose={() => setAskNewMap(false)} />}
      {loading && <LoadingScreen />}
    </div>
  );
}
