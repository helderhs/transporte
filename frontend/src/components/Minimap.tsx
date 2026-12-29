import { Camera, Compass, Globe, Minus, Moon, Orbit, Plus, Sun, SunMoon, Sunset, Tag, Video } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { MINIMAP_PX } from '../scene/minimap';
import type { Scene3D } from '../scene/Scene3D';
import type { GameUIState, LightingMode } from '../types';

const SIZE = 216;
/** ampliação em relação ao mapa inteiro; a partir da segunda o minimapa acompanha a câmera */
const ZOOMS = [1, 2.4, 5];
const FRAME_MS = 50;

export const LIGHTS: Record<LightingMode, { label: string; next: LightingMode; icon: JSX.Element }> = {
  auto: { label: 'automática', next: 'day', icon: <SunMoon size={17} /> },
  day: { label: 'dia', next: 'golden', icon: <Sun size={17} /> },
  golden: { label: 'entardecer', next: 'night', icon: <Sunset size={17} /> },
  night: { label: 'noite', next: 'auto', icon: <Moon size={17} /> },
};

interface Projection {
  cx: number;
  cy: number;
  yaw: number;
  scale: number;
}

/** Minimapa que gira com a câmera (o "para cima" daqui é o "para a frente" da tela). Clicar ou arrastar leva a câmera. */
export function Minimap({ getScene, ui, scale: uiScale, onLight }: { getScene: () => Scene3D | null; ui: GameUIState; scale: number; onLight: (mode: LightingMode) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const proj = useRef<Projection | null>(null);
  const [zoom, setZoom] = useState(0);
  const dpr = Math.min(window.devicePixelRatio || 1, 2) * uiScale;
  const light = LIGHTS[ui.light];
  const following = !!ui.followKey;

  useEffect(() => {
    let raf = 0;
    let last = 0;
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (now - last < FRAME_MS) return;
      last = now;
      const cv = ref.current;
      const scene = getScene();
      if (!cv || !scene) return;
      const v = scene.minimapView();
      const ctx = cv.getContext('2d')!;
      const N = v.size;
      const cos = Math.cos(v.yaw);
      const sin = Math.sin(v.yaw);
      // no zoom 1 o mapa girado inteiro cabe no quadro
      const scale = (SIZE / (N * (Math.abs(cos) + Math.abs(sin)))) * ZOOMS[zoom];
      const cx = zoom ? v.x : N / 2;
      const cy = zoom ? v.y : N / 2;
      proj.current = { cx, cy, yaw: v.yaw, scale };
      const at = (x: number, y: number): [number, number] => {
        const dx = (x - cx) * scale;
        const dy = (y - cy) * scale;
        return [SIZE / 2 + dx * cos - dy * sin, SIZE / 2 + dx * sin + dy * cos];
      };

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#1b4c6d';
      ctx.fillRect(0, 0, SIZE, SIZE);
      ctx.save();
      ctx.translate(SIZE / 2, SIZE / 2);
      ctx.rotate(v.yaw);
      ctx.scale(scale / MINIMAP_PX, scale / MINIMAP_PX);
      ctx.imageSmoothingEnabled = scale * dpr < MINIMAP_PX * 1.5;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(v.base, -cx * MINIMAP_PX, -cy * MINIMAP_PX);
      ctx.restore();

      ctx.beginPath();
      v.frustum.forEach(([x, y], k) => {
        const [px, py] = at(x, y);
        if (k) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1.25;
      ctx.stroke();

      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(10,16,26,0.85)';
      for (const i of v.industries) {
        const [px, py] = at(i.x, i.y);
        ctx.fillStyle = i.color;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(Math.PI / 4);
        ctx.fillRect(-2.6, -2.6, 5.2, 5.2);
        ctx.strokeRect(-2.6, -2.6, 5.2, 5.2);
        ctx.restore();
      }
      if (zoom) {
        for (const s of v.stations) {
          const [px, py] = at(s.x, s.y);
          ctx.fillStyle = s.rail ? '#6cb2ff' : '#f0a43a';
          ctx.fillRect(px - 2.5, py - 2.5, 5, 5);
          ctx.strokeRect(px - 2.5, py - 2.5, 5, 5);
        }
      }
      ctx.textAlign = 'center';
      ctx.font = '600 11.5px Barlow, "Segoe UI", system-ui, sans-serif';
      ctx.lineJoin = 'round';
      // cidades maiores primeiro; nome que encostaria em outro (ou nos botões) fica de fora
      const taken: [number, number, number][] = [];
      for (const t of [...v.towns].sort((a, b) => b.population - a.population)) {
        const [px, py] = at(t.x + 0.5, t.y + 0.5);
        if (px < 0 || py < 14 || px > SIZE || py > SIZE - 30) continue;
        if (!zoom && taken.length >= 5) break;
        const half = ctx.measureText(t.name).width / 2 + 3;
        const tx = Math.max(half, Math.min(SIZE - half, px));
        if (taken.some(([x, y, h]) => Math.abs(x - tx) < h + half + 4 && Math.abs(y - py) < (zoom ? 14 : 20))) continue;
        taken.push([tx, py, half]);
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(8,14,24,0.85)';
        ctx.strokeText(t.name, tx, py - 6);
        ctx.fillStyle = '#fff';
        ctx.fillText(t.name, tx, py - 6);
      }
      for (const m of v.vehicles) {
        const [px, py] = at(m.x, m.y);
        ctx.beginPath();
        ctx.arc(px, py, m.train ? 3.4 : 2.4, 0, Math.PI * 2);
        ctx.fillStyle = m.alert ? '#ff5d52' : m.train ? '#ffd257' : '#fff2c4';
        ctx.fill();
        ctx.lineWidth = m.selected ? 2 : 1.2;
        ctx.strokeStyle = m.selected ? '#fff' : 'rgba(10,16,26,0.9)';
        ctx.stroke();
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [zoom, dpr, getScene]);

  const go = (e: React.PointerEvent<HTMLCanvasElement>, instant: boolean) => {
    const p = proj.current;
    const scene = getScene();
    if (!p || !scene) return;
    const r = e.currentTarget.getBoundingClientRect();
    const mx = ((e.clientX - r.left) / r.width) * SIZE - SIZE / 2;
    const my = ((e.clientY - r.top) / r.height) * SIZE - SIZE / 2;
    const cos = Math.cos(p.yaw);
    const sin = Math.sin(p.yaw);
    scene.flyTo(p.cx + (mx * cos + my * sin) / p.scale, p.cy + (my * cos - mx * sin) / p.scale, instant);
  };

  return (
    <div className="minimap panel">
      <div className="map-tools">
        <button onClick={() => getScene()?.faceNorth()} data-tip="Vista padrão" aria-label="Voltar à vista padrão"><Compass size={17} /></button>
        <button onClick={() => getScene()?.focusOverview()} data-tip="Ver o mapa todo" aria-label="Ver o mapa todo"><Globe size={17} /></button>
        <button
          className={following ? 'active' : ''}
          onClick={() => (following ? getScene()?.follow(null) : getScene()?.focusNextTrain())}
          data-tip={following ? 'Parar de seguir' : 'Seguir um trem'}
          aria-label={following ? 'Parar de seguir' : 'Seguir um trem'}
        >
          <Video size={17} />
        </button>
        <button className={ui.orbit ? 'active' : ''} onClick={() => getScene()?.toggleAutoOrbit()} data-tip="Girar devagar" aria-label="Girar a câmera devagar"><Orbit size={17} /></button>
        <button className={ui.labels ? 'active' : ''} onClick={() => getScene()?.toggleLabels()} data-tip="Nomes no mapa" aria-label="Nomes no mapa"><Tag size={17} /></button>
        <button onClick={() => onLight(light.next)} data-tip={`Luz: ${light.label}`} aria-label={`Luz: ${light.label}. Trocar`}>{light.icon}</button>
        <button onClick={() => getScene()?.setPhoto(true)} data-tip="Modo foto (P)" aria-label="Modo foto"><Camera size={17} /></button>
      </div>
      <canvas
        ref={ref}
        width={Math.round(SIZE * dpr)}
        height={Math.round(SIZE * dpr)}
        style={{ width: `${SIZE / 16}rem`, height: `${SIZE / 16}rem` }}
        title="Clique para ir até o ponto"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          go(e, false);
        }}
        onPointerMove={(e) => {
          // acompanhando a câmera, arrastar faria o mapa fugir do cursor
          if (e.buttons & 1 && zoom === 0) go(e, true);
        }}
      />
      <div className="minimap-btns">
        <button onClick={() => setZoom((z) => Math.min(ZOOMS.length - 1, z + 1))} disabled={zoom === ZOOMS.length - 1} title="Aproximar o minimapa">
          <Plus size={15} />
        </button>
        <button onClick={() => setZoom((z) => Math.max(0, z - 1))} disabled={zoom === 0} title="Afastar o minimapa">
          <Minus size={15} />
        </button>
      </div>
    </div>
  );
}
