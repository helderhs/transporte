import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CARGO, type CargoId } from '@engine/economy/cargo';
import { cargoRoute } from '@engine/economy/Economy';
import { drawMap, hitAt, MapGround, sameSpot, toTile, type MapCamera, type MapHit, type MapLayer, type MapSpot } from '../scene/minimap';
import type { Scene3D } from '../scene/Scene3D';
import type { CursorTagData } from '../types';
import { TagCard } from './TagCard';

export interface MapFilter {
  layers: Record<MapLayer, boolean>;
  cargo: CargoId | null;
}

export const ALL_LAYERS: MapFilter = { layers: { towns: true, stations: true, industries: true, vehicles: true }, cargo: null };

export interface MapViewProps {
  getScene: () => Scene3D | null;
  /** tamanho da interface: o desenho e os textos acompanham */
  uiScale: number;
  /**
   * `follow` (minimapa): afastado mostra o mapa inteiro, perto acompanha a câmera; arrastar leva a câmera.
   * `free` (mapa grande): arrastar move o próprio mapa.
   */
  mode: 'follow' | 'free';
  filter?: MapFilter;
  maxZoom: number;
  zoom?: number;
  onZoom?: (zoom: number) => void;
  /** botões, que recebem o comando de aproximar */
  children: (zoomBy: (k: number) => void, zoom: number) => ReactNode;
  /** canto de baixo coberto pelos botões, em unidades de 1/16 rem: nenhum nome fica embaixo deles */
  corner: [w: number, h: number];
  paused?: boolean;
}

/** intervalo entre quadros quando ninguém está mexendo no mapa */
const IDLE_MS = 50;
const CLICK_SLOP = 4;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** O mapa visto de cima, com zoom na roda ou na pinça, arrasto e a etiqueta do que está sob o mouse. */
export function MapView(p: MapViewProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const props = useRef(p);
  props.current = p;
  const [zoom, setZoom] = useState(p.zoom ?? 1);
  const [tip, setTip] = useState<{ spot: MapSpot; tag: CursorTagData } | null>(null);
  const shownTip = useRef(tip);
  shownTip.current = tip;

  const st = useRef({
    zoom: p.zoom ?? 1,
    want: p.zoom ?? 1,
    cx: NaN,
    cy: NaN,
    /** o tile que tem de continuar sob o cursor durante o zoom */
    pin: null as { px: number; py: number; x: number; y: number } | null,
    mouse: null as { x: number; y: number } | null,
    drag: null as { x: number; y: number; moved: boolean } | null,
    /** os dedos no mapa; com dois, a pinça: o tile entre eles e o zoom de quando ela começou */
    fingers: new Map<number, { x: number; y: number }>(),
    pinch: null as { x: number; y: number; far: number; zoom: number } | null,
    cam: null as MapCamera | null,
    hits: [] as MapHit[],
    tipAt: 0,
    /** já desenhou o quadro em que ficou parado */
    still: false,
  }).current;

  const zoomBy = (k: number, at?: { x: number; y: number }) => {
    const { maxZoom, mode, onZoom } = props.current;
    st.want = clamp(st.want * k, 1, maxZoom);
    // o último pedacinho até o mapa inteiro não vale um giro a mais na roda
    if (st.want < 1.06) st.want = 1;
    if (mode === 'free' && st.cam) {
      const q = at ?? { x: st.cam.w / 2, y: st.cam.h / 2 };
      const [x, y] = toTile(st.cam, q.x, q.y);
      st.pin = { px: q.x, py: q.y, x, y };
    }
    setZoom(st.want);
    onZoom?.(st.want);
  };
  const zoomRef = useRef(zoomBy);
  zoomRef.current = zoomBy;

  useEffect(() => {
    const cv = canvas.current!;
    const ctx = cv.getContext('2d')!;
    const ground = new MapGround();
    let raf = 0;
    let last = 0;

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const { getScene, uiScale, mode, filter = ALL_LAYERS, corner, paused } = props.current;
      const busy = st.drag || st.mouse || Math.abs(st.zoom - st.want) > 1e-3;
      if (paused) st.mouse = st.drag = null;
      if ((paused && st.still) || now - last < (busy ? 0 : IDLE_MS)) return;
      st.still = !!paused;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const scene = getScene();
      const w = cv.clientWidth / uiScale;
      const h = cv.clientHeight / uiScale;
      if (!scene || w < 8 || h < 8) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2) * uiScale;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(h * dpr);
      }

      const v = scene.mapData();
      const N = v.size;
      const ease = 1 - Math.exp(-dt * 14);
      st.zoom = Math.abs(st.zoom - st.want) < 1e-3 ? st.want : Math.exp(Math.log(st.zoom) + (Math.log(st.want) - Math.log(st.zoom)) * ease);
      // no zoom 1 o mapa girado inteiro cabe no quadro
      const fit = Math.min(w, h) / (N * (Math.abs(Math.cos(v.yaw)) + Math.abs(Math.sin(v.yaw))));
      const cam: MapCamera = { cx: st.cx, cy: st.cy, yaw: v.yaw, scale: fit * st.zoom, w, h };
      if (mode === 'follow') {
        // enquanto se arrasta o mapa fica parado: se acompanhasse a câmera, fugiria do cursor
        if (!st.drag?.moved) {
          const t = clamp((st.zoom - 1) / 0.8, 0, 1);
          const x = N / 2 + (v.x - N / 2) * t;
          const y = N / 2 + (v.y - N / 2) * t;
          // perto o bastante, chega de vez: com a vista parada o chão do mapa não é refeito
          const near = Math.abs(x - st.cx) + Math.abs(y - st.cy) < 0.01;
          const k = Number.isNaN(st.cx) || near ? 1 : ease;
          st.cx = k === 1 ? x : st.cx + (x - st.cx) * k;
          st.cy = k === 1 ? y : st.cy + (y - st.cy) * k;
        }
      } else {
        if (Number.isNaN(st.cx)) st.cx = st.cy = N / 2;
        if (st.pin) {
          const [x, y] = toTile({ ...cam, cx: 0, cy: 0 }, st.pin.px, st.pin.py);
          st.cx = st.pin.x - x;
          st.cy = st.pin.y - y;
          if (st.zoom === st.want) st.pin = null;
        }
        // inteiro no quadro, fica no meio; perto, o meio da vista não sai do mapa
        const t = clamp((st.zoom - 1) / 0.5, 0, 1);
        st.cx = clamp(st.cx, (N / 2) * (1 - t), N - (N / 2) * (1 - t));
        st.cy = clamp(st.cy, (N / 2) * (1 - t), N - (N / 2) * (1 - t));
      }
      cam.cx = st.cx;
      cam.cy = st.cy;
      st.cam = cam;

      const over = st.mouse && !st.drag?.moved ? hitAt(st.hits, st.mouse.x, st.mouse.y) : null;
      const route = filter.cargo ? cargoRoute(filter.cargo) : null;
      st.hits = drawMap(ctx, dpr, v, cam, {
        layers: filter.layers,
        cargo: filter.cargo,
        cargoColor: filter.cargo ? CARGO[filter.cargo].css : '#fff',
        townMakes: !!route?.from.includes('Cidade'),
        townTakes: !!route?.to.includes('Cidade'),
        hover: over?.spot ?? null,
        corner,
        now,
      }, ground);

      cv.style.cursor = st.drag?.moved ? (mode === 'free' ? 'grabbing' : 'crosshair') : over ? 'pointer' : mode === 'free' ? 'grab' : 'crosshair';
      // o texto só muda com o lugar ou de vez em quando (a carga esperando, o trem andando)
      if (!over) {
        if (shownTip.current) setTip(null);
      } else if (!sameSpot(over.spot, shownTip.current?.spot ?? null) || now - st.tipAt > 500) {
        st.tipAt = now;
        const tag = scene.mapTag(over.spot);
        if (JSON.stringify(tag) !== JSON.stringify(shownTip.current?.tag) || !sameSpot(over.spot, shownTip.current?.spot ?? null)) setTip(tag && { spot: over.spot, tag });
      }
      if (over && card.current) {
        const left = over.x > w / 2;
        const up = over.y > h / 2;
        const t = card.current.style;
        // no minimapa cobriria metade dele: fica ao lado, na altura do ponto. No mapa grande, para o lado de dentro
        if (mode === 'follow') t.transform = `translate(-0.75rem, ${over.y * uiScale}px) translate(-100%, -50%)`;
        else t.transform = `translate(${(over.x + (left ? -14 : 14)) * uiScale}px, ${(over.y + (up ? -12 : 12)) * uiScale}px) translate(${left ? -100 : 0}%, ${up ? -100 : 0}%)`;
      }
    };
    raf = requestAnimationFrame(frame);

    // com `passive: false` para a página não rolar nem dar zoom junto
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = cv.getBoundingClientRect();
      const s = props.current.uiScale;
      zoomRef.current(Math.exp(-e.deltaY * (e.deltaMode ? 30 : 1) * 0.0022), { x: (e.clientX - r.left) / s, y: (e.clientY - r.top) / s });
    };
    cv.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      cancelAnimationFrame(raf);
      cv.removeEventListener('wheel', onWheel);
    };
  }, [st]);

  const at = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / p.uiScale, y: (e.clientY - r.top) / p.uiScale };
  };

  /** O meio e a distância entre os dois dedos. */
  const span = () => {
    const [a, b] = [...st.fingers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, far: Math.max(8, Math.hypot(a.x - b.x, a.y - b.y)) };
  };
  const lift = (e: React.PointerEvent) => {
    st.fingers.delete(e.pointerId);
    if (e.pointerType === 'touch' && !st.fingers.size) st.mouse = null;
    if (!st.pinch) return false;
    st.pinch = null;
    p.onZoom?.(st.want);
    // o dedo que ficou continua movendo o mapa, e soltá-lo não é um clique
    const [left] = st.fingers.values();
    st.mouse = left ?? null;
    st.drag = left ? { ...left, moved: true } : null;
    return true;
  };

  return (
    <div ref={box} className="map-view">
      <canvas
        ref={canvas}
        aria-label="Mapa"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          st.mouse = at(e);
          st.drag = { ...st.mouse, moved: false };
          st.fingers.set(e.pointerId, st.mouse);
          if (st.fingers.size !== 2 || !st.cam) return;
          const s = span();
          const [x, y] = toTile(st.cam, s.x, s.y);
          st.pinch = { x, y, far: s.far, zoom: st.zoom };
          st.drag = null;
        }}
        onPointerMove={(e) => {
          const q = at(e);
          if (st.fingers.has(e.pointerId)) st.fingers.set(e.pointerId, q);
          if (st.pinch) {
            const s = span();
            st.zoom = st.want = clamp((st.pinch.zoom * s.far) / st.pinch.far, 1, p.maxZoom);
            st.pin = { px: s.x, py: s.y, x: st.pinch.x, y: st.pinch.y };
            setZoom(st.want);
            return;
          }
          const d = st.drag;
          const c = st.cam;
          if (d && c) {
            d.moved ||= Math.hypot(q.x - d.x, q.y - d.y) > CLICK_SLOP;
            if (d.moved) {
              if (p.mode === 'free') {
                const [ax, ay] = toTile(c, st.mouse!.x, st.mouse!.y);
                const [bx, by] = toTile(c, q.x, q.y);
                st.pin = null;
                st.cx += ax - bx;
                st.cy += ay - by;
              } else {
                const [x, y] = toTile(c, q.x, q.y);
                const N = p.getScene()?.mapSize ?? 0;
                p.getScene()?.flyTo(clamp(x, 0, N - 0.01), clamp(y, 0, N - 0.01), true);
              }
            }
          }
          st.mouse = q;
        }}
        onPointerUp={(e) => {
          if (lift(e)) return;
          const d = st.drag;
          st.drag = null;
          if (!d || d.moved || !st.cam) return;
          const q = at(e);
          const h = hitAt(st.hits, q.x, q.y);
          const [x, y] = toTile(st.cam, q.x, q.y);
          p.getScene()?.mapGo(h?.spot ?? null, x, y);
        }}
        onPointerCancel={(e) => {
          if (!lift(e)) st.drag = null;
        }}
        onPointerLeave={() => {
          if (!st.drag) st.mouse = null;
        }}
      />
      {p.children((k) => zoomBy(k), zoom)}
      {tip && (
        <div ref={card} className={`cursor-tag map-tip tag-${tip.tag.kind}`}>
          <TagCard tag={tip.tag} />
        </div>
      )}
    </div>
  );
}
