import { LocateFixed, X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

/** Cor da placa no alto da janela: o tipo do que está aberto. */
export type Tone = 'rail' | 'train' | 'road' | 'town' | 'industry' | 'plain';

export interface WindowProps {
  tone: Tone;
  icon: ReactNode;
  title: string;
  sub?: ReactNode;
  className?: string;
  onLocate?: () => void;
  onClose: () => void;
  children: ReactNode;
}

/** Janela de informações, no canto esquerdo. */
export function Window(p: WindowProps) {
  return (
    <section className={`win panel ${p.className ?? ''}`} aria-label={p.title}>
      <header className={`win-head tone-${p.tone}`}>
        <span className="win-icon">{p.icon}</span>
        <div className="win-titles">
          <h2>{p.title}</h2>
          {p.sub && <p>{p.sub}</p>}
        </div>
        {p.onLocate && (
          <button onClick={p.onLocate} data-tip="Mostrar no mapa" aria-label="Mostrar no mapa">
            <LocateFixed size={16} />
          </button>
        )}
        <button onClick={p.onClose} data-tip="Fechar (Esc)" aria-label="Fechar">
          <X size={17} />
        </button>
      </header>
      <div className="win-body">{p.children}</div>
    </section>
  );
}

/** Bloco com título dentro de uma janela. */
export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <div className="sec">
      <h3>
        {title}
        {aside}
      </h3>
      {children}
    </div>
  );
}

/** Diálogo no meio da tela. Esc fecha mesmo com o foco num campo. */
export function Modal({ title, className = '', onClose, children }: { title: string; className?: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();
  }, []);
  return (
    <div className="modal-bg" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        className={`modal panel ${className}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          onClose();
        }}
      >
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}
