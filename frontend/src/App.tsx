import { CalendarDays, CircleAlert, CircleCheck, Info, Newspaper, Pause, Volume2, VolumeX } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { BuildDock } from './components/BuildDock';
import { HelpDialog, LoadingScreen, MenuDialog, NewMapDialog } from './components/Dialogs';
import { Directory } from './components/Directory';
import { FirstSteps } from './components/FirstSteps';
import { Logo, SpeedIcon } from './components/icons';
import { LIGHTS, Minimap } from './components/Minimap';
import { TagCard } from './components/TagCard';
import { WorldMap } from './components/WorldMap';
import { PhotoBar } from './components/PhotoBar';
import { RideBar } from './components/RideBar';
import { SidePanels } from './components/SidePanels';
import { SkyClock } from './components/SkyClock';
import { VehiclePanel } from './components/VehiclePanel';
import { Workshop } from './components/Workshop';
import { fmtDate, fmtMoney, hexColor } from './format';
import { DEFAULT_VOLUME, usePrefs } from './prefs';
import { Scene3D } from './scene/Scene3D';
import type { GameUIState, LightingMode } from './types';

const SPEEDS = [
  { v: 0, label: 'Pausar (Espaço)', icon: <Pause size={15} fill="currentColor" strokeWidth={1.5} /> },
  { v: 1, label: 'Velocidade normal', icon: <SpeedIcon n={1} /> },
  { v: 2, label: 'Velocidade 2×', icon: <SpeedIcon n={2} /> },
  { v: 4, label: 'Velocidade 4×', icon: <SpeedIcon n={3} /> },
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

const INITIAL: GameUIState = {
  seed: 0,
  day: 0,
  money: 750000,
  speed: 1,
  light: 'auto',
  hour: 6,
  fps: 60,
  trainCount: 0,
  roadCount: 0,
  tool: 'pan',
  signalKind: 'oneway',
  signalGap: 4,
  signalLanes: true,
  bridgeKind: 'rail',
  stationMode: 'station',
  stationAxis: 0,
  roadStopKind: 'bus',
  terraMode: 'raise',
  labels: true,
  relief: false,
  reliefScale: null,
  orbit: false,
  followKey: null,
  list: 'fleet',
  directory: { counts: { stations: 0, towns: 0, industries: 0 }, stations: [], towns: [], industries: [] },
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
  photo: false,
  ride: null,
  dialog: null,
  workshop: null,
  steps: { openedVehicle: false, busStops: 0, garages: 0, buses: 0, running: false, earned: false },
};

/** Caixa da companhia; o que entra aparece por um instante logo abaixo. */
function Cash({ value }: { value: number }) {
  const last = useRef(value);
  const [gain, setGain] = useState({ id: 0, value: 0 });
  useEffect(() => {
    const d = value - last.current;
    last.current = value;
    if (d > 0) setGain((g) => ({ id: g.id + 1, value: d }));
  }, [value]);
  return (
    <span className={`cash ${value < 0 ? 'neg' : ''}`} title="Caixa da companhia">
      {fmtMoney(value)}
      {gain.value > 0 && <i key={gain.id} className="cash-gain" onAnimationEnd={() => setGain({ ...gain, value: 0 })}>+{fmtMoney(gain.value)}</i>}
    </span>
  );
}

export default function App() {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<Scene3D | null>(null);
  const [loading, setLoading] = useState(true);
  const [ui, setUi] = useState(INITIAL);
  const [prefs, setPrefs] = usePrefs();

  useEffect(() => {
    // no desenvolvimento, salvar um arquivo monta a cena de novo com o App no lugar: voltando a "carregando", os efeitos
    // abaixo rodam outra vez e a cena nova recebe volume e tamanho da interface (senão ficava muda)
    setLoading(true);
    const cancel = afterPaint(() => {
      if (!hostRef.current) return;
      const scene = new Scene3D(hostRef.current, setUi, prefs.graphics, prefs.company);
      sceneRef.current = scene;
      // acesso pelo console e pelos testes automáticos
      if (import.meta.env.DEV) Object.assign(window, { __scene: scene });
      scene.ready.then(() => setLoading(false));
    });
    return () => {
      cancel();
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => sceneRef.current?.setUiScale(prefs.scale), [prefs.scale, loading]);

  useEffect(() => sceneRef.current?.setGraphics(prefs.graphics), [prefs.graphics]);

  useEffect(() => sceneRef.current?.setCompanyColor(prefs.company), [prefs.company]);

  useEffect(() => sceneRef.current?.setVolume(prefs.volume), [prefs.volume, loading]);

  /** volume a retomar quando o som voltar */
  const loud = useRef(prefs.volume || DEFAULT_VOLUME);
  if (prefs.volume) loud.current = prefs.volume;
  const toggleSound = () => setPrefs({ volume: prefs.volume ? 0 : loud.current });
  const soundKey = useRef(toggleSound);
  soundKey.current = toggleSound;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'm' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement | null)?.matches?.('input, select, textarea')) return;
      soundKey.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const s = useCallback(() => sceneRef.current, []);
  const cursorRef = useCallback((el: HTMLDivElement | null) => sceneRef.current?.attachCursorTag(el), []);
  const closeDialog = () => s()?.setDialog(null);
  const setLight = (light: LightingMode) => s()?.setLighting(light);
  const select = (key: string) => {
    s()?.selectVehicle(key);
    s()?.focusVehicle(key);
  };

  const newMap = (seed: number) => {
    closeDialog();
    setLoading(true);
    afterPaint(() => {
      s()?.loadSeed(seed);
      setLoading(false);
    });
  };

  const riding = ui.ride && ui.vehicles.find((v) => v.key === ui.ride!.key);

  return (
    <div
      className={`app ${ui.photo ? 'photo' : ui.ride ? 'riding' : ''}`}
      style={{ '--company': hexColor(prefs.company) } as CSSProperties}
      onClickCapture={(e) => {
        if ((e.target as HTMLElement).closest('button')) s()?.audio.play('click');
      }}
    >
      <div ref={hostRef} className="viewport" />
      <div className="vignette" />

      <div className="company panel">
        <button className="menu-btn" onClick={() => s()?.setDialog('menu')} title="Menu (Esc)" aria-label="Abrir o menu">
          <Logo size={32} />
          <span className="company-name">Kargo Lines</span>
        </button>
        <Cash key={ui.seed} value={ui.money} />
        {prefs.fps && <span className="fps">{ui.fps} FPS</span>}
      </div>

      <div className={`clock panel ${ui.speed === 0 ? 'paused' : ''}`}>
        <SkyClock hour={ui.hour} fixed={ui.light !== 'auto'} onAuto={() => setLight('auto')} />
        <span className="clock-date">
          <CalendarDays size={16} />
          {fmtDate(ui.day)}
        </span>
        <div className="speeds">
          {SPEEDS.map((sp) => (
            <button key={sp.v} className={ui.speed === sp.v ? 'active' : ''} aria-pressed={ui.speed === sp.v} onClick={() => s()?.setSpeed(sp.v)} title={sp.label} aria-label={sp.label}>
              {sp.icon}
            </button>
          ))}
        </div>
        <button className="sound-btn" aria-pressed={prefs.volume > 0} onClick={toggleSound} title={prefs.volume ? 'Desligar o som (M)' : 'Ligar o som (M)'} aria-label={prefs.volume ? 'Desligar o som' : 'Ligar o som'}>
          {prefs.volume ? <Volume2 size={17} /> : <VolumeX size={17} />}
        </button>
      </div>

      <Directory ui={ui} onTab={(t) => s()?.setList(t)} onSelect={select} onRide={(k) => s()?.ride(k)} onVisit={(k, id) => s()?.visit(k, id)} />

      <SidePanels
        ui={ui}
        onToggleStop={(k) => s()?.toggleStop(k)}
        onSelect={select}
        onVisit={(k, id) => s()?.visit(k, id)}
        onClose={() => s()?.closePanels()}
        onBuildTrain={(d) => s()?.openWorkshop(d)}
        onChangeTrain={(k) => s()?.changeTrain(k)}
        onBuyRoad={(d, c, twin) => s()?.buyRoadVehicle(d, c, twin)}
        onRoute={(k) => s()?.planRoute(k)}
        onSell={(k) => s()?.sellVehicle(k)}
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
          onRide={(k) => s()?.ride(k)}
          onLocate={(k) => s()?.focusVehicle(k)}
          onRename={(k, name) => s()?.renameVehicle(k, name)}
          onCallIn={(k) => (k[0] === 't' ? s()?.changeTrain(k) : s()?.callToGarage(k))}
          onOrder={(k, a) => s()?.editOrders(k, a)}
          onPick={(on) => s()?.setOrderPick(on)}
          onCopyFrom={(k, from, share) => s()?.copyOrdersFrom(k, from, share)}
        />
      )}

      {/* mesmo lugar das janelas: com uma aberta, o roteiro espera */}
      {prefs.steps && !loading && !(ui.vehicle || ui.station || ui.industry || ui.town || ui.railDepot || ui.depot) && (
        <FirstSteps ui={ui} onStart={(k) => s()?.startStep(k)} onClose={() => setPrefs({ steps: false })} />
      )}

      <Minimap getScene={s} ui={ui} scale={prefs.scale} zoom={prefs.mapZoom} onZoom={(mapZoom) => setPrefs({ mapZoom })} onLight={setLight} />

      {ui.hover && (
        <div className="tile-info panel">
          <b>{ui.hover.title}</b>
          <span>
            {ui.hover.sub && `${ui.hover.sub}, `}
            {ui.hover.altitude} m{ui.hover.slope && ', encosta'}
            <em>{ui.hover.coords}</em>
          </span>
        </div>
      )}

      <BuildDock
        ui={ui}
        onTool={(t) => s()?.setTool(t)}
        onSignals={(o) => s()?.setSignals(o)}
        onBridgeKind={(k) => s()?.setBridgeKind(k)}
        onStationMode={(m) => s()?.setStationMode(m)}
        onRotateAxis={() => s()?.rotateStationAxis()}
        onRoadStopKind={(k) => s()?.setRoadStopKind(k)}
        onTerraMode={(m) => s()?.setTerraMode(m)}
      />

      <div className="toasts" role="status">
        {ui.toasts.map((t) => {
          const Icon = TOAST_ICONS[t.kind];
          return (
            <div key={t.id} className={`toast panel t-${t.kind}`}>
              <Icon size={19} />
              <div>
                <b>{t.title}</b>
                {t.text && <p>{t.text}</p>}
              </div>
              {t.at && <button className="btn" onClick={() => s()?.flyTo(t.at!.x, t.at!.y)}>Ver</button>}
            </div>
          );
        })}
      </div>

      {/* custo ou motivo do erro, colado no cursor */}
      {ui.cursorTag && (
        <div ref={cursorRef} className={`cursor-tag tag-${ui.cursorTag.kind}`}>
          <TagCard tag={ui.cursorTag} />
        </div>
      )}

      {ui.dialog === 'menu' && (
        <MenuDialog
          seed={ui.seed}
          prefs={prefs}
          labels={ui.labels}
          onPrefs={setPrefs}
          onLabels={() => s()?.toggleLabels()}
          onHelp={() => s()?.setDialog('help')}
          onNewMap={() => s()?.setDialog('newmap')}
          onClose={closeDialog}
        />
      )}
      {ui.dialog === 'map' && <WorldMap getScene={s} scale={prefs.scale} relief={ui.relief} onClose={closeDialog} />}
      {ui.dialog === 'workshop' && ui.workshop && (
        <Workshop key={`oficina ${ui.workshop.train?.key}`} shop={ui.workshop} money={ui.money} fleet={ui.vehicles} onDone={(pieces, twin, orders) => s()?.assembleTrain(pieces, twin, orders)} onSell={(k) => s()?.sellVehicle(k)} onClose={closeDialog} />
      )}
      {ui.dialog === 'help' && <HelpDialog onClose={closeDialog} />}
      {ui.dialog === 'newmap' && <NewMapDialog seed={ui.seed} onStart={newMap} onClose={closeDialog} />}
      {ui.photo && <PhotoBar light={LIGHTS[ui.light]} onLight={() => setLight(LIGHTS[ui.light].next)} onSave={() => s()?.savePhoto()} onClose={() => s()?.setPhoto(false)} />}
      {riding && <RideBar v={riding} view={ui.ride!.view} onView={() => s()?.toggleRideView()} onClose={() => s()?.stopRide()} />}
      {loading && <LoadingScreen />}
    </div>
  );
}
