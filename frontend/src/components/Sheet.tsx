import { X } from 'lucide-react';
import { createContext, useContext, useEffect, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from 'react';
import type { PhoneForm } from '../device';
import type { Scene3D } from '../scene/Scene3D';

/** Em que forma de celular a interface está (`null` = computador). */
export const PhoneContext = createContext<PhoneForm>(null);
export const useForm = () => useContext(PhoneContext);

/** quanto o dedo anda até virar arrasto (px) */
const SLOP = 6;
/** um gesto rápido vale mesmo curto (px por ms) */
const FLICK = 0.5;

/**
 * No celular em pé, janelas e listas são folhas que sobem de baixo: puxando pelo alto elas crescem, encolhem e fecham. Deitado, são
 * uma coluna à esquerda. No computador não muda nada. `grip` vai no cabeçalho da folha; `sheet`, na classe dela.
 */
export function useSheet<T extends HTMLElement = HTMLElement>(onClose: () => void) {
  const form = useForm();
  const ref = useRef<T>(null);
  const [full, setFull] = useState(false);
  const drag = useRef<{ y: number; h: number; moved: boolean; last: number; at: number; v: number } | null>(null);
  if (form !== 'tall') return { ref, sheet: form ? 'sheet' : '', cover: form ? 'left' : undefined, grip: {} };

  const drop = (keep: boolean) => {
    const d = drag.current;
    const el = ref.current;
    drag.current = null;
    if (!d?.moved || !el) return;
    el.classList.remove('dragging');
    el.style.transform = el.style.maxHeight = '';
    if (keep) return;
    const dy = d.last - d.y;
    if (d.v > FLICK || dy > Math.min(130, d.h * 0.35)) {
      // da tela cheia ela volta ao meio; daí, ou puxada até embaixo, fecha
      if (full && dy < d.h * 0.55) setFull(false);
      else onClose();
    } else if (d.v < -FLICK || dy < -40) setFull(true);
  };

  const grip = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button || (e.target as HTMLElement).matches('input')) return;
      drag.current = { y: e.clientY, h: ref.current!.offsetHeight, moved: false, last: e.clientY, at: e.timeStamp, v: 0 };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const d = drag.current;
      const el = ref.current;
      if (!d || !el) return;
      const dy = e.clientY - d.y;
      if (!d.moved) {
        if (Math.abs(dy) < SLOP) return;
        d.moved = true;
        el.classList.add('dragging');
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      d.v = d.v * 0.6 + ((e.clientY - d.last) / Math.max(1, e.timeStamp - d.at)) * 0.4;
      d.last = e.clientY;
      d.at = e.timeStamp;
      el.style.transform = dy > 0 ? `translateY(${dy}px)` : '';
      el.style.maxHeight = dy < 0 && !full ? `${d.h - dy}px` : '';
    },
    // parou com o dedo na tela: já não é um gesto rápido
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      if (drag.current && e.timeStamp - drag.current.at > 80) drag.current.v = 0;
      drop(false);
    },
    onPointerCancel: () => drop(true),
  };
  return { ref, sheet: `sheet ${full ? 'full' : ''}`, cover: 'bottom', grip };
}

/** Folha simples do celular: título, fechar e o conteúdo. */
export function Sheet({ title, className = '', onClose, children }: { title: string; className?: string; onClose: () => void; children: ReactNode }) {
  const { ref, sheet, cover, grip } = useSheet(onClose);
  return (
    <section ref={ref} className={`panel ${sheet} ${className}`} data-cover={cover} aria-label={title}>
      <header className="sheet-head" {...grip}>
        <h2>{title}</h2>
        <button className="icon-btn" onClick={onClose} aria-label="Fechar">
          <X size={20} />
        </button>
      </header>
      <div className="sheet-body">{children}</div>
    </section>
  );
}

/** o mínimo de mapa à vista para valer a pena centrar nele (px) */
const ROOM = 150;

/** Conta à cena quanto do mapa a interface do celular cobre (tudo o que tem `data-cover`): o meio da vista passa a ser o do que sobra. */
export function useCover(app: RefObject<HTMLElement>, form: PhoneForm, ready: boolean, getScene: () => Scene3D | null) {
  const last = useRef({ top: 0, right: 0, bottom: 0, left: 0 });
  const watching = useRef<{ observer: ResizeObserver; list: HTMLElement[] } | null>(null);

  useEffect(() => {
    const measure = () => {
      const host = app.current;
      if (!host) return;
      const [w, h] = [host.clientWidth, host.clientHeight];
      const c = { top: 0, right: 0, bottom: 0, left: 0 };
      // pela posição no layout, e não na tela: a folha que ainda está subindo já conta inteira
      for (const el of watching.current?.list ?? []) {
        if (!el.offsetWidth) continue;
        if (el.dataset.cover === 'top') c.top = Math.max(c.top, el.offsetTop + el.offsetHeight);
        else if (el.dataset.cover === 'bottom') c.bottom = Math.max(c.bottom, h - el.offsetTop);
        else if (el.dataset.cover === 'left') c.left = Math.max(c.left, el.offsetLeft + el.offsetWidth);
        else c.right = Math.max(c.right, w - el.offsetLeft);
      }
      // a folha que toma a tela toda não deixa mapa onde centrar: fica como estava
      if (h - c.top - c.bottom < ROOM) c.bottom = Math.min(last.current.bottom, h * 0.6);
      last.current = c;
      getScene()?.setCover(c);
    };
    const observer = new ResizeObserver(measure);
    watching.current = { observer, list: [] };
    if (!form) getScene()?.setCover({ top: 0, right: 0, bottom: 0, left: 0 });
    return () => observer.disconnect();
  }, [form, ready]);

  // o que está aberto muda a cada desenho da interface; medir, só quando muda mesmo
  useEffect(() => {
    const w = watching.current;
    if (!w || !form || !app.current) return;
    const list = [...app.current.querySelectorAll<HTMLElement>('[data-cover]')];
    if (list.length === w.list.length && list.every((el, k) => el === w.list[k])) return;
    w.list = list;
    w.observer.disconnect();
    for (const el of list) w.observer.observe(el);
  });
}
