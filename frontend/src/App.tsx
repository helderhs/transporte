import { SOLO } from '@engine/game/settings';
import { COMPANY_COLORS } from '@engine/world/company';
import { CalendarDays, CircleAlert, CircleCheck, CloudOff, Info, Moon, Newspaper, Pause, Save, Volume2, VolumeX } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { BuildDock } from './components/BuildDock';
import { Chat } from './components/Chat';
import { HelpDialog, LoadingScreen, MenuDialog, NewMapDialog } from './components/Dialogs';
import { Directory } from './components/Directory';
import { Finances } from './components/Finances';
import { FirstSteps } from './components/FirstSteps';
import { Logo, SpeedIcon } from './components/icons';
import { LIGHTS, Minimap } from './components/Minimap';
import { TagCard } from './components/TagCard';
import { Ranking } from './components/Ranking';
import { WorldMap } from './components/WorldMap';
import { PhotoBar } from './components/PhotoBar';
import { RideBar } from './components/RideBar';
import { SidePanels } from './components/SidePanels';
import { SkyClock } from './components/SkyClock';
import { VehiclePanel } from './components/VehiclePanel';
import { Workshop } from './components/Workshop';
import { fmtDate, fmtHour, fmtMoney, fmtMoneyShort, hexColor } from './format';
import { DEFAULT_VOLUME, usePrefs } from './prefs';
import { Scene3D } from './scene/Scene3D';
import type { Session } from './session/Session';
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
  money: SOLO.money,
  company: { id: 1, name: '', color: COMPANY_COLORS[0].hex, taken: [] },
  world: null,
  people: [],
  rules: SOLO,
  boss: true,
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
  directory: { counts: { stations: 0, towns: 0, industries: 0, companies: 0 }, stations: [], towns: [], industries: [], companies: [] },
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
  ranking: [],
  monthly: null,
  finances: null,
  workshop: null,
  steps: { openedVehicle: false, busStops: 0, garages: 0, buses: 0, running: false, earned: false },
};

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

export interface AppProps {
  /** entra num mundo de vários jogadores; sem ela, é um mapa só para quem está nesta tela */
  open?: () => Promise<Session>;
  onLeave?: () => void;
}

export default function App({ open, onLeave }: AppProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<Scene3D | null>(null);
  const [loading, setLoading] = useState(true);
  /** por que não deu para entrar no mundo */
  const [failed, setFailed] = useState<string | null>(null);
  const [ui, setUi] = useState(INITIAL);
  const [prefs, setPrefs] = usePrefs();

  useEffect(() => {
    // no desenvolvimento, salvar um arquivo monta a cena de novo com o App no lugar: voltando a "carregando", os efeitos
    // abaixo rodam outra vez e a cena nova recebe volume e tamanho da interface (senão ficava muda)
    setLoading(true);
    setFailed(null);
    let gone = false;
    const mount = (session?: Session) =>
      afterPaint(() => {
        if (gone || !hostRef.current) return session?.close();
        const scene = new Scene3D(hostRef.current, setUi, prefs.graphics, prefs.company, session);
        sceneRef.current = scene;
        // acesso pelo console e pelos testes automáticos
        if (import.meta.env.DEV) Object.assign(window, { __scene: scene });
        scene.ready.then(() => setLoading(false));
      });
    let cancel = () => {};
    if (open)
      open().then(
        (session) => (gone ? session.close() : (cancel = mount(session))),
        (e) => gone || setFailed(e instanceof Error ? e.message : 'Não foi possível entrar neste mundo.'),
      );
    else cancel = mount();
    return () => {
      gone = true;
      cancel();
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => sceneRef.current?.setUiScale(prefs.scale), [prefs.scale, loading]);

  useEffect(() => sceneRef.current?.setGraphics(prefs.graphics), [prefs.graphics]);

  // a cor guardada no navegador é a de quem joga sozinho; num mundo de vários, a companhia tem a dela
  useEffect(() => {
    if (!open) sceneRef.current?.setCompanyColor(prefs.company);
  }, [prefs.company]);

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

  const color = open ? ui.company.color : prefs.company;
  const world = ui.world;
  const riding = ui.ride && ui.vehicles.find((v) => v.key === ui.ride!.key);

  return (
    <div
      className={`app ${ui.photo ? 'photo' : ui.ride ? 'riding' : ''}`}
      style={{ '--company': hexColor(color), '--chat-w': prefs.chatW ? `${prefs.chatW}rem` : undefined, '--chat-h': prefs.chatH ? `${prefs.chatH}rem` : undefined } as CSSProperties}
      onClickCapture={(e) => {
        if ((e.target as HTMLElement).closest('button')) s()?.audio.play('click');
      }}
    >
      <div ref={hostRef} className="viewport" />
      <div className="vignette" />

      <div className="company panel">
        <button className="menu-btn" onClick={() => s()?.setDialog('menu')} title="Menu (Esc)" aria-label="Abrir o menu">
          <Logo size={32} />
          <span className="company-name">{world ? ui.company.name : 'Kargo Lines'}</span>
        </button>
        <Cash key={ui.seed} value={ui.money} monthly={ui.monthly} onOpen={() => s()?.setDialog('finances')} />
        {prefs.fps && <span className="fps">{ui.fps} FPS</span>}
      </div>

      <div className={`clock panel ${ui.speed === 0 ? 'paused' : ''}`}>
        <SkyClock hour={ui.hour} fixed={ui.light !== 'auto'} onAuto={() => setLight('auto')} />
        <span className="clock-date">
          <CalendarDays size={16} />
          {fmtDate(ui.day)}
        </span>
        {ui.boss ? (
          <div className="speeds">
            {SPEEDS.map((sp) => (
              <button key={sp.v} className={ui.speed === sp.v ? 'active' : ''} aria-pressed={ui.speed === sp.v} onClick={() => s()?.setSpeed(sp.v)} title={sp.label} aria-label={sp.label}>
                {sp.icon}
              </button>
            ))}
            {world && (
              <button onClick={() => s()?.saveWorld()} title={`Salvar o mundo agora${world.savedAt ? ` (última vez às ${fmtHour(world.savedAt)})` : ''}`} aria-label="Salvar o mundo agora">
                <Save size={16} />
              </button>
            )}
          </div>
        ) : (
          <span className="pace" title="Quem administra o mundo é que pausa e acelera">{ui.speed ? `${ui.speed}×` : 'Pausado'}</span>
        )}
        <button className="sound-btn" aria-pressed={prefs.volume > 0} onClick={toggleSound} title={prefs.volume ? 'Desligar o som (M)' : 'Ligar o som (M)'} aria-label={prefs.volume ? 'Desligar o som' : 'Ligar o som'}>
          {prefs.volume ? <Volume2 size={17} /> : <VolumeX size={17} />}
        </button>
      </div>

      {world && (world.link !== 'on' || !world.open) && (
        <p className={`world-note panel ${world.link === 'lost' ? 'lost' : ''}`} role="status">
          {world.link !== 'on' ? <CloudOff size={17} /> : <Moon size={17} />}
          <span>
            {world.reason ?? (world.link === 'lost' ? 'Sem conexão com o servidor. Tentando de novo…' : world.link === 'loading' ? 'Alcançando o mundo…' : `Fora do horário: o mundo está parado e abre ${world.hours}. Dá para olhar, mas não para construir.`)}
          </span>
          {world.reason && <button className="btn" onClick={onLeave}>Voltar aos mundos</button>}
        </p>
      )}

      <Directory ui={ui} onTab={(t) => s()?.setList(t)} onSelect={select} onRide={(k) => s()?.ride(k)} onVisit={(k, id) => s()?.visit(k, id)} onRanking={() => s()?.setDialog('ranking')} />

      {world && !loading && <Chat key={world.id} world={world} me={ui.company.id} people={ui.people} away={!!ui.dialog || ui.photo} size={prefs} onSize={(size) => setPrefs(size)} onSay={(text) => s()?.talk(text) ?? false} />}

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
          company={{ ...ui.company, color }}
          world={world?.name ?? null}
          onColor={(hex) => (world ? s()?.setCompanyColor(hex) : setPrefs({ company: hex }))}
          onCompanyName={(name) => s()?.renameCompany(name)}
          onLeave={onLeave}
          onPrefs={setPrefs}
          onLabels={() => s()?.toggleLabels()}
          onHelp={() => s()?.setDialog('help')}
          onNewMap={() => s()?.setDialog('newmap')}
          onClose={closeDialog}
        />
      )}
      {ui.dialog === 'map' && <WorldMap getScene={s} scale={prefs.scale} rules={ui.rules} relief={ui.relief} onClose={closeDialog} />}
      {ui.dialog === 'workshop' && ui.workshop && (
        <Workshop key={`oficina ${ui.workshop.train?.key}`} shop={ui.workshop} rules={ui.rules} money={ui.money} fleet={ui.vehicles} onDone={(pieces, twin, orders) => s()?.assembleTrain(pieces, twin, orders)} onSell={(k) => s()?.sellVehicle(k)} onClose={closeDialog} />
      )}
      {ui.dialog === 'ranking' && world && <Ranking rows={ui.ranking} world={world.name} onClose={closeDialog} />}
      {ui.finances && (
        <Finances
          data={ui.finances}
          fleet={ui.vehicles}
          money={ui.money}
          monthly={ui.monthly}
          calendar={ui.rules.calendar}
          onSelect={(key) => {
            closeDialog();
            select(key);
          }}
          onClose={closeDialog}
        />
      )}
      {ui.dialog === 'help' && <HelpDialog onClose={closeDialog} />}
      {ui.dialog === 'newmap' && <NewMapDialog seed={ui.seed} onStart={newMap} onClose={closeDialog} />}
      {ui.photo && <PhotoBar light={LIGHTS[ui.light]} onLight={() => setLight(LIGHTS[ui.light].next)} onSave={() => s()?.savePhoto()} onClose={() => s()?.setPhoto(false)} />}
      {riding && <RideBar v={riding} view={ui.ride!.view} onView={() => s()?.toggleRideView()} onClose={() => s()?.stopRide()} />}
      {loading && !failed && <LoadingScreen text={open && 'Entrando no mundo e montando o mapa'} />}
      {failed && (
        <div className="loading">
          <h1>Não deu para entrar</h1>
          <p>{failed}</p>
          <button className="menu-item primary" onClick={onLeave}>Voltar aos mundos</button>
        </div>
      )}
    </div>
  );
}
