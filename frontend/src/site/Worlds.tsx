import { MAP_SIZES } from '@engine/game/settings';
import { LogOut, Pencil, Play, Plus } from 'lucide-react';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Logo } from '../components/icons';
import { fmtDate } from '../format';
import { api, ApiError, type User, type WorldCard } from './api';
import valley from './art/vale.webp';
import { go } from './route';

const REFRESH = 10_000;

export function TopBar({ user, onLeave, children }: { user: User; onLeave: () => void; children?: ReactNode }) {
  return (
    <header className="site-top">
      <button className="site-brand" onClick={() => go('/mundos')}><Logo size={34} /> Kargo Lines</button>
      {children}
      <span className="site-user">{user.name}{user.role === 'admin' && <small>Administra</small>}</span>
      <button className="btn" onClick={onLeave}><LogOut size={15} /> Sair</button>
    </header>
  );
}

const sizeName = (size: number) => MAP_SIZES.find((m) => m.size === size)?.label ?? '';

/** Em que pé está o mundo, e o que dá para fazer nele agora. */
function situation(w: WorldCard): { tone: 'go' | 'wait' | 'stop'; text: string; sub?: string; act: string | null } {
  const full = !w.joined && w.players >= w.maxPlayers;
  if (full) return { tone: 'stop', text: 'Lotado', act: null };
  const act = w.joined ? 'Continuar' : 'Entrar';
  if (!w.open) return { tone: 'stop', text: 'Fechado', sub: `abre às ${w.hours?.slice(4, 9)}`, act: 'Só olhar' };
  if (w.paused) return { tone: 'wait', text: 'Pausado', act };
  return { tone: 'go', text: 'No horário', act };
}

/** Os mundos num painel de partidas: cada linha é um, com a situação dele na ponta. */
export function Worlds({ user, onLeave, onExpired }: { user: User; onLeave: () => void; onExpired: () => void }) {
  const [worlds, setWorlds] = useState<WorldCard[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let gone = false;
    const load = () => {
      if (document.hidden) return;
      api<{ worlds: WorldCard[] }>('GET', '/worlds').then(
        (r) => {
          if (gone) return;
          setWorlds(r.worlds);
          setError('');
        },
        (e: ApiError) => {
          if (gone) return;
          if (e.status === 401) onExpired();
          else setError(e.message);
        },
      );
    };
    load();
    const t = setInterval(load, REFRESH);
    document.addEventListener('visibilitychange', load);
    return () => {
      gone = true;
      clearInterval(t);
      document.removeEventListener('visibilitychange', load);
    };
  }, []);

  return (
    <>
      <TopBar user={user} onLeave={onLeave} />
      <div className="site-banner" style={{ '--art': `url(${valley})` } as CSSProperties}>
        <div className="site-title">
          <h1>Mundos</h1>
          {user.role === 'admin' && <button className="btn main" onClick={() => go('/mundos/novo')}><Plus size={17} /> Criar mundo</button>}
        </div>
      </div>
      <main className="site-main">
        {error && <p className="form-error" role="alert">{error}</p>}
        {worlds && !worlds.length && (
          <p className="board-empty">{user.role === 'admin' ? 'Nenhum mundo ainda. Crie o primeiro para os jogadores entrarem.' : 'Nenhum mundo aberto ainda. Quem administra o servidor é que cria os mundos.'}</p>
        )}
        {!!worlds?.length && (
          <table className="board">
            <thead>
              <tr><th>Mundo</th><th>Companhias</th><th>Data</th><th>Horário</th><th>Situação</th><th aria-label="Ações" /></tr>
            </thead>
            <tbody>
              {worlds.map((w) => {
                const s = situation(w);
                return (
                  <tr key={w.id}>
                    <td className="board-name"><b>{w.name}</b><small>Mapa {sizeName(w.size).toLowerCase()}{w.joined && ', você já tem companhia aqui'}</small></td>
                    <td data-label="Companhias">{w.players} de {w.maxPlayers}<small>{w.online ? `${w.online} jogando agora` : 'ninguém agora'}</small></td>
                    <td data-label="Data">{fmtDate(w.day)}</td>
                    <td data-label="Horário">{w.hours ?? 'O dia inteiro'}</td>
                    <td data-label="Situação" className={`board-state is-${s.tone}`}><i /><span>{s.text}{s.sub && <small>{s.sub}</small>}</span></td>
                    <td className="board-act">
                      {user.role === 'admin' && <button className="icon-btn" title={`Configurar ${w.name}`} aria-label={`Configurar ${w.name}`} onClick={() => go(`/mundos/${w.id}`)}><Pencil size={16} /></button>}
                      {s.act && <button className={`btn ${w.open ? 'main' : ''}`} onClick={() => go(`/mundo/${w.id}`)}>{s.act}</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <button className="solo-line" onClick={() => go('/solo')}>
          <Play size={17} />
          <span><b>Jogar sozinho</b><small>Um mapa novo só para você, com o tempo na sua mão. Bom para treinar; nada fica salvo.</small></span>
        </button>
      </main>
    </>
  );
}
