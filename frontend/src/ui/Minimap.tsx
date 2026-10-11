import { Minus, Plus } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { game } from '../engine/Game';
import { useGame } from '../store';

const W = 256;
const H = 128;

/** Minimapa em losango (como no OpenTTD), com retângulo da câmera e posição dos trens. */
export function Minimap() {
  const base = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const rev = useGame((s) => s.minimapRev);
  const zoom = useGame((s) => s.zoom);
  const dragging = useRef(false);

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const N = game.world?.size ?? 128;
  const s = W / (2 * N);

  useEffect(() => {
    const cv = base.current;
    if (!cv) return;
    cv.width = W * dpr;
    cv.height = H * dpr;
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.setTransform(s * dpr, (s / 2) * dpr, -s * dpr, (s / 2) * dpr, (W / 2) * dpr, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(game.minimapCanvas, 0, 0);
  }, [rev, dpr, s]);

  useEffect(() => {
    let raf = 0;
    let last = 0;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (t - last < 90) return;
      last = t;
      const cv = over.current;
      if (!cv || !game.renderer) return;
      if (cv.width !== W * dpr) {
        cv.width = W * dpr;
        cv.height = H * dpr;
      }
      const ctx = cv.getContext('2d')!;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      const map = (x: number, y: number): [number, number] => [((x - y) * s + W / 2) * dpr, (((x + y) * s) / 2) * dpr];
      const { corners, trains } = game.minimapOverlay();
      ctx.beginPath();
      corners.forEach(([x, y], i) => {
        const [px, py] = map(x, y);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.lineWidth = 1.5 * dpr;
      ctx.stroke();
      for (const [x, y] of trains) {
        const [px, py] = map(x, y);
        ctx.fillStyle = '#ffd166';
        ctx.beginPath();
        ctx.arc(px, py, 2.6 * dpr, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        ctx.lineWidth = 1 * dpr;
        ctx.stroke();
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [dpr, s]);

  const goto = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const mx = ((e.clientX - r.left) / r.width) * W;
    const my = ((e.clientY - r.top) / r.height) * H;
    const a = (mx - W / 2) / s;
    const b = (2 * my) / s;
    game.centerOnTile((a + b) / 2, (b - a) / 2);
  };

  return (
    <div className="minimap panel">
      <div
        className="minimap-canvas"
        onPointerDown={(e) => {
          dragging.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          goto(e);
        }}
        onPointerMove={(e) => dragging.current && goto(e)}
        onPointerUp={() => (dragging.current = false)}
      >
        <canvas ref={base} style={{ width: W, height: H }} />
        <canvas ref={over} style={{ width: W, height: H }} />
      </div>
      <div className="minimap-bar">
        <span className="muted">Mapa {N}×{N}</span>
        <div className="zoom">
          <button className="icon-btn sm" onClick={() => game.zoomBy(1 / 1.3)} title="Afastar (-)">
            <Minus size={14} />
          </button>
          <span className="zoom-val">{Math.round(zoom * 100)}%</span>
          <button className="icon-btn sm" onClick={() => game.zoomBy(1.3)} title="Aproximar (+)">
            <Plus size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
