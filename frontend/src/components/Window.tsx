import { LocateFixed, Pencil, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { say } from '../device';
import { useSheet } from './Sheet';

/** Cor da placa no alto da janela: o tipo do que está aberto. */
export type Tone = 'rail' | 'train' | 'road' | 'town' | 'industry' | 'plain';

export interface WindowProps {
  tone: Tone;
  icon: ReactNode;
  title: string;
  sub?: ReactNode;
  className?: string;
  /** abas: ficam paradas no alto enquanto o conteúdo rola */
  tabs?: ReactNode;
  onLocate?: () => void;
  /** o nome vira um botão que deixa escrever outro (em branco = volta ao original) */
  onRename?: (name: string) => void;
  onClose: () => void;
  children: ReactNode;
}

const NAME_MAX = 28;

/** Nome que se troca ali mesmo: Enter ou clicar fora grava, Esc desiste. */
function EditableName({ name, onRename }: { name: string; onRename: (name: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  /** o Esc tira o campo da tela, e isso também conta como sair dele */
  const cancelled = useRef(false);
  if (draft === null)
    return (
      <button className="win-name" title={say(`${name}\nClique para mudar o nome`)} onClick={() => { cancelled.current = false; setDraft(name); }}>
        <h2>{name}</h2>
        <Pencil size={13} />
      </button>
    );
  return (
    <input
      className="win-name-input"
      autoFocus
      value={draft}
      maxLength={NAME_MAX}
      placeholder="Em branco, volta ao original"
      aria-label="Nome"
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (!cancelled.current && draft !== name) onRename(draft);
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key !== 'Escape') return;
        cancelled.current = true;
        setDraft(null);
      }}
    />
  );
}

/** Janela de informações, no canto esquerdo (no celular, uma folha que sobe de baixo). */
export function Window(p: WindowProps) {
  const { ref, sheet, cover, grip } = useSheet(p.onClose);
  return (
    <section ref={ref} data-cover={cover} className={`win panel ${sheet} ${p.className ?? ''}`} aria-label={p.title}>
      <header className={`win-head tone-${p.tone}`} {...grip}>
        <span className="win-icon">{p.icon}</span>
        <div className="win-titles">
          {p.onRename ? <EditableName name={p.title} onRename={p.onRename} /> : <h2>{p.title}</h2>}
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
      {p.tabs}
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
