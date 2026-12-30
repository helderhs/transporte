const KEY = 'kargo.renewed';

/** O jogo foi atualizado no servidor: abre a página de novo, já na versão nova. Devolve false se acabou de fazer isso e não adiantou. */
export function renew(): boolean {
  if (Date.now() - Number(sessionStorage.getItem(KEY)) < 60_000) return false;
  sessionStorage.setItem(KEY, String(Date.now()));
  location.reload();
  return true;
}
