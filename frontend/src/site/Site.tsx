import { Loader2, WifiOff } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { LoadingScreen } from '../components/Dialogs';
import { hexColor } from '../format';
import { usePrefs } from '../prefs';
import { api, type User } from './api';
import { Landing, ResetPassword } from './Landing';
import { go, usePath } from './route';
import { WorldEditor } from './WorldEditor';
import { Worlds } from './Worlds';
import './site.css';

// o jogo é quase tudo o que há para baixar: só vem quando alguém entra num mapa
const Game = lazy(() => import('../App'));

/** O jogo ocupa a página inteira. Sair dele recarrega: é o jeito mais seguro de devolver toda a memória da placa de vídeo. */
function Play({ world, color }: { world?: string; color: number }) {
  // uma tela de carregamento só, do clique até o mapa pronto: se cada parte tivesse a sua, o trem voltaria ao começo na troca
  const [wait, setWait] = useState<string | null>('Carregando o jogo');
  const open = useMemo(() => (world ? () => import('../session/RemoteSession').then((m) => m.RemoteSession.open(world, color)) : undefined), [world]);
  return (
    <>
      <Suspense fallback={null}>
        <Game open={open} onWait={setWait} onLeave={() => location.assign(world ? '/mundos' : '/')} />
      </Suspense>
      {wait && <LoadingScreen text={wait} />}
    </>
  );
}

/** `undefined` = ainda perguntando ao servidor; `null` = ninguém entrou */
type Who = User | null | undefined;

export function Site() {
  const path = usePath();
  const [prefs] = usePrefs();
  const [who, setWho] = useState<Who>();
  const [offline, setOffline] = useState(false);
  // `?seed=` abre direto um mapa para jogar sozinho, em qualquer endereço
  const solo = path === '/solo' || new URLSearchParams(location.search).has('seed');

  const ask = useCallback(() => {
    setOffline(false);
    api<{ user: User | null }>('GET', '/auth/me').then(
      (r) => setWho(r.user),
      () => {
        setWho(null);
        setOffline(true);
      },
    );
  }, []);
  useEffect(() => {
    if (!solo) ask();
  }, [solo]);

  if (solo) return <Play color={prefs.company} />;

  const page = (children: ReactNode) => (
    <div className="site" style={{ '--company': hexColor(prefs.company) } as CSSProperties}>
      {children}
    </div>
  );
  if (path === '/senha') return page(<ResetPassword />);
  if (who === undefined) return page(<p className="site-wait" role="status"><Loader2 size={22} className="spin" /> Falando com o servidor</p>);

  const world = /^\/mundo\/([0-9a-f-]{36})$/i.exec(path)?.[1];
  if (who && world) return <Play world={world} color={prefs.company} />;
  if (!who) {
    return page(
      <Landing
        notice={offline ? <p className="site-offline" role="alert"><WifiOff size={17} /> <span>O servidor de jogo não respondeu.</span> <button className="link-btn" onClick={ask}>Tentar de novo</button></p> : undefined}
        onEnter={(user) => {
          setWho(user);
          go(world ? path : '/mundos', !world);
        }}
      />,
    );
  }
  const leave = () => {
    void api('POST', '/auth/logout', {}).catch(() => {});
    setWho(null);
    go('/');
  };
  const edit = /^\/mundos\/([0-9a-f-]{36})$/i.exec(path)?.[1];
  if (who.role === 'admin' && (path === '/mundos/novo' || edit)) return page(<WorldEditor key={edit ?? ''} id={edit} user={who} onLeave={leave} />);
  return page(<Worlds user={who} onLeave={leave} onExpired={() => setWho(null)} />);
}
