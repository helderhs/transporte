import { CHAT_MAX, type ChatLine } from '@engine/game/protocol';
import { MessageCircle, SendHorizontal, X } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fmtDay, fmtHour } from '../format';
import type { WorldStatus } from '../session/Session';
import type { GameUIState } from '../types';

export interface ChatProps {
  world: WorldStatus;
  /** companhia de quem joga nesta tela */
  me: number;
  people: GameUIState['people'];
  /** há um diálogo aberto ou o modo foto: o Enter não é do chat */
  away: boolean;
  /** false = não foi (sem conexão) */
  onSay: (text: string) => boolean;
}

/** quanto tempo uma fala nova fica à vista com o chat fechado (ms) */
const PEEK = 9000;
/** falas seguidas da mesma pessoa, dentro disto, saem debaixo do mesmo nome (ms) */
const TOGETHER = 5 * 60_000;

/** até que fala já se leu em cada mundo, guardado neste navegador */
const seenKey = (world: string) => `kargo.chat.${world}`;
function readSeen(world: string) {
  try {
    return Number(localStorage.getItem(seenKey(world))) || 0;
  } catch {
    return 0;
  }
}

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

/** O chat do mundo: um botão no canto que abre a conversa. Fechado, mostra por um instante o que alguém acabou de dizer. */
export function Chat({ world, me, people, away, onSay }: ChatProps) {
  const { chat } = world;
  const last = chat.at(-1)?.at ?? 0;
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [seen, setSeen] = useState(() => readSeen(world.id));
  const [peek, setPeek] = useState<ChatLine | null>(null);
  const heard = useRef(last);
  const field = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLDivElement>(null);
  /** está no fim da conversa: as falas novas continuam aparecendo */
  const atEnd = useRef(true);
  /** andando pelos botões com o Tab: aí o Enter é do botão */
  const tabbing = useRef(false);

  const unread = chat.reduce((n, l) => n + (l.at > seen && l.company !== me ? 1 : 0), 0);
  const who = (id: number) => people.find((p) => p.id === id);

  useEffect(() => {
    const news = chat.filter((l) => l.at > heard.current && l.company !== me);
    heard.current = last;
    if (news.length && !open) setPeek(news[news.length - 1]);
  }, [last]);

  useEffect(() => {
    if (!peek) return;
    const id = setTimeout(() => setPeek(null), PEEK);
    return () => clearTimeout(id);
  }, [peek]);

  useEffect(() => {
    if (!open) return;
    setPeek(null);
    setSeen(last);
    try {
      localStorage.setItem(seenKey(world.id), String(last));
    } catch {
      // navegação privada: vale só para esta sessão
    }
  }, [open, last]);

  useLayoutEffect(() => {
    if (open) atEnd.current = true;
  }, [open]);
  useLayoutEffect(() => {
    if (open && atEnd.current) log.current!.scrollTop = log.current!.scrollHeight;
  }, [open, last]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') tabbing.current = true;
      if (e.key !== 'Enter' || away || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el?.matches?.('input, select, textarea') || (tabbing.current && el?.matches?.('button'))) return;
      // sem isto o Enter ainda apertaria o último botão clicado
      e.preventDefault();
      setOpen(true);
      field.current?.focus();
    };
    const onPointer = () => (tabbing.current = false);
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
    };
  }, [away]);

  if (!open)
    return (
      <div className="chat">
        <button className="chat-btn panel" onClick={() => setOpen(true)} title="Chat (Enter)" aria-label={unread ? `Abrir o chat: ${unread} não lidas` : 'Abrir o chat'}>
          <MessageCircle size={19} />
          {unread > 0 && <em>{unread > 99 ? '99+' : unread}</em>}
        </button>
        {peek && (
          <button key={peek.at} className="chat-peek panel" onClick={() => setOpen(true)}>
            <i className="comp-color" style={{ background: who(peek.company)?.color }} />
            <span>
              <b>{who(peek.company)?.name}</b> {peek.text}
            </span>
          </button>
        )}
      </div>
    );

  const send = () => {
    if (!text.trim()) return setOpen(false);
    if (!onSay(text)) return;
    setText('');
    atEnd.current = true;
  };
  const here = world.online.length;

  return (
    <section
      className="chat open panel"
      aria-label="Chat do mundo"
      onKeyDown={(e) => {
        if (e.key === 'Escape') setOpen(false);
      }}
    >
      <header>
        <MessageCircle size={17} />
        <b>Chat</b>
        <span>{here > 1 ? `${here} jogando` : 'só você agora'}</span>
        <button className="icon-btn" onClick={() => setOpen(false)} title="Fechar (Esc)" aria-label="Fechar o chat">
          <X size={16} />
        </button>
      </header>
      <div
        ref={log}
        className="chat-log"
        role="log"
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
      >
        {!chat.length && <p className="chat-empty">Ninguém falou nada ainda. Que tal combinar quem liga qual cidade?</p>}
        {chat.map((l, k) => {
          const prev = chat[k - 1];
          const day = !prev || !sameDay(prev.at, l.at);
          const p = who(l.company);
          return (
            <Fragment key={l.at}>
              {day && <h4>{fmtDay(l.at)}</h4>}
              {(day || prev.company !== l.company || l.at - prev.at > TOGETHER) && (
                <div className="chat-who">
                  <i className="comp-color" style={{ background: p?.color }} />
                  <b>{p?.name}</b>
                  {l.company === me && <small>você</small>}
                  <time>{fmtHour(l.at)}</time>
                </div>
              )}
              <p>{l.text}</p>
            </Fragment>
          );
        })}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input ref={field} autoFocus value={text} maxLength={CHAT_MAX} onChange={(e) => setText(e.target.value)} placeholder="Escreva para todos" aria-label="Mensagem para todos" autoComplete="off" />
        <button className="btn main" disabled={!text.trim() || world.link === 'lost'} title="Enviar (Enter)" aria-label="Enviar">
          <SendHorizontal size={17} />
        </button>
      </form>
    </section>
  );
}
