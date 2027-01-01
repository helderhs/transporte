import { SOLO } from '@engine/game/settings';
import { COMPANY_COLORS } from '@engine/world/company';
import { CircleAlert, CircleCheck, CloudOff, Info, Moon, Newspaper } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { BuildDock, type BuildDockProps } from './components/BuildDock';
import { Chat } from './components/Chat';
import { HelpDialog, MenuDialog, NewMapDialog } from './components/Dialogs';
import { Directory } from './components/Directory';
import { Finances } from './components/Finances';
import { FirstSteps } from './components/FirstSteps';
import { LIGHTS, Minimap } from './components/Minimap';
import { BuildSheet, PhoneNav, PickBar, ToolStrip, ViewSheet, type PhonePanel } from './components/Phone';
import { ReliefScale } from './components/ReliefScale';
import { PhoneContext, useCover, useForm } from './components/Sheet';
import { TagCard } from './components/TagCard';
import { Ranking } from './components/Ranking';
import { WorldMap } from './components/WorldMap';
import { PhotoBar } from './components/PhotoBar';
import { RideBar } from './components/RideBar';
import { SidePanels } from './components/SidePanels';
import { PhoneTop, TopBar } from './components/TopBar';
import { VehiclePanel } from './components/VehiclePanel';
import { Workshop } from './components/Workshop';
import { say, useKeyboardInset, usePhone } from './device';
import { hexColor } from './format';
import { DEFAULT_VOLUME, usePrefs } from './prefs';
import { Scene3D } from './scene/Scene3D';
import type { Session } from './session/Session';
import type { GameUIState, LightingMode, PlaceKind } from './types';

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
  drawing: false,
  pending: false,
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

export interface AppProps {
  /** entra num mundo de vários jogadores; sem ela, é um mapa só para quem está nesta tela */
  open?: () => Promise<Session>;
  /** o que a tela de carregamento (em `Site`) deve dizer; `null` = pronto, pode sair da frente */
  onWait: (text: string | null) => void;
  onLeave?: () => void;
}

export default function App(props: AppProps) {
  return (
    <PhoneContext.Provider value={usePhone()}>
      <Play {...props} />
    </PhoneContext.Provider>
  );
}

function Play({ open, onWait, onLeave }: AppProps) {
  const appRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<Scene3D | null>(null);
  const [loading, setLoading] = useState(true);
  /** por que não deu para entrar no mundo */
  const [failed, setFailed] = useState<string | null>(null);
  const [ui, setUi] = useState(INITIAL);
  const [prefs, setPrefs] = usePrefs();
  const form = useForm();
  useKeyboardInset();
  // antes de pintar, para nunca aparecer um instante do jogo sem ela
  useLayoutEffect(() => onWait(!loading || failed ? null : open ? 'Entrando no mundo e montando o mapa' : 'Preparando o terreno, as cidades e as linhas'), [loading, failed]);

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

  useEffect(() => sceneRef.current?.setConfirmWork(prefs.confirm), [prefs.confirm, loading]);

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
  // sempre as mesmas funções: as linhas das listas só se refazem quando o conteúdo delas muda (`keep`)
  const select = useCallback((key: string) => {
    s()?.selectVehicle(key);
    s()?.focusVehicle(key);
  }, []);
  const ride = useCallback((key: string) => s()?.ride(key), []);
  const visit = useCallback((kind: PlaceKind, id: number) => s()?.visit(kind, id), []);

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
  const tooled = ui.tool !== 'pan';

  // ---- no celular uma coisa por vez cobre o mapa: a janela de alguma coisa ou um destes painéis

  const [panel, setPanel] = useState<PhonePanel>(null);
  const [unread, setUnread] = useState(0);
  const chatting = panel === 'chat';
  useCover(appRef, form, !loading, s);
  const win = ui.vehicle ? ui.vehicle.row.key : (['station', 'industry', 'town', 'railDepot', 'depot'] as const).filter((k) => ui[k]).map((k) => `${k} ${ui[k]!.id}`).join();
  const picking = !!form && !!ui.vehicle?.picking;
  useEffect(() => {
    if (!win || !form) return;
    // a lista continua embaixo da janela que ela abriu, e volta quando a janela se fecha
    setPanel((p) => (p === 'list' ? p : null));
    s()?.setTool('pan');
  }, [win, form]);
  useEffect(() => {
    if (tooled && form) setPanel(null);
  }, [tooled, form]);
  const openPanel = (p: PhonePanel) => {
    s()?.closePanels();
    if (p === 'list' && !ui.list) s()?.setList('fleet');
    setPanel(p);
  };

  const dock: BuildDockProps = {
    ui,
    onTool: (t) => {
      if (form) s()?.closePanels();
      s()?.setTool(t);
      setPanel(null);
    },
    onSignals: (o) => s()?.setSignals(o),
    onBridgeKind: (k) => s()?.setBridgeKind(k),
    onStationMode: (m) => s()?.setStationMode(m),
    onRotateAxis: () => s()?.rotateStationAxis(),
    onRoadStopKind: (k) => s()?.setRoadStopKind(k),
    onTerraMode: (m) => s()?.setTerraMode(m),
    onFinish: () => s()?.finishWork(),
    onDrop: () => s()?.dropWork(),
  };

  return (
    <div
      ref={appRef}
      className={`app ${ui.photo ? 'photo' : ui.ride ? 'riding' : ''} ${form ? `compact ${form}` : ''}`}
      style={{ '--company': hexColor(color), '--chat-w': prefs.chatW ? `${prefs.chatW}rem` : undefined, '--chat-h': prefs.chatH ? `${prefs.chatH}rem` : undefined } as CSSProperties}
      onClickCapture={(e) => {
        if ((e.target as HTMLElement).closest('button')) s()?.audio.play('click');
      }}
    >
      {/* tocar no mapa (arrastar não conta) guarda o painel aberto */}
      <div ref={hostRef} className="viewport" onClick={() => form && setPanel(null)} />
      <div className="vignette" />

      {form ? <PhoneTop ui={ui} prefs={prefs} getScene={s} onSound={toggleSound} /> : <TopBar ui={ui} prefs={prefs} getScene={s} onSound={toggleSound} />}

      {world && (world.link !== 'on' || !world.open) && (
        <p className={`world-note panel ${world.link === 'lost' ? 'lost' : ''}`} role="status">
          {world.link !== 'on' ? <CloudOff size={17} /> : <Moon size={17} />}
          <span>
            {world.reason ?? (world.link === 'lost' ? 'Sem conexão com o servidor. Tentando de novo…' : world.link === 'loading' ? 'Alcançando o mundo…' : `Fora do horário: o mundo está parado e abre ${world.hours}. Dá para olhar, mas não para construir.`)}
          </span>
          {world.reason && <button className="btn" onClick={onLeave}>Voltar aos mundos</button>}
        </p>
      )}

      {(!form || (panel === 'list' && !win)) && <Directory ui={ui} onTab={(t) => s()?.setList(t)} onClose={() => setPanel(null)} onSelect={select} onRide={ride} onVisit={visit} onRanking={() => s()?.setDialog('ranking')} />}

      {world && !loading && (
        <Chat
          key={world.id}
          world={world}
          me={ui.company.id}
          people={ui.people}
          away={!!ui.dialog || ui.photo}
          open={chatting}
          onOpen={(on) => (form && on ? openPanel('chat') : setPanel(on ? 'chat' : null))}
          onUnread={setUnread}
          size={prefs}
          onSize={(size) => setPrefs(size)}
          onSay={(text) => s()?.talk(text) ?? false}
        />
      )}

      <SidePanels
        ui={ui}
        onToggleStop={(k) => s()?.toggleStop(k)}
        onSelect={select}
        onVisit={visit}
        onClose={() => s()?.closePanels()}
        onBuildTrain={(d) => s()?.openWorkshop(d)}
        onChangeTrain={(k) => s()?.changeTrain(k)}
        onBuyRoad={(d, c, twin) => s()?.buyRoadVehicle(d, c, twin)}
        onRoute={(k) => s()?.planRoute(k)}
        onSell={(k) => s()?.sellVehicle(k)}
        onAdCampaign={(id) => s()?.townAdCampaign(id)}
        onFundBuildings={(id) => s()?.townFundBuildings(id)}
      />

      {ui.vehicle && !picking && (
        <VehiclePanel
          key={ui.vehicle.row.key}
          v={ui.vehicle}
          following={ui.followKey === ui.vehicle.row.key}
          onClose={() => s()?.closePanels()}
          onToggleStop={(k) => s()?.toggleStop(k)}
          onReverse={(k) => s()?.reverseTrain(k)}
          onSendToDepot={(k) => s()?.sendToDepot(k)}
          onFollow={(k) => s()?.follow(k)}
          onRide={ride}
          onLocate={(k) => s()?.focusVehicle(k)}
          onRename={(k, name) => s()?.renameVehicle(k, name)}
          onCallIn={(k) => (k[0] === 't' ? s()?.changeTrain(k) : s()?.callToGarage(k))}
          onOrder={(k, a) => s()?.editOrders(k, a)}
          onPick={(on) => s()?.setOrderPick(on)}
          onCopyFrom={(k, from, share) => s()?.copyOrdersFrom(k, from, share)}
        />
      )}

      {/* mesmo lugar das janelas: com uma aberta, o roteiro espera */}
      {prefs.steps && !loading && !win && !(form && (panel || tooled)) && (
        <FirstSteps ui={ui} onStart={(k) => s()?.startStep(k)} onClose={() => setPrefs({ steps: false })} />
      )}

      {!form && <Minimap getScene={s} ui={ui} scale={prefs.scale} zoom={prefs.mapZoom} onZoom={(mapZoom) => setPrefs({ mapZoom })} onLight={setLight} />}

      {ui.hover && !form && (
        <div className="tile-info panel">
          <b>{ui.hover.title}</b>
          <span>
            {ui.hover.sub && `${ui.hover.sub}, `}
            {ui.hover.altitude} m{ui.hover.slope && ', encosta'}
            <em>{ui.hover.coords}</em>
          </span>
        </div>
      )}

      {!form ? (
        <BuildDock {...dock} />
      ) : (
        <>
          {panel === 'build' && <BuildSheet tool={ui.tool} onTool={dock.onTool} onClose={() => setPanel(null)} />}
          {panel === 'view' && <ViewSheet ui={ui} getScene={s} onClose={() => setPanel(null)} />}
          {ui.reliefScale && !win && !panel && <ReliefScale scale={ui.reliefScale} />}
          {tooled ? (
            <ToolStrip {...dock} />
          ) : picking ? (
            <PickBar
              v={ui.vehicle!}
              onOrder={(a) => s()?.editOrders(ui.vehicle!.row.key, a)}
              onDone={() => s()?.setOrderPick(false)}
              onGo={() => {
                s()?.setOrderPick(false);
                s()?.toggleStop(ui.vehicle!.row.key);
              }}
            />
          ) : (
            <PhoneNav
              panel={win && panel === 'list' ? null : panel}
              onPanel={openPanel}
              onMap={() => s()?.setDialog('map')}
              problems={ui.vehicles.filter((v) => v.tone === 'bad').length}
              unread={world ? unread : null}
            />
          )}
        </>
      )}

      <div className="toasts" role="status">
        {ui.toasts.slice(form ? -2 : 0).map((t) => {
          const Icon = TOAST_ICONS[t.kind];
          return (
            <div key={t.id} className={`toast panel t-${t.kind}`}>
              <Icon size={19} />
              <div>
                <b>{t.title}</b>
                {t.text && <p>{say(t.text)}</p>}
              </div>
              {t.at && <button className="btn" onClick={() => s()?.flyTo(t.at!.x, t.at!.y)}>Ver</button>}
            </div>
          );
        })}
      </div>

      {/* custo ou motivo do erro, colado no cursor */}
      {ui.cursorTag && !(form && ui.pending) && (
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
