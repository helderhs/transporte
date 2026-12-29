import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { Rng } from '@engine/core/rng';
import { CARGO, CARGO_IDS } from '@engine/economy/cargo';
import { Economy } from '@engine/economy/Economy';
import {
  bit,
  LAYER_BRIDGE,
  LAYER_DEPOT,
  LAYER_TUNNEL,
  makeSeg,
  PIECE_EDGES,
  pickPiece,
  railDragPath,
  TRACK_X,
  type Placement,
} from '@engine/rail/track';
import { CAR_SPECS, carValue, presetCars, presetCost, type TrainKind } from '@engine/sim/catalog';
import { CompanyVehicle, reachableStops, ROAD_VEHICLE_SPEC, type RoadCargo } from '@engine/sim/CompanyVehicle';
import { stationOrder } from '@engine/sim/orders';
import { releaseAll } from '@engine/sim/pbs';
import { RoadVehicle, trafficKey, type RoadTraffic } from '@engine/sim/RoadVehicle';
import { busyKeys, SIGNAL_TYPE_NAMES, signalRed } from '@engine/sim/signals';
import { closedCrossings, KMH_PER_TILE, Train, trainInDepot, updateTrain } from '@engine/sim/Train';
import {
  applyRoad,
  applyTrack,
  buildBridge,
  buildDepot,
  buildRoadStop,
  buildRailDepot,
  buildStation,
  buildTunnel,
  buildWaypoint,
  checkDemolish,
  checkDepot,
  checkRailDepot,
  checkRoad,
  checkRoadStop,
  checkSignal,
  checkStationTile,
  checkTrack,
  checkWaypoint,
  COST,
  cycleSignal,
  demolish,
  depotDirFor,
  planBridge,
  planTunnel,
  railDepotDirFor,
  roadDragPlan,
  SIGNAL_LABEL,
  structureTiles,
  type Check,
} from '@engine/world/construction';
import { generateWorld } from '@engine/world/generate';
import { HOUSE_LABEL, HOUSES } from '@engine/world/houses';
import { applyTerra, planLevel, planRaise, type TerraPlan } from '@engine/world/terraform';
import {
  AD_CAMPAIGN_COST,
  adjustRating,
  FUND_BUILDINGS_COST,
  growthInterval,
  growTown,
  initTown,
  RATING_HOUSE_DOWN,
  RATING_TREE_DOWN,
  ratingLabel,
  recountPopulation,
  townZone,
  updateRadius,
} from '@engine/world/towns';
import { CROP_NAMES, Obj, Terrain } from '@engine/world/types';
import type { World } from '@engine/world/World';
import type {
  CursorTagData,
  DepotPanelData,
  GameUIState,
  HoverTileData,
  LightingMode,
  RailDepotPanelData,
  StationPanelData,
  ToastItem,
  Tool,
  TownPanelData,
  VehicleRowData,
} from '../types';
import { BuildOverlay, type PreviewCorner, type PreviewLine, type PreviewPiece, type PreviewTile } from './buildOverlay';
import { CHUNK_SIZE, chunkBounds, type TileBounds } from './dispose';
import { bridgeDeckVisualY, bridgeVisualY, buildNetwork, type NetworkResult } from './network';
import { buildScenery, type SceneryResult } from './scenery';
import { buildTerrain, ELEV, type TerrainResult } from './terrain';
import { createProceduralTextures, type ProceduralTextures } from './textures';
import { buildVehicleMesh, HEADLIGHT_BEAM_MAT, SmokeSystem } from './vehicles';

const fmtMoney = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
/** ~10,5x a área do mapa original (128x128 -> 416x416, múltiplo exato de CHUNK_SIZE = 32 -> 13x13 chunks). */
const MAP_SIZE_3D = 416;

interface LabelAnchor {
  id: string;
  text: string;
  sub?: string;
  kind: 'town' | 'rail' | 'road';
  pos: THREE.Vector3;
  el?: HTMLDivElement;
}

interface FloatingPopup {
  el: HTMLDivElement;
  pos: THREE.Vector3;
  age: number;
  life: number;
}

interface CloudCluster {
  g: THREE.Group;
  speed: number;
}

const PRESETS: Record<
  LightingMode,
  {
    skyTop: number;
    skyBot: number;
    fog: number;
    fogDensity: number;
    sunColor: number;
    sunInt: number;
    sunDir: [number, number, number];
    hemiSky: number;
    hemiGround: number;
    hemiInt: number;
    waterShallow: number;
    waterDeep: number;
    winEmissive: number;
    lampEmissive: number;
    cloudColor: number;
    cloudOpacity: number;
    bloomStrength: number;
    bloomThreshold: number;
    envInt: number;
    exposure: number;
    sunVisible: boolean;
  }
> = {
  day: {
    skyTop: 0x2d7fd6,
    skyBot: 0xc2e2fa,
    fog: 0xbddbf0,
    fogDensity: 0.0023,
    sunColor: 0xfff4d8,
    sunInt: 2.85,
    sunDir: [-54, 72, -36],
    hemiSky: 0xc8e8ff,
    hemiGround: 0x566948,
    hemiInt: 0.92,
    waterShallow: 0x45bec9,
    waterDeep: 0x135982,
    winEmissive: 0.02,
    lampEmissive: 0.18,
    cloudColor: 0xffffff,
    cloudOpacity: 0.28,
    bloomStrength: 0.08,
    bloomThreshold: 1.08,
    envInt: 0.45,
    exposure: 1.05,
    sunVisible: true,
  },
  golden: {
    skyTop: 0x2f4378,
    skyBot: 0xf7b980,
    fog: 0xe3b68e,
    fogDensity: 0.0026,
    sunColor: 0xffca8a,
    sunInt: 2.55,
    sunDir: [-85, 34, -26],
    hemiSky: 0xffcfa4,
    hemiGround: 0x444752,
    hemiInt: 0.82,
    waterShallow: 0x4db8c4,
    waterDeep: 0x164a6c,
    winEmissive: 0.58,
    lampEmissive: 1.25,
    cloudColor: 0xffdec2,
    cloudOpacity: 0.22,
    bloomStrength: 0.1,
    bloomThreshold: 1.15,
    envInt: 0.32,
    exposure: 1.0,
    sunVisible: true,
  },
  night: {
    skyTop: 0x050c1b,
    skyBot: 0x142646,
    fog: 0x0d1b33,
    fogDensity: 0.0036,
    sunColor: 0x7ea8eb,
    sunInt: 0.42,
    sunDir: [45, 65, 42],
    hemiSky: 0x1d345c,
    hemiGround: 0x0a111a,
    hemiInt: 0.28,
    waterShallow: 0x12324a,
    waterDeep: 0x071526,
    winEmissive: 1.15,
    lampEmissive: 1.9,
    cloudColor: 0x1d2c46,
    cloudOpacity: 0.0,
    bloomStrength: 0.26,
    bloomThreshold: 1.04,
    envInt: 0.08,
    exposure: 0.94,
    sunVisible: false,
  },
};

const TOOL_KEYS: Record<string, Tool> = {
  h: 'pan',
  '1': 'rail',
  '2': 'signal',
  '3': 'bridge',
  '4': 'tunnel',
  '5': 'station',
  '6': 'raildepot',
  '7': 'road',
  '8': 'roadstop',
  '9': 'depot',
  t: 'terraform',
  b: 'demolish',
  delete: 'demolish',
};

export class Scene3D {
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private sun: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;
  private skyMat: THREE.ShaderMaterial;
  private skyMesh: THREE.Mesh;
  private sunDisc: THREE.Mesh;
  private moonDisc: THREE.Mesh;
  private stars: THREE.Points;
  private fog: THREE.FogExp2;
  private tex: ProceduralTextures;
  private pmrem: THREE.PMREMGenerator;
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  private world!: World;
  private unsubWorld: (() => void) | null = null;
  private dirtyBounds: TileBounds | null = null;
  private eco!: Economy;
  private rng = new Rng((Date.now() & 0xffffff) ^ 0x5bd1e995);
  private terrain!: TerrainResult;
  private networkChunks = new Map<string, NetworkResult>();
  private sceneryChunks = new Map<string, SceneryResult>();
  private networkGroup = new THREE.Group();
  private sceneryGroup = new THREE.Group();
  private buildOverlay = new BuildOverlay();
  private smoke = new SmokeSystem();
  private worldRoot = new THREE.Group();
  private cloudsGroup = new THREE.Group();
  private clouds: CloudCluster[] = [];
  private cloudMat = new THREE.MeshStandardMaterial({ color: 0xffdec2, roughness: 1, transparent: true, opacity: 0.22, depthWrite: false });

  private trains: Train[] = [];
  private cars: RoadVehicle[] = [];
  private fleet: CompanyVehicle[] = [];
  private nextTrainId = 1;
  private nextRoadId = 1;
  private vehMeshes = new Map<string, { group: THREE.Group; lastX: number; lastY: number; lastZ: number; yaw: number; pitch: number }>();
  private labelAnchors: LabelAnchor[] = [];
  private labelsLayer: HTMLDivElement;
  private popupsLayer: HTMLDivElement;
  private popups: FloatingPopup[] = [];
  private projTmp = new THREE.Vector3();

  private raf = 0;
  private lastT = 0;
  private elapsed = 0;
  private keys = new Set<string>();
  private dayAcc = 0;
  private townDay = -1;
  private townMonth = -1;
  private signalTimer = 0;
  private smokeTimer = 0;
  private uiTimer = 0;
  private fpsAcc = 0;
  private fpsFrames = 0;
  private currentFps = 60;

  // estado de jogo e UI
  private seed = 0;
  private speed = 1;
  private light: LightingMode = 'golden';
  private tool: Tool = 'pan';
  private signalType = 0;
  private bridgeKind: 'rail' | 'road' = 'rail';
  private stationMode: 'station' | 'waypoint' = 'station';
  private stationAxis: 0 | 1 = 0;
  private roadStopKind: 'bus' | 'truck' = 'bus';
  private terraMode: 'raise' | 'lower' | 'level' = 'raise';
  private showLabels = true;
  private autoOrbit = false;
  private followKey: string | null = null;
  private vehiclesOpen = true;
  private showHelp = false;

  private openStationId: number | null = null;
  private openTownId: number | null = null;
  private openRailDepotId: number | null = null;
  private openDepotId: number | null = null;

  private toasts: ToastItem[] = [];
  private nextToastId = 1;
  private cursorTag: CursorTagData | null = null;
  private hoverTile: { fx: number; fy: number; x: number; y: number } | null = null;
  private pointerScreen = { x: 0, y: 0 };
  private dragStart: { fx: number; fy: number; x: number; y: number } | null = null;
  private panDownScreen: { x: number; y: number } | null = null;
  private hoverData: HoverTileData | null = null;

  private onUI: (s: GameUIState) => void;
  private disposed = false;

  constructor(private host: HTMLElement, onUI: (s: GameUIState) => void) {
    this.onUI = onUI;
    const w = host.clientWidth;
    const h = Math.max(1, host.clientHeight);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    host.appendChild(this.renderer.domElement);

    this.labelsLayer = document.createElement('div');
    this.labelsLayer.className = 'labels-layer';
    host.appendChild(this.labelsLayer);

    this.popupsLayer = document.createElement('div');
    this.popupsLayer.className = 'labels-layer';
    host.appendChild(this.popupsLayer);

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    const env = new RoomEnvironment();
    this.scene.environment = this.pmrem.fromScene(env, 0.04).texture;
    env.dispose();

    this.tex = createProceduralTextures();

    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.5, 1800);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.085;
    this.controls.screenSpacePanning = false;
    this.controls.zoomToCursor = true;
    this.controls.panSpeed = 1.2;
    this.controls.rotateSpeed = 0.72;
    this.controls.zoomSpeed = 1.25;
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.PAN,
      MIDDLE: THREE.MOUSE.ROTATE,
      RIGHT: THREE.MOUSE.ROTATE,
    };
    this.controls.touches = {
      ONE: THREE.TOUCH.PAN,
      TWO: THREE.TOUCH.DOLLY_ROTATE,
    };
    this.controls.maxPolarAngle = Math.PI * 0.44;
    this.controls.minPolarAngle = 0.2;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 380;
    this.controls.autoRotateSpeed = 0.7;
    this.controls.addEventListener('start', () => {
      this.followKey = null;
      if (this.autoOrbit) {
        this.autoOrbit = false;
        this.controls.autoRotate = false;
      }
    });

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.1, 0.42, 1.15);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.fog = new THREE.FogExp2(0xe3b68e, 0.0026);
    this.scene.fog = this.fog;

    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTop: { value: new THREE.Color(0x2f4378) },
        uBot: { value: new THREE.Color(0xf7b980) },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uTop;
        uniform vec3 uBot;
        varying vec3 vDir;
        void main() {
          float h = clamp(vDir.y * 1.45 + 0.14, 0.0, 1.0);
          gl_FragColor = vec4(mix(uBot, uTop, pow(h, 0.72)), 1.0);
        }
      `,
    });
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(1100, 24, 16), this.skyMat);
    this.skyMesh.position.set(MAP_SIZE_3D / 2, 0, MAP_SIZE_3D / 2);
    this.scene.add(this.skyMesh);

    this.sunDisc = new THREE.Mesh(
      new THREE.SphereGeometry(18, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xffe6b8, fog: false }),
    );
    this.scene.add(this.sunDisc);

    this.moonDisc = new THREE.Mesh(
      new THREE.SphereGeometry(13, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xe6effc, fog: false }),
    );
    this.scene.add(this.moonDisc);

    const starCount = 900;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(0.14 + Math.random() * 0.86);
      const r = 900;
      starPos[i * 3] = Math.sin(ph) * Math.cos(th) * r + MAP_SIZE_3D / 2;
      starPos[i * 3 + 1] = Math.cos(ph) * r;
      starPos[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * r + MAP_SIZE_3D / 2;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    this.stars = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({ color: 0xeef5ff, size: 2.2, sizeAttenuation: true, fog: false, transparent: true, opacity: 0.92 }),
    );
    this.scene.add(this.stars);

    this.hemi = new THREE.HemisphereLight(0xffcfa4, 0x444752, 0.82);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xffca8a, 2.55);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.00045;
    this.sun.shadow.normalBias = 0.038;
    const sc = this.sun.shadow.camera;
    sc.left = -45;
    sc.right = 45;
    sc.top = 45;
    sc.bottom = -45;
    sc.near = 10;
    sc.far = 260;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this.buildClouds();
    this.scene.add(this.worldRoot);
    this.scene.add(this.buildOverlay.group);
    this.scene.add(this.cloudsGroup);
    this.scene.add(this.smoke.group);

    const dom = this.renderer.domElement;
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    dom.addEventListener('contextmenu', this.onContextMenu);
    dom.addEventListener('pointermove', this.onPointerMove);
    dom.addEventListener('pointerdown', this.onPointerDown);
    dom.addEventListener('pointerup', this.onPointerUp);
    dom.addEventListener('pointerleave', this.onPointerLeave);

    const urlSeed = Number(new URLSearchParams(location.search).get('seed'));
    this.loadSeed(urlSeed || Math.floor(Math.random() * 1e6));
    this.setLighting('golden');
    this.emitUI();

    this.lastT = performance.now();
    this.loop(this.lastT);
  }

  private buildClouds() {
    const geo = new THREE.IcosahedronGeometry(1, 2);
    for (let k = 0; k < 20; k++) {
      const g = new THREE.Group();
      const puffs = 3 + (k % 2);
      for (let p = 0; p < puffs; p++) {
        const m = new THREE.Mesh(geo, this.cloudMat);
        const s = 1.6 + ((k * 7 + p * 11) % 8) * 0.16;
        m.scale.set(s * 1.55, s * 0.44, s * 1.05);
        m.position.set((p - puffs / 2) * 2.1, (p % 2) * 0.22, ((p * 3) % 2 - 0.5) * 0.95);
        g.add(m);
      }
      g.position.set((k * 43) % (MAP_SIZE_3D + 60) - 30, 35 + (k % 4) * 3.8, (k * 67) % (MAP_SIZE_3D + 40) - 20);
      this.cloudsGroup.add(g);
      this.clouds.push({ g, speed: 0.65 + (k % 4) * 0.2 });
    }
  }

  // ------------------------------------------------------------ mundo / rebuild

  loadSeed(seed: number) {
    this.seed = seed;
    this.followKey = null;
    this.dayAcc = 0;
    this.townDay = -1;
    this.townMonth = -1;
    this.nextTrainId = 1;
    this.nextRoadId = 1;
    this.closePanels();
    this.dragStart = null;
    this.buildOverlay.clear();

    for (const m of this.vehMeshes.values()) this.scene.remove(m.group);
    this.vehMeshes.clear();
    this.trains = [];
    this.cars = [];
    this.fleet = [];

    const gen = generateWorld(seed, MAP_SIZE_3D);
    this.unsubWorld?.();
    this.world = gen.world;
    this.dirtyBounds = null;
    this.unsubWorld = this.world.onTileChange((x, y) => this.markDirtyTile(x, y));
    this.eco = new Economy(this.world);
    for (const t of this.world.towns) initTown(t);

    this.rebuildWorldVisuals();

    for (const sp of gen.spawns) {
      let total = 0;
      for (const s of sp.segs) total += s.len;
      const id = this.nextTrainId++;
      const t = new Train(id, `Trem ${id}`, presetCars(sp.kind, 0), sp.segs, total, -1);
      const cargo = t.mainCargo;
      for (const sid of [sp.lastStation, sp.otherStation]) {
        const st = this.world.stations[sid];
        if (!st) continue;
        const g = this.eco.goods(st, cargo);
        g.enabled = true;
        g.lastVisit = 0;
        if (this.eco.supplies(st, cargo)) g.waiting = Math.round(t.load.capacity * 0.75);
      }
      t.orders =
        sp.kind === 'coal'
          ? [stationOrder(sp.lastStation, 'full'), stationOrder(sp.otherStation, 'none', 'unload')]
          : [stationOrder(sp.lastStation), stationOrder(sp.otherStation)];
      t.lastService = 0;
      this.trains.push(t);
    }

    this.spawnCars();
    this.setLighting(this.light);

    const fx = gen.focus.x + 0.5;
    const fz = gen.focus.y + 0.5;
    const fy = this.world.surfaceZ(fx, fz) * ELEV;
    this.controls.target.set(fx, fy, fz);
    this.camera.position.set(fx + 22, fy + 16, fz + 24);
    this.controls.update();

    this.toast('news', 'Ferrovias Horizonte 3D', 'Construa trilhos (1), estações (5), depósitos (6), estradas (7) e garagens (9). Direito gira a câmera.');
    this.emitUI();
  }

  private markDirtyTile(x: number, y: number) {
    if (!this.dirtyBounds) {
      this.dirtyBounds = { x0: x, y0: y, x1: x, y1: y };
      return;
    }
    if (x < this.dirtyBounds.x0) this.dirtyBounds.x0 = x;
    if (y < this.dirtyBounds.y0) this.dirtyBounds.y0 = y;
    if (x > this.dirtyBounds.x1) this.dirtyBounds.x1 = x;
    if (y > this.dirtyBounds.y1) this.dirtyBounds.y1 = y;
  }

  private clearChunks() {
    for (const ch of this.networkChunks.values()) {
      this.networkGroup.remove(ch.group);
      ch.dispose();
    }
    this.networkChunks.clear();
    for (const ch of this.sceneryChunks.values()) {
      this.sceneryGroup.remove(ch.group);
      ch.dispose();
    }
    this.sceneryChunks.clear();
  }

  private rebuildChunk(cx: number, cy: number) {
    const key = `${cx}_${cy}`;
    const b = chunkBounds(cx, cy, this.world.size);

    const prevNet = this.networkChunks.get(key);
    if (prevNet) {
      this.networkGroup.remove(prevNet.group);
      prevNet.dispose();
    }
    const net = buildNetwork(this.world, this.tex, b);
    this.networkChunks.set(key, net);
    this.networkGroup.add(net.group);

    const prevSc = this.sceneryChunks.get(key);
    if (prevSc) {
      this.sceneryGroup.remove(prevSc.group);
      prevSc.dispose();
    }
    const sc = buildScenery(this.world, this.tex, this.terrain.sampleVisualY, b);
    this.sceneryChunks.set(key, sc);
    this.sceneryGroup.add(sc.group);

    const p = PRESETS[this.light];
    for (const m of sc.emissiveMaterials) m.emissiveIntensity = p.winEmissive;
    for (const m of net.emissiveMaterials) m.emissiveIntensity = p.lampEmissive;
    net.lampGlowMaterial.opacity = this.light === 'night' ? 0.58 : this.light === 'golden' ? 0.24 : 0.0;
  }

  /** Reconstrói somente os chunks afetados pelas mudanças registradas em `world.touch()`. */
  private flushDirtyChunks(updateLabels = false) {
    const d = this.dirtyBounds;
    this.dirtyBounds = null;
    if (!d) return;
    const N = this.world.size;
    const margin = 2;
    const x0 = Math.max(0, d.x0 - margin);
    const y0 = Math.max(0, d.y0 - margin);
    const x1 = Math.min(N - 1, d.x1 + margin);
    const y1 = Math.min(N - 1, d.y1 + margin);
    this.terrain.updateArea({ x0, y0, x1, y1 });
    const chunksPerSide = Math.ceil(N / CHUNK_SIZE);
    const cx0 = Math.floor(x0 / CHUNK_SIZE);
    const cy0 = Math.floor(y0 / CHUNK_SIZE);
    const cx1 = Math.min(chunksPerSide - 1, Math.floor(x1 / CHUNK_SIZE));
    const cy1 = Math.min(chunksPerSide - 1, Math.floor(y1 / CHUNK_SIZE));
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) this.rebuildChunk(cx, cy);
    }
    if (updateLabels) this.buildLabels();
    this.signalTimer = 0;
  }

  private rebuildWorldVisuals() {
    this.clearChunks();
    this.worldRoot.clear();
    this.terrain?.dispose();
    this.terrain = buildTerrain(this.world, this.tex);
    this.worldRoot.add(this.terrain.group, this.networkGroup, this.sceneryGroup);
    const chunksPerSide = Math.ceil(this.world.size / CHUNK_SIZE);
    for (let cy = 0; cy < chunksPerSide; cy++) {
      for (let cx = 0; cx < chunksPerSide; cx++) this.rebuildChunk(cx, cy);
    }
    this.buildLabels();
    this.applyLightingToMaterials();
    this.signalTimer = 0;
    this.dirtyBounds = null;
  }

  private spawnCars() {
    const w = this.world;
    const town: number[] = [];
    const country: number[] = [];
    for (let i = 0; i < w.size * w.size; i++) {
      if (!w.road[i] || w.track[i]) continue;
      (w.roadTown[i] ? town : country).push(i);
    }
    const pop = w.towns.reduce((s, t) => s + t.population, 0);
    const total = Math.min(72, Math.round(pop / 150) + 12);
    const kinds: [string, number][] = [
      ['car_0', 1], ['car_1', 1], ['car_2', 0.7], ['car_3', 1], ['car_4', 0.7], ['car_5', 0.5], ['bus', 0.9], ['truck', 0.8],
    ];
    for (let k = 0; k < total; k++) {
      const list = country.length && this.rng.chance(0.22) ? country : town;
      if (!list.length) break;
      const i = this.rng.pick(list);
      const mask = w.road[i];
      const edges = [0, 1, 2, 3].filter((e) => mask & (1 << e));
      if (!edges.length) continue;
      const from = this.rng.pick(edges);
      const others = edges.filter((e) => e !== from);
      const to = others.length ? this.rng.pick(others) : from;
      const kind = this.rng.weighted(kinds);
      const speed = kind === 'bus' || kind === 'truck' ? 0.9 : this.rng.float(1.05, 1.35);
      const c = new RoadVehicle(k + 1, kind as never, i % w.size, (i / w.size) | 0, from, to, speed);
      c.t = this.rng.float(0, 0.9);
      this.cars.push(c);
    }
  }

  // ------------------------------------------------------------ labels & popups

  private clearLabelNodes() {
    for (const a of this.labelAnchors) a.el?.remove();
    this.labelAnchors = [];
  }

  private buildLabels() {
    this.clearLabelNodes();
    const add = (a: LabelAnchor) => {
      const el = document.createElement('div');
      el.className = `map-label kind-${a.kind}`;
      el.style.display = 'none';
      const name = document.createElement('span');
      name.className = 'map-label-name';
      name.textContent = a.text;
      el.appendChild(name);
      if (a.sub) {
        const sub = document.createElement('span');
        sub.className = 'map-label-sub';
        sub.textContent = a.sub;
        el.appendChild(sub);
      }
      this.labelsLayer.appendChild(el);
      a.el = el;
      this.labelAnchors.push(a);
    };

    for (const t of this.world.towns) {
      add({
        id: `town_${t.id}`,
        text: t.name,
        sub: `${t.population.toLocaleString('pt-BR')} hab.`,
        kind: 'town',
        pos: new THREE.Vector3(t.x + 0.5, this.world.surfaceZ(t.x + 0.5, t.y + 0.5) * ELEV + 2.1, t.y + 0.5),
      });
    }
    for (const st of this.world.stations) {
      if (st.removed || !st.tiles.length) continue;
      const mid = st.tiles[Math.floor(st.tiles.length / 2)];
      const dup = this.world.towns.some((t) => st.name.toLowerCase() === t.name.toLowerCase() && Math.hypot(t.x - mid.x, t.y - mid.y) < 12);
      if (dup) continue;
      add({
        id: `st_${st.id}`,
        text: st.name,
        kind: st.kind === 'rail' ? 'rail' : 'road',
        pos: new THREE.Vector3(mid.x + 0.5, this.world.surfaceZ(mid.x + 0.5, mid.y + 0.5) * ELEV + 1.35, mid.y + 0.5),
      });
    }
  }

  private updateLabelsDOM(dt: number) {
    const width = this.host.clientWidth;
    const height = this.host.clientHeight;
    const proj = this.projTmp;

    if (!this.showLabels) {
      this.labelsLayer.style.display = 'none';
    } else {
      this.labelsLayer.style.display = '';
      for (const a of this.labelAnchors) {
        const el = a.el;
        if (!el) continue;
        proj.copy(a.pos).project(this.camera);
        const d = this.camera.position.distanceTo(a.pos);
        const maxD = a.kind === 'town' ? 145 : 58;
        const sx = (proj.x * 0.5 + 0.5) * width;
        const sy = (-proj.y * 0.5 + 0.5) * height;
        const ok = proj.z > -1 && proj.z < 1 && d < maxD && sy > 74 && sy < height - 102 && sx > 40 && sx < width - 40;
        if (!ok) {
          if (el.style.display !== 'none') el.style.display = 'none';
          continue;
        }
        if (el.style.display === 'none') el.style.display = '';
        el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
      }
    }

    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.age += dt;
      const t = p.age / p.life;
      if (t >= 1) {
        p.el.remove();
        this.popups.splice(i, 1);
        continue;
      }
      proj.copy(p.pos).project(this.camera);
      const sx = (proj.x * 0.5 + 0.5) * width;
      const sy = (-proj.y * 0.5 + 0.5) * height - t * 38;
      p.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
      p.el.style.opacity = t < 0.7 ? '1' : String((1 - t) / 0.3);
    }
  }

  private popupMoney(tx: number, ty: number, text: string, color: string) {
    const el = document.createElement('div');
    el.className = 'money-popup';
    el.style.color = color;
    el.textContent = text;
    this.popupsLayer.appendChild(el);
    this.popups.push({
      el,
      pos: new THREE.Vector3(tx + 0.5, this.world.surfaceZ(tx + 0.5, ty + 0.5) * ELEV + 1.0, ty + 0.5),
      age: 0,
      life: 2.0,
    });
  }

  private toast(kind: ToastItem['kind'], title: string, text?: string, ms = 4200) {
    const id = this.nextToastId++;
    this.toasts = [...this.toasts.slice(-3), { id, kind, title, text }];
    this.emitUI();
    setTimeout(() => {
      this.toasts = this.toasts.filter((x) => x.id !== id);
      if (!this.disposed) this.emitUI();
    }, ms);
  }

  // ------------------------------------------------------------ raycast & ferramentas

  private pickTerrain(clientX: number, clientY: number) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const nx = ((clientX - r.left) / r.width) * 2 - 1;
    const ny = -((clientY - r.top) / r.height) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);

    const p = new THREE.Vector3();
    if (this.terrain && this.terrain.pickRay(this.raycaster.ray, p)) {
      // acerto O(1) via raymarch
    } else if (!this.raycaster.ray.intersectPlane(this.groundPlane, p)) return null;

    const fx = p.x;
    const fy = p.z;
    const x = Math.floor(fx);
    const y = Math.floor(fy);
    if (!this.world.inside(x, y)) return null;
    return { fx, fy, x, y };
  }

  private trackPieceAt(m: { fx: number; fy: number; x: number; y: number }): number {
    const bits = this.world.track[this.world.idx(m.x, m.y)];
    if (!bits) return -1;
    const pref = pickPiece(m.fx - m.x, m.fy - m.y);
    if (bits & bit(pref)) return pref;
    for (let p = 0; p < 6; p++) if (bits & bit(p)) return p;
    return -1;
  }

  private railPlan(): Placement[] {
    const m = this.hoverTile;
    if (!m) return [];
    if (!this.dragStart) return [{ x: m.x, y: m.y, piece: pickPiece(m.fx - m.x, m.fy - m.y) }];
    return railDragPath(this.dragStart.fx, this.dragStart.fy, m.fx, m.fy);
  }

  private roadPlan() {
    const m = this.hoverTile;
    if (!m) return [];
    if (!this.dragStart) {
      const i = this.world.idx(m.x, m.y);
      let mask = 0;
      if (!this.world.road[i]) mask = Math.abs(m.fx - m.x - 0.5) > Math.abs(m.fy - m.y - 0.5) ? 10 : 5;
      else mask = 0;
      return mask ? [{ x: m.x, y: m.y, add: mask }] : [];
    }
    return roadDragPlan(this.world, this.dragStart.x, this.dragStart.y, m.x, m.y);
  }

  private stationPlan() {
    const m = this.hoverTile;
    if (!m) return { tiles: [] as { x: number; y: number }[], axis: this.stationAxis };
    const x0 = this.dragStart ? Math.min(this.dragStart.x, m.x) : m.x;
    const x1 = this.dragStart ? Math.max(this.dragStart.x, m.x) : m.x;
    const y0 = this.dragStart ? Math.min(this.dragStart.y, m.y) : m.y;
    const y1 = this.dragStart ? Math.max(this.dragStart.y, m.y) : m.y;
    const tiles: { x: number; y: number }[] = [];
    for (let y = y0; y <= Math.min(y1, y0 + 7); y++) {
      for (let x = x0; x <= Math.min(x1, x0 + 7); x++) {
        if (this.world.inside(x, y)) tiles.push({ x, y });
      }
    }
    return { tiles, axis: this.stationAxis };
  }

  private areaPlan() {
    const m = this.hoverTile;
    if (!m) return [];
    const x0 = this.dragStart ? Math.min(this.dragStart.x, m.x) : m.x;
    const x1 = this.dragStart ? Math.max(this.dragStart.x, m.x) : m.x;
    const y0 = this.dragStart ? Math.min(this.dragStart.y, m.y) : m.y;
    const y1 = this.dragStart ? Math.max(this.dragStart.y, m.y) : m.y;
    const out: { x: number; y: number }[] = [];
    for (let y = y0; y <= Math.min(y1, y0 + 14); y++) {
      for (let x = x0; x <= Math.min(x1, x0 + 14); x++) {
        if (this.world.inside(x, y)) out.push({ x, y });
      }
    }
    return out;
  }

  private terraPlan(): TerraPlan | null {
    const m = this.hoverTile;
    if (!m) return null;
    const w = this.world;
    const n1 = w.size + 1;
    const cl = (v: number) => Math.max(0, Math.min(w.size, Math.round(v)));
    const cx1 = cl(m.fx);
    const cy1 = cl(m.fy);
    const cx0 = this.dragStart ? cl(this.dragStart.fx) : cx1;
    const cy0 = this.dragStart ? cl(this.dragStart.fy) : cy1;
    if (this.terraMode === 'level') return planLevel(w, cx0, cy0, cx1, cy1, w.corner(cx0, cy0));
    const corners: number[] = [];
    for (let cy = Math.min(cy0, cy1); cy <= Math.max(cy0, cy1); cy++) {
      for (let cx = Math.min(cx0, cx1); cx <= Math.max(cx0, cx1); cx++) corners.push(cy * n1 + cx);
    }
    return planRaise(w, corners, this.terraMode === 'raise' ? 1 : -1);
  }

  private updatePreview() {
    const w = this.world;
    const m = this.hoverTile;
    if (!m) {
      this.buildOverlay.clear();
      this.cursorTag = null;
      this.hoverData = null;
      return;
    }

    this.hoverData = this.describeTile(m.x, m.y);
    const tiles: PreviewTile[] = [];
    const pieces: PreviewPiece[] = [];
    const lines: PreviewLine[] = [];
    const corners: PreviewCorner[] = [];
    let tag: CursorTagData | null = null;

    const costTag = (cost: number, reason?: string, sub?: string): CursorTagData | null => {
      if (reason) return { x: this.pointerScreen.x, y: this.pointerScreen.y, text: reason, kind: 'error' };
      if (cost > 0) return { x: this.pointerScreen.x, y: this.pointerScreen.y, text: fmtMoney(cost), sub, kind: cost <= w.money ? 'cost' : 'error' };
      return null;
    };

    switch (this.tool) {
      case 'pan':
        tiles.push({ x: m.x, y: m.y, color: 0xffffff, alpha: 0.14 });
        break;

      case 'rail': {
        let cost = 0;
        let err: string | undefined;
        for (const p of this.railPlan()) {
          const c = checkTrack(w, p.x, p.y, p.piece);
          pieces.push({ x: p.x, y: p.y, piece: p.piece, ok: c.ok });
          if (c.ok && !c.noop) cost += c.cost;
          else if (!c.ok) err ??= c.reason;
        }
        tag = costTag(cost, err, 'Trilhos');
        break;
      }

      case 'signal': {
        const piece = this.trackPieceAt(m);
        if (piece < 0) {
          tiles.push({ x: m.x, y: m.y, color: 0xff5a52, alpha: 0.25 });
          tag = { x: this.pointerScreen.x, y: this.pointerScreen.y, text: 'Clique sobre um trilho', kind: 'error' };
        } else {
          const c = checkSignal(w, m.x, m.y, piece);
          pieces.push({ x: m.x, y: m.y, piece, ok: c.ok });
          tag = costTag(c.cost, c.reason, SIGNAL_TYPE_NAMES[this.signalType]);
        }
        break;
      }

      case 'bridge': {
        const sx = this.dragStart ? this.dragStart.x : m.x;
        const sy = this.dragStart ? this.dragStart.y : m.y;
        const p = planBridge(w, sx, sy, m.x, m.y, this.bridgeKind);
        if (p.ok) {
          for (const t of structureTiles(p, p.span)) tiles.push({ x: t.x, y: t.y, color: 0x6dffaa, alpha: 0.3 });
          const previewZ = bridgeDeckVisualY(w, { id: -1, kind: this.bridgeKind, x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1, dir: p.dir, base: p.h }) / ELEV;
          lines.push({
            x0: p.x0 + 0.5,
            y0: p.y0 + 0.5,
            x1: p.x1 + 0.5,
            y1: p.y1 + 0.5,
            z0: previewZ,
            z1: previewZ,
            ok: true,
            width: 0.5,
          });
          tag = costTag(p.cost, undefined, `Ponte · ${p.span + 2} tiles`);
        } else {
          tiles.push({ x: m.x, y: m.y, color: 0xff5a52, alpha: 0.28 });
          tag = { x: this.pointerScreen.x, y: this.pointerScreen.y, text: p.reason ?? 'Arraste entre duas pontas', kind: 'info' };
        }
        break;
      }

      case 'tunnel': {
        const p = planTunnel(w, m.x, m.y);
        if (p.ok) {
          for (const t of structureTiles(p, p.span)) tiles.push({ x: t.x, y: t.y, color: 0x6dffaa, alpha: 0.28 });
          lines.push({ x0: p.x0 + 0.5, y0: p.y0 + 0.5, x1: p.x1 + 0.5, y1: p.y1 + 0.5, z0: p.h, z1: p.h, ok: true, width: 0.45 });
          tag = costTag(p.cost, undefined, `Túnel · ${p.span + 2} tiles`);
        } else {
          tiles.push({ x: m.x, y: m.y, color: 0xff5a52, alpha: 0.28 });
          tag = costTag(0, p.reason);
        }
        break;
      }

      case 'station': {
        if (this.stationMode === 'waypoint') {
          const c = checkWaypoint(w, m.x, m.y);
          tiles.push({ x: m.x, y: m.y, color: c.ok ? 0x6dffaa : 0xff5a52, alpha: 0.35 });
          tag = costTag(c.cost, c.reason, 'Ponto de passagem');
        } else {
          const { tiles: list, axis } = this.stationPlan();
          let cost = 0;
          let err: string | undefined;
          for (const t of list) {
            const c = checkStationTile(w, t.x, t.y, axis);
            tiles.push({ x: t.x, y: t.y, color: c.ok ? 0x5aa6ff : 0xff5a52, alpha: 0.38 });
            if (c.ok && !c.noop) cost += c.cost;
            else if (!c.ok) err ??= c.reason;
          }
          tag = costTag(cost, err, `Estação · ${list.length} tile(s)`);
        }
        break;
      }

      case 'raildepot': {
        const dir = railDepotDirFor(w, m.x, m.y, m.fx - m.x, m.fy - m.y);
        const c = checkRailDepot(w, m.x, m.y, dir);
        tiles.push({ x: m.x, y: m.y, color: c.ok ? 0x5aa6ff : 0xff5a52, alpha: 0.38 });
        tag = costTag(c.cost, c.reason, 'Depósito ferroviário');
        break;
      }

      case 'road': {
        let cost = 0;
        let err: string | undefined;
        const plan = this.roadPlan();
        for (const p of plan) {
          const c = checkRoad(w, p.x, p.y, p.add);
          tiles.push({ x: p.x, y: p.y, color: c.ok ? 0xf5c04e : 0xff5a52, alpha: 0.35 });
          if (c.ok && !c.noop) cost += c.cost;
          else if (!c.ok) err ??= c.reason;
        }
        if (!plan.length) tiles.push({ x: m.x, y: m.y, color: 0xf5c04e, alpha: 0.2 });
        tag = costTag(cost, err, 'Estrada');
        break;
      }

      case 'roadstop': {
        const c = checkRoadStop(w, m.x, m.y);
        tiles.push({ x: m.x, y: m.y, color: c.ok ? 0xf5c04e : 0xff5a52, alpha: 0.38 });
        tag = costTag(c.cost, c.reason, this.roadStopKind === 'bus' ? 'Ponto de ônibus' : 'Terminal de carga');
        break;
      }

      case 'depot': {
        const dir = depotDirFor(w, m.x, m.y, m.fx - m.x, m.fy - m.y);
        const c = checkDepot(w, m.x, m.y, dir);
        tiles.push({ x: m.x, y: m.y, color: c.ok ? 0xf5c04e : 0xff5a52, alpha: 0.38 });
        tag = costTag(c.cost, c.reason, 'Garagem rodoviária');
        break;
      }

      case 'terraform': {
        const p = this.terraPlan();
        if (p) {
          for (const i of p.tiles) tiles.push({ x: i % w.size, y: (i / w.size) | 0, color: p.ok ? 0xe0b970 : 0xff5a52, alpha: 0.28 });
          const n1 = w.size + 1;
          for (const ci of p.changes.keys()) {
            if (corners.length < 48) corners.push({ cx: ci % n1, cy: (ci / n1) | 0, ok: p.ok });
          }
          const lbl = this.terraMode === 'raise' ? 'Subir' : this.terraMode === 'lower' ? 'Baixar' : 'Nivelar';
          tag = p.ok ? costTag(p.cost, undefined, `${lbl} · ${p.changes.size} canto(s)`) : costTag(0, p.reason);
        }
        break;
      }

      case 'demolish': {
        let cost = 0;
        let err: string | undefined;
        for (const t of this.areaPlan()) {
          const c = checkDemolish(w, t.x, t.y);
          if (c.noop) continue;
          tiles.push({ x: t.x, y: t.y, color: c.ok ? 0xff7043 : 0x888888, alpha: c.ok ? 0.38 : 0.2 });
          if (c.ok) cost += c.cost;
          else err ??= c.reason;
        }
        tag = costTag(cost, err, 'Demolir');
        break;
      }
    }

    this.buildOverlay.render(w, tiles, pieces, lines, corners);
    this.cursorTag = tag;
  }

  private commitTool() {
    const w = this.world;
    const m = this.hoverTile;
    if (!m) return;

    let spent = 0;
    let err: string | undefined;
    let changed = false;
    let last: { x: number; y: number } | null = null;

    const pay = (c: Check) => {
      if (w.money < c.cost) {
        err = 'Dinheiro insuficiente';
        return false;
      }
      w.money -= c.cost;
      spent += c.cost;
      return true;
    };

    const cutTree = (x: number, y: number) => {
      if (w.obj[w.idx(x, y)] !== Obj.Trees) return;
      const tz = townZone(w, x, y);
      if (tz) adjustRating(tz, RATING_TREE_DOWN);
    };

    switch (this.tool) {
      case 'rail': {
        for (const p of this.railPlan()) {
          const c = checkTrack(w, p.x, p.y, p.piece);
          if (!c.ok) {
            err ??= c.reason;
            continue;
          }
          if (c.noop) continue;
          if (!pay(c)) break;
          cutTree(p.x, p.y);
          applyTrack(w, p.x, p.y, p.piece);
          last = p;
          changed = true;
        }
        break;
      }

      case 'signal': {
        const piece = this.trackPieceAt(m);
        if (piece < 0) err = 'Clique sobre um trilho';
        else {
          const c = checkSignal(w, m.x, m.y, piece);
          if (!c.ok) err = c.reason;
          else if (pay(c)) {
            const r = cycleSignal(w, m.x, m.y, piece, this.signalType);
            changed = true;
            last = m;
            this.toast('info', r.mode ? `Sinal ${SIGNAL_TYPE_NAMES[this.signalType]} · ${SIGNAL_LABEL[r.mode]}` : 'Sinal removido', undefined, 2200);
          }
        }
        break;
      }

      case 'bridge': {
        const sx = this.dragStart ? this.dragStart.x : m.x;
        const sy = this.dragStart ? this.dragStart.y : m.y;
        const p = planBridge(w, sx, sy, m.x, m.y, this.bridgeKind);
        if (!p.ok) err = p.reason;
        else if (pay({ ok: true, cost: p.cost })) {
          buildBridge(w, p, this.bridgeKind);
          changed = true;
          last = { x: p.x0, y: p.y0 };
          this.toast('success', 'Ponte construída!', `${p.span + 2} tiles.`);
        }
        break;
      }

      case 'tunnel': {
        const p = planTunnel(w, m.x, m.y);
        if (!p.ok) err = p.reason;
        else if (pay({ ok: true, cost: p.cost })) {
          buildTunnel(w, p);
          changed = true;
          last = { x: p.x0, y: p.y0 };
          this.toast('success', 'Túnel construído!', `${p.span + 2} tiles.`);
        }
        break;
      }

      case 'station': {
        if (this.stationMode === 'waypoint') {
          const c = checkWaypoint(w, m.x, m.y);
          if (!c.ok) err = c.reason;
          else if (!c.noop && pay(c)) {
            const id = buildWaypoint(w, m.x, m.y);
            changed = true;
            last = m;
            this.toast('success', w.waypoints[id].name, 'Ponto de passagem criado.');
          }
        } else {
          const { tiles, axis } = this.stationPlan();
          const ok: { x: number; y: number }[] = [];
          let total = 0;
          for (const t of tiles) {
            const c = checkStationTile(w, t.x, t.y, axis);
            if (!c.ok) {
              err ??= c.reason;
              continue;
            }
            if (c.noop) continue;
            if (w.money < total + c.cost) {
              err = 'Dinheiro insuficiente';
              break;
            }
            total += c.cost;
            ok.push(t);
          }
          if (ok.length) {
            for (const t of ok) cutTree(t.x, t.y);
            const id = buildStation(w, ok, axis);
            w.money -= total;
            spent += total;
            changed = true;
            last = ok[ok.length - 1];
            this.toast('success', `Estação ${w.stations[id].name}`, `${ok.length} tile(s) de plataforma.`);
          }
        }
        break;
      }

      case 'raildepot': {
        const i = w.idx(m.x, m.y);
        if (w.obj[i] === Obj.RailDepot) {
          this.openPanel('railDepot', w.objData[i]);
          return;
        }
        const dir = railDepotDirFor(w, m.x, m.y, m.fx - m.x, m.fy - m.y);
        const c = checkRailDepot(w, m.x, m.y, dir);
        if (!c.ok) err = c.reason;
        else if (pay(c)) {
          cutTree(m.x, m.y);
          const id = buildRailDepot(w, m.x, m.y, dir);
          changed = true;
          last = m;
          this.openPanel('railDepot', id);
          this.toast('success', w.railDepots[id].name, 'Ligue um trilho ao portão e compre trens.');
        }
        break;
      }

      case 'road': {
        for (const p of this.roadPlan()) {
          const c = checkRoad(w, p.x, p.y, p.add);
          if (!c.ok) {
            err ??= c.reason;
            continue;
          }
          if (c.noop) continue;
          if (!pay(c)) break;
          cutTree(p.x, p.y);
          applyRoad(w, p.x, p.y, p.add);
          changed = true;
          last = p;
        }
        break;
      }

      case 'roadstop': {
        const c = checkRoadStop(w, m.x, m.y);
        if (!c.ok) err = c.reason;
        else if (!c.noop && pay(c)) {
          const id = buildRoadStop(w, m.x, m.y, this.roadStopKind);
          changed = true;
          last = m;
          this.toast('success', w.stations[id].name, 'Ponto incluído na rede rodoviária.');
        }
        break;
      }

      case 'depot': {
        const i = w.idx(m.x, m.y);
        if (w.obj[i] === Obj.Depot) {
          this.openPanel('depot', w.objData[i]);
          return;
        }
        const dir = depotDirFor(w, m.x, m.y, m.fx - m.x, m.fy - m.y);
        const c = checkDepot(w, m.x, m.y, dir);
        if (!c.ok) err = c.reason;
        else if (pay(c)) {
          cutTree(m.x, m.y);
          const id = buildDepot(w, m.x, m.y, dir);
          changed = true;
          last = m;
          this.openPanel('depot', id);
        }
        break;
      }

      case 'terraform': {
        const p = this.terraPlan();
        if (p && !p.ok) err = p.reason;
        else if (p && p.changes.size && pay({ ok: true, cost: p.cost })) {
          applyTerra(w, p);
          changed = true;
          last = m;
        }
        break;
      }

      case 'demolish': {
        for (const t of this.areaPlan()) {
          const c = checkDemolish(w, t.x, t.y);
          if (!c.ok) {
            err ??= c.reason;
            continue;
          }
          if (c.noop) continue;
          if (!pay(c)) break;
          const i = w.idx(t.x, t.y);
          if (w.obj[i] === Obj.House) {
            const tz = townZone(w, t.x, t.y);
            if (tz) adjustRating(tz, RATING_HOUSE_DOWN);
          }
          cutTree(t.x, t.y);
          demolish(w, t.x, t.y);
          if (!w.road[i]) this.cars = this.cars.filter((car) => car.x !== t.x || car.y !== t.y);
          changed = true;
          last = t;
        }
        break;
      }
    }

    if (spent > 0 && last) this.popupMoney(last.x, last.y, `-${fmtMoney(spent)}`, '#ffd166');
    if (err) this.toast('error', 'Não foi possível', err, 2800);
    if (changed) {
      const labelChanged =
        this.tool === 'station' || this.tool === 'roadstop' || this.tool === 'demolish' || this.tool === 'raildepot' || this.tool === 'depot';
      if (this.dirtyBounds) this.flushDirtyChunks(labelChanged);
      else this.rebuildWorldVisuals();
      for (const t of this.trains) t.replan(w);
      this.eco.invalidate();
      this.emitUI();
    }
  }

  private clickInspect() {
    const m = this.hoverTile;
    if (!m) return;
    const w = this.world;
    const i = w.idx(m.x, m.y);
    const o = w.obj[i];
    if (o === Obj.Station || o === Obj.RoadStop) {
      this.openPanel('station', w.station[i]);
    } else if (o === Obj.RailDepot) {
      this.openPanel('railDepot', w.objData[i]);
    } else if (o === Obj.Depot) {
      this.openPanel('depot', w.objData[i]);
    } else if (o === Obj.House || (w.road[i] && w.roadTown[i])) {
      const tid = w.townAt[i] >= 0 ? w.townAt[i] : w.nearestTown(m.x, m.y)?.id;
      if (tid !== undefined && tid >= 0) this.openPanel('town', tid);
    } else {
      this.closePanels();
    }
  }

  private describeTile(x: number, y: number): HoverTileData {
    const w = this.world;
    const i = w.idx(x, y);
    const o = w.obj[i];
    let title = 'Campo';
    let sub: string | undefined;
    if (o === Obj.Station) title = `Estação ${w.stations[w.station[i]]?.name ?? ''}`;
    else if (o === Obj.RoadStop) title = w.stations[w.station[i]]?.name ?? 'Ponto';
    else if (o === Obj.RailDepot) title = w.railDepots[w.objData[i]]?.name ?? 'Depósito';
    else if (o === Obj.Depot) title = w.depots[w.objData[i]]?.name ?? 'Garagem';
    else if (o === Obj.House) {
      title = HOUSE_LABEL[HOUSES[w.objData[i]]?.kind ?? 'house'];
      sub = w.towns[w.townAt[i]]?.name;
    } else if (o === Obj.Industry) title = w.industries[w.industryAt[i]]?.name ?? 'Indústria';
    else if (w.track[i]) title = w.road[i] ? 'Passagem de nível' : 'Ferrovia';
    else if (w.road[i]) title = w.roadTown[i] ? 'Rua urbana' : 'Estrada';
    else if (o === Obj.Trees) title = 'Floresta';
    else if (w.terrain[i] === Terrain.Water) title = 'Água';
    else if (w.terrain[i] === Terrain.Field) {
      title = 'Plantação';
      sub = CROP_NAMES[w.crop[i] & 7];
    } else if (w.terrain[i] === Terrain.Rough) title = 'Terreno acidentado';
    else if (w.terrain[i] === Terrain.Dirt) title = 'Terra batida';

    return {
      title,
      sub,
      altitude: w.tileBase(x, y) * 25,
      slope: !w.isFlat(x, y),
      coords: `${x}, ${y}`,
    };
  }

  // ------------------------------------------------------------ eventos de input

  private onPointerMove = (e: PointerEvent) => {
    this.pointerScreen = { x: e.clientX, y: e.clientY };
    this.hoverTile = this.pickTerrain(e.clientX, e.clientY);
    this.updatePreview();
  };

  private onPointerDown = (e: PointerEvent) => {
    this.pointerScreen = { x: e.clientX, y: e.clientY };
    if (this.tool === 'pan') {
      if (e.button === 0) this.panDownScreen = { x: e.clientX, y: e.clientY };
      return;
    }
    if (e.button === 0) {
      this.hoverTile = this.pickTerrain(e.clientX, e.clientY);
      if (this.hoverTile) {
        this.dragStart = { ...this.hoverTile };
        this.updatePreview();
      }
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    if (this.tool === 'pan') {
      if (e.button === 0 && this.panDownScreen) {
        const moved = Math.hypot(e.clientX - this.panDownScreen.x, e.clientY - this.panDownScreen.y);
        if (moved < 5) {
          this.hoverTile = this.pickTerrain(e.clientX, e.clientY);
          this.clickInspect();
        }
      }
      this.panDownScreen = null;
      return;
    }
    if (e.button === 0 && this.dragStart) {
      this.hoverTile = this.pickTerrain(e.clientX, e.clientY) ?? this.hoverTile;
      this.commitTool();
      this.dragStart = null;
      this.updatePreview();
    }
  };

  private onPointerLeave = () => {
    this.hoverTile = null;
    this.cursorTag = null;
    this.buildOverlay.clear();
  };

  private onResize = () => {
    const w = this.host.clientWidth;
    const h = Math.max(1, this.host.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloom.setSize(w, h);
  };

  private onKeyDown = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    if (['w', 'a', 's', 'd', 'q', 'e', 'shift', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
      this.keys.add(k);
      return;
    }
    if (TOOL_KEYS[k]) {
      this.setTool(TOOL_KEYS[k]);
      return;
    }
    if (k === 'r') this.rotateStationAxis();
    else if (k === ' ') {
      e.preventDefault();
      this.setSpeed(this.speed === 0 ? 1 : 0);
    } else if (k === 'escape') {
      if (this.dragStart) {
        this.dragStart = null;
        this.updatePreview();
      } else if (this.tool !== 'pan') {
        this.setTool('pan');
      } else {
        this.closePanels();
      }
      this.showHelp = false;
      this.emitUI();
    } else if (k === '?' || k === 'f1') {
      e.preventDefault();
      this.toggleHelp();
    }
  };

  private onKeyUp = (e: KeyboardEvent) => this.keys.delete(e.key.toLowerCase());
  private onBlur = () => this.keys.clear();
  private onContextMenu = (e: Event) => e.preventDefault();

  // ------------------------------------------------------------ API para UI

  setTool(tool: Tool) {
    this.tool = tool;
    this.dragStart = null;
    this.controls.mouseButtons.LEFT = tool === 'pan' ? THREE.MOUSE.PAN : null as unknown as THREE.MOUSE;
    this.renderer.domElement.style.cursor = tool === 'pan' ? 'grab' : 'crosshair';
    this.updatePreview();
    this.emitUI();
  }

  setSignalType(t: number) {
    this.signalType = t;
    this.updatePreview();
    this.emitUI();
  }

  setBridgeKind(k: 'rail' | 'road') {
    this.bridgeKind = k;
    this.updatePreview();
    this.emitUI();
  }

  setStationMode(m: 'station' | 'waypoint') {
    this.stationMode = m;
    this.updatePreview();
    this.emitUI();
  }

  rotateStationAxis() {
    this.stationAxis = this.stationAxis === 0 ? 1 : 0;
    this.updatePreview();
    this.emitUI();
  }

  setRoadStopKind(k: 'bus' | 'truck') {
    this.roadStopKind = k;
    this.updatePreview();
    this.emitUI();
  }

  setTerraMode(m: 'raise' | 'lower' | 'level') {
    this.terraMode = m;
    this.updatePreview();
    this.emitUI();
  }

  private applyLightingToMaterials() {
    const p = PRESETS[this.light];
    const mid = this.world ? this.world.size / 2 : 64;
    this.skyMat.uniforms.uTop.value.setHex(p.skyTop);
    this.skyMat.uniforms.uBot.value.setHex(p.skyBot);
    this.fog.color.setHex(p.fog);
    this.fog.density = p.fogDensity;

    this.sun.color.setHex(p.sunColor);
    this.sun.intensity = p.sunInt;
    this.sunDisc.visible = p.sunVisible;
    this.sunDisc.position.set(mid + p.sunDir[0] * 6.5, p.sunDir[1] * 6.5, mid + p.sunDir[2] * 6.5);
    this.moonDisc.visible = this.light === 'night';
    this.moonDisc.position.set(mid + 340, 320, mid + 280);
    this.skyMesh.position.set(mid, 0, mid);

    this.hemi.color.setHex(p.hemiSky);
    this.hemi.groundColor.setHex(p.hemiGround);
    this.hemi.intensity = p.hemiInt;
    this.renderer.toneMappingExposure = p.exposure;
    this.scene.environmentIntensity = p.envInt;

    this.bloom.strength = p.bloomStrength;
    this.bloom.threshold = p.bloomThreshold;

    this.cloudMat.color.setHex(p.cloudColor);
    this.cloudMat.opacity = p.cloudOpacity;
    this.cloudsGroup.visible = p.cloudOpacity > 0.01;
    this.stars.visible = this.light === 'night';
    HEADLIGHT_BEAM_MAT.opacity = this.light === 'night' ? 0.34 : this.light === 'golden' ? 0.14 : 0.0;

    if (this.terrain) {
      const u = this.terrain.waterMaterial.uniforms;
      u.uSunColor.value.setHex(p.sunColor);
      u.uSunDir.value.set(p.sunDir[0], p.sunDir[1], p.sunDir[2]).normalize();
      u.uShallow.value.setHex(p.waterShallow);
      u.uDeep.value.setHex(p.waterDeep);
      u.uSky.value.setHex(p.skyBot);
      u.uFogColor.value.setHex(p.fog);
      u.uFogDensity.value = p.fogDensity;
      u.uNight.value = this.light === 'night' ? 1.0 : 0.0;
      this.terrain.outerWaterMaterial.color.setHex(p.waterDeep);
    }
    for (const sc of this.sceneryChunks.values()) {
      for (const m of sc.emissiveMaterials) m.emissiveIntensity = p.winEmissive;
    }
    for (const net of this.networkChunks.values()) {
      for (const m of net.emissiveMaterials) m.emissiveIntensity = p.lampEmissive;
      net.lampGlowMaterial.opacity = this.light === 'night' ? 0.58 : this.light === 'golden' ? 0.24 : 0.0;
    }
  }

  setLighting(mode: LightingMode) {
    this.light = mode;
    this.applyLightingToMaterials();
    this.emitUI();
  }

  setSpeed(v: number) {
    this.speed = v;
    this.emitUI();
  }

  toggleLabels() {
    this.showLabels = !this.showLabels;
    this.emitUI();
  }

  toggleAutoOrbit() {
    this.autoOrbit = !this.autoOrbit;
    this.controls.autoRotate = this.autoOrbit;
    if (this.autoOrbit) this.followKey = null;
    this.emitUI();
  }

  toggleVehicles() {
    this.vehiclesOpen = !this.vehiclesOpen;
    this.emitUI();
  }

  toggleHelp() {
    this.showHelp = !this.showHelp;
    this.emitUI();
  }

  openPanel(kind: 'station' | 'town' | 'railDepot' | 'depot', id: number) {
    this.openStationId = kind === 'station' ? id : null;
    this.openTownId = kind === 'town' ? id : null;
    this.openRailDepotId = kind === 'railDepot' ? id : null;
    this.openDepotId = kind === 'depot' ? id : null;
    this.emitUI();
  }

  closePanels() {
    this.openStationId = null;
    this.openTownId = null;
    this.openRailDepotId = null;
    this.openDepotId = null;
    this.emitUI();
  }

  follow(key: string | null) {
    this.followKey = key;
    if (key) {
      this.autoOrbit = false;
      this.controls.autoRotate = false;
    }
    this.emitUI();
  }

  focusNextTrain() {
    if (!this.trains.length) return;
    const cur = this.followKey?.startsWith('t') ? Number(this.followKey.slice(1)) : -1;
    const idx = (this.trains.findIndex((t) => t.id === cur) + 1) % this.trains.length;
    this.follow(`t${this.trains[idx].id}`);
  }

  focusOverview() {
    this.followKey = null;
    const N = this.world.size;
    const mid = N / 2;
    this.controls.target.set(mid, 0, mid);
    this.camera.position.set(mid + N * 0.34, N * 0.28, mid + N * 0.36);
    this.controls.update();
    this.emitUI();
  }

  buyTrainPreset(depotId: number, kind: TrainKind) {
    const w = this.world;
    const d = w.railDepots[depotId];
    if (!d || d.removed) return;
    const cost = presetCost(kind);
    if (w.money < cost) {
      this.toast('error', 'Dinheiro insuficiente');
      return;
    }
    const id = this.nextTrainId++;
    const cars = presetCars(kind, this.dayAcc);
    const t = trainInDepot(w, depotId, cars, id, 90, this.dayAcc);
    this.trains.push(t);
    w.money -= cost;
    this.popupMoney(d.x, d.y, `-${fmtMoney(cost)}`, '#ffd166');
    this.toast('success', `${t.name} pronto no depósito`, 'Dê ordens ou clique em Partir.');
    this.emitUI();
  }

  buyRoadVehicle(depotId: number, cargo: RoadCargo) {
    const w = this.world;
    const d = w.depots[depotId];
    if (!d || d.removed) return;
    const cost = cargo === 'bus' ? COST.bus : COST.truck;
    if (w.money < cost) {
      this.toast('error', 'Dinheiro insuficiente');
      return;
    }
    const id = this.nextRoadId++;
    const label = ROAD_VEHICLE_SPEC[cargo].label;
    const v = new CompanyVehicle(id, `${label} ${id}`, cargo, depotId, d.x, d.y, d.dir, ROAD_VEHICLE_SPEC[cargo].reliability, this.dayAcc);
    this.fleet.push(v);
    w.money -= cost;
    this.popupMoney(d.x, d.y, `-${fmtMoney(cost)}`, '#ffd166');
    this.toast('success', `${v.name} em serviço!`, 'Rota automática iniciada.');
    this.emitUI();
  }

  toggleStop(key: string) {
    const id = Number(key.slice(1));
    if (key[0] === 't') {
      const t = this.trains.find((x) => x.id === id);
      if (!t) return;
      t.stopped = !t.stopped;
      if (!t.stopped && t.inDepot) t.replan(this.world);
    } else {
      const v = this.fleet.find((x) => x.id === id);
      if (v) v.stopped = !v.stopped;
    }
    this.emitUI();
  }

  reverseTrain(key: string) {
    const t = this.trains.find((x) => x.id === Number(key.slice(1)));
    if (!t || t.inDepot || t.state === 'service') return;
    if (t.state === 'load') t.departed(this.dayAcc);
    t.speed = 0;
    t.state = 'turn';
    t.timer = 0.6;
    t.leftStation = true;
    this.emitUI();
  }

  sendToDepot(key: string) {
    const id = Number(key.slice(1));
    if (key[0] === 't') {
      const t = this.trains.find((x) => x.id === id);
      if (!t) return;
      t.lastService = -1e9;
      t.lastDay = -1;
      this.toast('info', `${t.name} vai para a manutenção`, 'Ele procura o depósito alcançável mais próximo.', 2500);
    } else {
      const v = this.fleet.find((x) => x.id === id);
      if (!v) return;
      if (v.sendToDepot(this.world)) this.toast('info', `${v.name} vai para a garagem`, 'Revisão na garagem alcançável mais próxima.', 2500);
      else this.toast('error', 'Sem garagem', 'Nenhuma garagem alcançável por estrada.', 2500);
    }
    this.emitUI();
  }

  sellVehicle(key: string) {
    const id = Number(key.slice(1));
    let refund = 0;
    let name = '';
    if (key[0] === 't') {
      const t = this.trains.find((x) => x.id === id);
      if (!t) return;
      releaseAll(this.world, t);
      refund = t.consist.reduce((s, c) => s + carValue(c, this.dayAcc), 0);
      name = t.name;
      this.trains = this.trains.filter((x) => x !== t);
    } else {
      const v = this.fleet.find((x) => x.id === id);
      if (!v) return;
      refund = Math.round((v.type === 'bus' ? COST.bus : COST.truck) * 0.5);
      name = v.name;
      this.fleet = this.fleet.filter((x) => x !== v);
    }
    this.world.money += refund;
    if (this.followKey === key) this.followKey = null;
    this.toast('info', `${name} vendido`, `Reembolso: ${fmtMoney(refund)}.`);
    this.emitUI();
  }

  townAdCampaign(id: number) {
    const t0 = this.world.towns[id];
    if (!t0 || this.world.money < AD_CAMPAIGN_COST) return;
    const t = initTown(t0);
    this.world.money -= AD_CAMPAIGN_COST;
    adjustRating(t, 120);
    this.popupMoney(t.x, t.y, `-${fmtMoney(AD_CAMPAIGN_COST)}`, '#ffd166');
    this.toast('news', `Campanha em ${t.name}`, 'A avaliação da prefeitura subiu.');
    this.emitUI();
  }

  townFundBuildings(id: number) {
    const t0 = this.world.towns[id];
    if (!t0 || this.world.money < FUND_BUILDINGS_COST) return;
    const t = initTown(t0);
    this.world.money -= FUND_BUILDINGS_COST;
    t.funded = 90;
    t.growIn = Math.min(t.growIn, 3);
    adjustRating(t, 40);
    this.popupMoney(t.x, t.y, `-${fmtMoney(FUND_BUILDINGS_COST)}`, '#ffd166');
    this.toast('news', `Obras financiadas em ${t.name}!`, 'A cidade cresce mais rápido por 3 meses.');
    this.emitUI();
  }

  // ------------------------------------------------------------ build UI snapshot

  private buildVehicles(): VehicleRowData[] {
    const out: VehicleRowData[] = this.trains.map((t) => {
      const spec = CARGO[t.mainCargo];
      const load = t.load;
      return {
        key: `t${t.id}`,
        id: t.id,
        type: 'train',
        name: t.name,
        subtitle: `${t.leadEngine?.name ?? 'Trem'} · ${t.consist.length} veíc.`,
        status: t.stopped
          ? t.inDepot
            ? 'Parado no depósito'
            : 'Parado'
          : t.state === 'load'
            ? 'Carregando'
            : t.state === 'broken'
              ? 'Quebrado'
              : t.state === 'service'
                ? 'Em revisão'
                : t.state === 'turn'
                  ? 'Invertendo'
                  : t.state === 'crashed'
                    ? 'Acidentado'
                    : t.waiting > 0.2 || t.pbsWait
                      ? 'Aguardando sinal'
                      : 'Em viagem',
        speedKmh: Math.round(t.speed * KMH_PER_TILE),
        cargoName: spec.name,
        cargoColor: spec.css,
        load: Math.round(load.amount),
        capacity: load.capacity,
        unit: spec.unit,
        profit: t.profit,
        stopped: t.stopped,
        inDepot: t.inDepot,
        reliability: Math.round(t.reliability),
      };
    });
    for (const v of this.fleet) {
      const spec = CARGO[v.hold.cargo];
      out.push({
        key: `r${v.id}`,
        id: v.id,
        type: v.type === 'bus' ? 'bus' : 'truck',
        name: v.name,
        subtitle: this.world.depots[v.depotId]?.name ?? '',
        status: v.stopped ? 'Parado' : v.state === 'load' ? 'Carregando' : 'Em rota',
        speedKmh: v.stopped || v.state === 'load' ? 0 : Math.round(v.speed * KMH_PER_TILE),
        cargoName: spec.name,
        cargoColor: spec.css,
        load: Math.round(v.hold.amount),
        capacity: v.hold.capacity,
        unit: spec.unit,
        profit: v.profit,
        stopped: v.stopped,
        reliability: Math.round(v.reliability),
      });
    }
    return out;
  }

  private buildStationData(): StationPanelData | null {
    if (this.openStationId === null) return null;
    const st = this.world.stations[this.openStationId];
    if (!st || st.removed) return null;
    const c = this.eco.catchment(st);
    const cargo = CARGO_IDS.filter((cid) => st.cargo?.[cid]?.enabled || c.supplies.includes(cid)).map((cid) => {
      const g = st.cargo?.[cid];
      const spec = CARGO[cid];
      return {
        id: cid,
        name: spec.name,
        color: spec.css,
        waiting: Math.floor(g?.waiting ?? 0),
        unit: spec.unit,
        rating: Math.round(((g?.rating ?? 175) / 255) * 100),
        enabled: !!g?.enabled,
      };
    });
    return {
      id: st.id,
      name: st.name,
      kind: st.kind,
      radius: c.radius,
      pop: c.pop,
      industries: c.industries.map((i) => this.world.industries[i].name),
      accepts: c.accepts.map((k) => CARGO[k as keyof typeof CARGO]?.name ?? k),
      cargo,
    };
  }

  private buildTownData(): TownPanelData | null {
    if (this.openTownId === null) return null;
    const t0 = this.world.towns[this.openTownId];
    if (!t0) return null;
    const t = initTown(t0);
    let houses = 0;
    const R = Math.ceil(t.radius + 6);
    for (let y = t.y - R; y <= t.y + R; y++)
      for (let x = t.x - R; x <= t.x + R; x++) if (this.world.inside(x, y) && this.world.obj[this.world.idx(x, y)] === Obj.House && this.world.townAt[this.world.idx(x, y)] === t.id) houses++;
    return {
      id: t.id,
      name: t.name,
      population: t.population,
      houses,
      rating: t.rating,
      ratingLabel: ratingLabel(t.rating),
      served: t.served,
      growEvery: Math.round(growthInterval(t)),
      funded: t.funded,
      built: t.built,
      stations: this.world.stations.filter((s) => !s.removed && s.tiles.length && s.townId === t.id).map((s) => s.name),
    };
  }

  private buildRailDepotData(): RailDepotPanelData | null {
    if (this.openRailDepotId === null) return null;
    const d = this.world.railDepots[this.openRailDepotId];
    if (!d || d.removed) return null;
    return {
      id: d.id,
      name: d.name,
      trains: this.trains
        .filter((t) => t.inDepot && t.inDepotId === d.id)
        .map((t) => ({
          key: `t${t.id}`,
          name: t.name,
          cars: t.consist.length,
          maxKmh: Math.round(t.maxSpeed * KMH_PER_TILE),
          stopped: t.stopped,
          inDepot: t.inDepot,
        })),
    };
  }

  private buildDepotData(): DepotPanelData | null {
    if (this.openDepotId === null) return null;
    const d = this.world.depots[this.openDepotId];
    if (!d || d.removed) return null;
    return {
      id: d.id,
      name: d.name,
      busStops: reachableStops(this.world, d.x, d.y, 'bus').map((id) => this.world.stations[id].name),
      truckStops: reachableStops(this.world, d.x, d.y, 'truck').map((id) => this.world.stations[id].name),
    };
  }

  private emitUI() {
    this.onUI({
      seed: this.seed,
      day: Math.floor(this.dayAcc),
      money: this.world?.money ?? 0,
      speed: this.speed,
      light: this.light,
      fps: this.currentFps,
      trainCount: this.trains.length,
      carCount: this.cars.length + this.fleet.length,
      tool: this.tool,
      signalType: this.signalType,
      bridgeKind: this.bridgeKind,
      stationMode: this.stationMode,
      stationAxis: this.stationAxis,
      roadStopKind: this.roadStopKind,
      terraMode: this.terraMode,
      labels: this.showLabels,
      orbit: this.autoOrbit,
      followKey: this.followKey,
      vehiclesOpen: this.vehiclesOpen,
      vehicles: this.world ? this.buildVehicles() : [],
      station: this.world ? this.buildStationData() : null,
      town: this.world ? this.buildTownData() : null,
      railDepot: this.world ? this.buildRailDepotData() : null,
      depot: this.world ? this.buildDepotData() : null,
      hover: this.hoverData,
      cursorTag: this.cursorTag,
      toasts: this.toasts,
      showHelp: this.showHelp,
    });
  }

  // ------------------------------------------------------------ loop

  private trafficIndex(): RoadTraffic {
    const w = this.world;
    const map = new Map<number, RoadVehicle[]>();
    for (const v of [...this.cars, ...this.fleet]) {
      if (v.hidden) continue;
      const k = trafficKey(w, v.x, v.y, v.onBridge >= 0);
      const list = map.get(k);
      if (list) list.push(v);
      else map.set(k, [v]);
    }
    return { at: (k) => map.get(k) };
  }

  private syncVehicle(id: string, kind: string, x: number, y: number, yWorld: number, dir: number, hidden?: boolean, dt = 0.016) {
    let entry = this.vehMeshes.get(id);
    if (!entry) {
      const group = buildVehicleMesh(kind);
      const yaw = (-dir * Math.PI) / 4;
      group.rotation.order = 'YXZ';
      group.rotation.y = yaw;
      this.scene.add(group);
      entry = { group, lastX: x, lastY: y, lastZ: yWorld, yaw, pitch: 0 };
      this.vehMeshes.set(id, entry);
    }
    entry.group.visible = !hidden;
    entry.group.position.set(x, yWorld, y);

    const dx = x - entry.lastX;
    const dz = y - entry.lastY;
    const dy = yWorld - entry.lastZ;
    const dist = Math.hypot(dx, dz);
    let targetYaw = (-dir * Math.PI) / 4;
    let targetPitch = 0;
    if (dist > 0.002 && dist < 0.8) {
      targetYaw = Math.atan2(-dz, dx);
      const dirYaw = (-dir * Math.PI) / 4;
      let diffDir = targetYaw - dirYaw;
      while (diffDir > Math.PI) diffDir -= Math.PI * 2;
      while (diffDir < -Math.PI) diffDir += Math.PI * 2;
      const reversing = Math.abs(diffDir) > Math.PI * 0.55;
      if (reversing) targetYaw += Math.PI;
      targetPitch = Math.max(-0.56, Math.min(0.56, Math.atan2(dy, dist))) * (reversing ? -1 : 1);
    }
    let dyaw = targetYaw - entry.yaw;
    while (dyaw > Math.PI) dyaw -= Math.PI * 2;
    while (dyaw < -Math.PI) dyaw += Math.PI * 2;
    const k = Math.min(1, dt * 10);
    entry.yaw += dyaw * k;
    entry.pitch += (targetPitch - entry.pitch) * k;
    entry.group.rotation.y = entry.yaw;
    entry.group.rotation.z = entry.pitch;
    entry.lastX = x;
    entry.lastY = y;
    entry.lastZ = yWorld;
  }

  private tickTowns() {
    const w = this.world;
    const day = Math.floor(this.dayAcc);
    if (day === this.townDay) return;
    this.townDay = day;
    const month = Math.floor(day / 30);
    const newMonth = month !== this.townMonth;
    this.townMonth = month;
    let grew = false;
    for (const t0 of w.towns) {
      const t = initTown(t0);
      if (newMonth) {
        let served = 0;
        let present = 0;
        for (const st of w.stations) {
          if (st.removed || !st.tiles.length || st.townId !== t.id) continue;
          present++;
          if (Object.values(st.cargo ?? {}).some((g) => g.enabled && this.eco.day - g.lastVisit < 20)) served++;
        }
        t.served = served;
        if (!present) adjustRating(t, Math.sign(500 - t.rating) * Math.min(8, Math.abs(500 - t.rating)));
        else adjustRating(t, served ? Math.min(40, 12 * served) : -15);
      }
      if (t.funded > 0) t.funded--;
      t.growIn--;
      if (t.growIn > 0) continue;
      t.growIn = growthInterval(t) * this.rng.float(0.7, 1.3);
      if (growTown(w, t, this.rng) > 0) {
        t.built++;
        recountPopulation(w, t);
        updateRadius(w, t);
        grew = true;
      }
    }
    if (grew) {
      if (this.dirtyBounds) this.flushDirtyChunks(true);
      else this.rebuildWorldVisuals();
      this.eco.invalidate();
    }
  }

  private loop = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);

    const dt = Math.min(0.05, (now - this.lastT) / 1000);
    this.lastT = now;
    const simDt = dt * this.speed;
    this.elapsed += dt;

    this.fpsAcc += dt;
    this.fpsFrames++;
    if (this.fpsAcc >= 0.5) {
      this.currentFps = Math.round(this.fpsFrames / this.fpsAcc);
      this.fpsAcc = 0;
      this.fpsFrames = 0;
    }

    const w = this.world;
    if (simDt > 0) {
      for (const t of this.trains) {
        const ev = updateTrain(w, t, simDt, this.rng, this.trains, this.eco);
        if (ev && ev.income > 0) {
          w.money += ev.income;
          const st = w.stations[ev.stationId];
          const mid = st?.tiles[Math.floor(st.tiles.length / 2)];
          if (mid) this.popupMoney(mid.x, mid.y, `+${fmtMoney(ev.income)}`, '#7ce897');
        }
      }
      w.closedCrossings = closedCrossings(w, this.trains);
      const traffic = this.trafficIndex();
      for (const c of this.cars) c.update(w, simDt, this.rng, traffic);
      for (const v of this.fleet) {
        const ev = v.update(w, simDt, this.rng, traffic, this.eco);
        if (ev && ev.income > 0) {
          w.money += ev.income;
          const st = w.stations[ev.stationId];
          const tile = st?.tiles[0];
          if (tile) this.popupMoney(tile.x, tile.y, `+${fmtMoney(ev.income)}`, '#7ce897');
        }
      }
      this.dayAcc += simDt * 0.5;
      this.eco.tick(this.dayAcc);
      this.tickTowns();
    }

    const seen = new Set<string>();
    for (const t of this.trains) {
      const poses = t.poses(w);
      for (let k = 0; k < poses.length; k++) {
        const p = poses[k];
        const id = `t${t.id}_${k}`;
        seen.add(id);
        this.syncVehicle(id, p.kind, p.x, p.y, bridgeVisualY(w, p.x, p.y, p.z, p.layer === LAYER_BRIDGE), p.dir, p.hidden, dt);
      }
    }
    for (const c of [...this.cars, ...this.fleet]) {
      const p = c.pose();
      const id = c instanceof CompanyVehicle ? `r${c.id}` : `c${c.id}`;
      seen.add(id);
      const z = c.zAt(w, p.x, p.y);
      this.syncVehicle(id, c.kind, p.x, p.y, bridgeVisualY(w, p.x, p.y, z, c.onBridge >= 0), p.dir, c.hidden, dt);
    }
    for (const [id, entry] of this.vehMeshes) {
      if (!seen.has(id)) {
        this.scene.remove(entry.group);
        this.vehMeshes.delete(id);
      }
    }

    this.signalTimer -= dt;
    if (this.signalTimer <= 0 && this.networkChunks.size) {
      this.signalTimer = 0.2;
      const busy = busyKeys(w, this.trains, null);
      const redFn = (s: { x: number; y: number; piece: number; from: number; to: number }) =>
        signalRed(w, this.trains, null, makeSeg(s.x, s.y, s.piece, s.from, s.to), busy);
      for (const net of this.networkChunks.values()) net.updateSignals(redFn);
    }
    for (const net of this.networkChunks.values()) net.updateCrossings(w.closedCrossings, this.elapsed);

    for (const cl of this.clouds) {
      cl.g.position.x += cl.speed * dt;
      if (cl.g.position.x > w.size + 32) cl.g.position.x = -32;
      cl.g.visible = this.camera.position.distanceTo(cl.g.position) > 22;
    }

    this.smokeTimer -= simDt;
    if (this.smokeTimer <= 0 && simDt > 0) {
      this.smokeTimer = 0.16;
      for (const t of this.trains) {
        if (t.state !== 'run' || t.speed < 0.05) continue;
        const spec = CAR_SPECS[t.consist[0]?.spec];
        if (!spec?.smoke) continue;
        const p = t.sampleAt(w, t.head - 0.12);
        if (p.layer === LAYER_TUNNEL || p.layer === LAYER_DEPOT) continue;
        this.smoke.emit(
          p.x,
          bridgeVisualY(w, p.x, p.y, p.z, p.layer === LAYER_BRIDGE) + 0.45,
          p.y,
          spec.smoke === 'steam' ? 0.44 : 0.24,
          spec.smoke === 'steam' ? 0xf8f8f4 : 0x7c828c,
          2.3,
          0.72,
        );
      }
      for (const sc of this.sceneryChunks.values()) {
        for (const ch of sc.chimneys) {
          if (Math.random() < 0.65) this.smoke.emit(ch.x, ch.y, ch.z, ch.size, ch.color, 3.8, 0.62);
        }
      }
    }
    this.smoke.update(dt);

    if (this.terrain) this.terrain.waterMaterial.uniforms.uTime.value = this.elapsed;

    // seguir veículo selecionado
    if (this.followKey) {
      const id = Number(this.followKey.slice(1));
      let pos: { x: number; y: number; yWorld: number } | null = null;
      if (this.followKey[0] === 't') {
        const t = this.trains.find((x) => x.id === id);
        if (t) {
          const sp = t.sampleAt(w, t.head - 0.5);
          pos = { x: sp.x, y: sp.y, yWorld: bridgeVisualY(w, sp.x, sp.y, sp.z, sp.layer === LAYER_BRIDGE) };
        }
      } else {
        const v = this.fleet.find((x) => x.id === id);
        if (v) {
          const vp = v.pose();
          const vz = v.zAt(w, vp.x, vp.y);
          pos = { x: vp.x, y: vp.y, yWorld: bridgeVisualY(w, vp.x, vp.y, vz, v.onBridge >= 0) };
        }
      }
      if (pos) {
        const target = new THREE.Vector3(pos.x, pos.yWorld + 0.25, pos.y);
        const delta = target.clone().sub(this.controls.target).multiplyScalar(Math.min(1, dt * 4));
        this.controls.target.add(delta);
        this.camera.position.add(delta);
        const offset = this.camera.position.clone().sub(this.controls.target);
        const d = offset.length();
        if (d > 19) {
          offset.setLength(d + (16 - d) * Math.min(1, dt * 3));
          this.camera.position.copy(this.controls.target).add(offset);
        }
      } else this.followKey = null;
    }

    // teclado
    let fwd = 0;
    let right = 0;
    let turn = 0;
    if (this.keys.has('w') || this.keys.has('arrowup')) fwd += 1;
    if (this.keys.has('s') || this.keys.has('arrowdown')) fwd -= 1;
    if (this.keys.has('d') || this.keys.has('arrowright')) right += 1;
    if (this.keys.has('a') || this.keys.has('arrowleft')) right -= 1;
    if (this.keys.has('q')) turn += 1;
    if (this.keys.has('e')) turn -= 1;
    if (fwd || right || turn) {
      this.followKey = null;
      const distNow = this.camera.position.distanceTo(this.controls.target);
      const boost = this.keys.has('shift') ? 2.1 : 1;
      const moveSpeed = Math.max(10, distNow * 0.85) * boost * dt;
      if (fwd || right) {
        const dir = new THREE.Vector3();
        this.camera.getWorldDirection(dir);
        dir.y = 0;
        if (dir.lengthSq() > 1e-6) dir.normalize();
        const side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
        const move = dir.multiplyScalar(fwd).addScaledVector(side, right);
        if (move.lengthSq() > 1e-6) {
          move.normalize().multiplyScalar(moveSpeed);
          this.controls.target.add(move);
          this.camera.position.add(move);
        }
      }
      if (turn) {
        const off = this.camera.position.clone().sub(this.controls.target);
        off.applyAxisAngle(new THREE.Vector3(0, 1, 0), turn * 1.45 * dt);
        this.camera.position.copy(this.controls.target).add(off);
      }
    }

    this.controls.update();

    const pad = 4;
    const cx = Math.max(-pad, Math.min(w.size + pad, this.controls.target.x));
    const cz = Math.max(-pad, Math.min(w.size + pad, this.controls.target.z));
    const cy = Math.max(-0.2, Math.min(8, this.controls.target.y));
    if (cx !== this.controls.target.x || cz !== this.controls.target.z || cy !== this.controls.target.y) {
      this.camera.position.x += cx - this.controls.target.x;
      this.camera.position.z += cz - this.controls.target.z;
      this.camera.position.y += cy - this.controls.target.y;
      this.controls.target.set(cx, cy, cz);
    }

    const p = PRESETS[this.light];
    const dist = this.camera.position.distanceTo(this.controls.target);
    const half = Math.max(18, Math.min(82, dist * 1.15));
    const sc = this.sun.shadow.camera;
    if (Math.abs(sc.right - half) > 2) {
      sc.left = -half;
      sc.right = half;
      sc.top = half;
      sc.bottom = -half;
      sc.updateProjectionMatrix();
    }
    this.sun.target.position.copy(this.controls.target);
    this.sun.position.set(
      this.controls.target.x + p.sunDir[0],
      this.controls.target.y + p.sunDir[1],
      this.controls.target.z + p.sunDir[2],
    );

    this.composer.render();
    this.updateLabelsDOM(dt);

    this.uiTimer -= dt;
    if (this.uiTimer <= 0) {
      this.uiTimer = 0.2;
      this.emitUI();
    }
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    const dom = this.renderer.domElement;
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    dom.removeEventListener('contextmenu', this.onContextMenu);
    dom.removeEventListener('pointermove', this.onPointerMove);
    dom.removeEventListener('pointerdown', this.onPointerDown);
    dom.removeEventListener('pointerup', this.onPointerUp);
    dom.removeEventListener('pointerleave', this.onPointerLeave);
    this.controls.dispose();
    this.unsubWorld?.();
    this.clearChunks();
    this.terrain?.dispose();
    this.buildOverlay.dispose();
    this.tex.dispose();
    this.pmrem.dispose();
    this.composer.dispose();
    this.clearLabelNodes();
    this.labelsLayer.remove();
    this.popupsLayer.remove();
    this.renderer.dispose();
    dom.remove();
  }
}
