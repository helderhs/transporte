import { useSyncExternalStore } from 'react';

const watchers = new Set<() => void>();
const tell = () => watchers.forEach((w) => w());
window.addEventListener('popstate', tell);

const subscribe = (w: () => void) => {
  watchers.add(w);
  return () => watchers.delete(w);
};

/** Endereço atual, sem a barra do fim. */
export const usePath = () => useSyncExternalStore(subscribe, () => location.pathname.replace(/(.)\/+$/, '$1'));

export function go(to: string, replace = false) {
  if (to === location.pathname + location.search) return;
  history[replace ? 'replaceState' : 'pushState'](null, '', to);
  tell();
  document.querySelector('.site')?.scrollTo(0, 0);
}
