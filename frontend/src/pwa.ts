import { useSyncExternalStore } from 'react';

/**
 * Instalar o jogo como aplicativo. O navegador oferece a instalação uma vez só, logo ao abrir a página, e o evento se perde se
 * ninguém ouvir: por isso este módulo é o primeiro que `main.tsx` carrega.
 */
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * `app` = já aberto como aplicativo; `done` = acabou de ser instalado; `ready` = o navegador deixa instalar com um clique;
 * `ios` = só pelo menu Compartilhar; `menu` = só pelo menu do navegador.
 */
export type InstallState = 'app' | 'done' | 'ready' | 'ios' | 'menu';

let offer: InstallPrompt | null = null;
let done = false;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((f) => f());

window.addEventListener('beforeinstallprompt', (e) => {
  // sem isto alguns navegadores mostram um aviso próprio por cima do jogo
  e.preventDefault();
  offer = e as InstallPrompt;
  tell();
});
window.addEventListener('appinstalled', () => {
  offer = null;
  done = true;
  tell();
});

navigator.serviceWorker?.register('/sw.js').catch(() => {
  // sem ele o jogo funciona igual, só não se instala
});

const standalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
// o iPad se apresenta como um Mac, mas nenhum Mac tem tela de toque
const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

const read = (): InstallState => (standalone() ? 'app' : done ? 'done' : offer ? 'ready' : ios ? 'ios' : 'menu');

export const useInstall = () =>
  useSyncExternalStore((f) => {
    listeners.add(f);
    return () => listeners.delete(f);
  }, read);

/** Abre a pergunta do navegador. Ela só vale uma vez: quem recusou pode instalar depois pelo menu dele. */
export async function install() {
  const asked = offer;
  if (!asked) return;
  await asked.prompt();
  if ((await asked.userChoice).outcome === 'accepted') done = true;
  offer = null;
  tell();
}
