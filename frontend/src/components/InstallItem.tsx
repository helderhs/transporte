import { Check, Download, Share, SquarePlus } from 'lucide-react';
import { useState } from 'react';
import { install, useInstall } from '../pwa';

/** No menu: põe o jogo na tela inicial, ou explica como, onde o navegador não deixa a página perguntar. */
export function InstallItem() {
  const state = useInstall();
  const [open, setOpen] = useState(false);
  if (state === 'app') return null;
  if (state === 'done')
    return (
      <button className="menu-item" disabled>
        <Check size={18} /> Jogo instalado
      </button>
    );
  return (
    <div>
      <button className="menu-item" aria-expanded={state === 'ready' ? undefined : open} onClick={() => (state === 'ready' ? install() : setOpen(!open))}>
        <Download size={18} /> Instalar o jogo
      </button>
      {open && state === 'ios' && (
        <ol className="install-how">
          <li>Toque em <b>Compartilhar</b> <Share size={16} />, na barra do navegador.</li>
          <li>Escolha <b>Adicionar à Tela de Início</b> <SquarePlus size={16} />.</li>
          <li>Abra o jogo pelo ícone novo: ele ocupa a tela inteira.</li>
        </ol>
      )}
      {open && state === 'menu' && (
        <p className="install-how">
          Abra o menu do navegador e escolha <b>Instalar</b> ou <b>Adicionar à tela inicial</b>. Se não aparecer, o jogo já está instalado neste aparelho, ou o navegador não instala aplicativos: nesse caso, use o Chrome ou o Edge.
        </p>
      )}
    </div>
  );
}
