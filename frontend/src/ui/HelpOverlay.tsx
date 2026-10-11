import { X } from 'lucide-react';
import { useGame } from '../store';

const ROWS: [string, string][] = [
  ['Arrastar (Mover) / botão direito', 'Mover a câmera'],
  ['Roda do mouse, + e -', 'Zoom'],
  ['W A S D / setas', 'Mover a câmera'],
  ['1', 'Trilhos (sobem rampas retas; fundação em encosta)'],
  ['2', 'Sinais: bloco, entrada, saída, combo e caminho (PBS)'],
  ['3', 'Ponte ferroviária ou rodoviária (arraste entre cabeceiras)'],
  ['4', 'Túnel ferroviário (clique na base da encosta)'],
  ['5', 'Estação (arraste um retângulo) ou ponto de passagem · R gira'],
  ['Ctrl + clique', 'Juntar a construção a uma estação próxima'],
  ['6', 'Depósito ferroviário: comprar e montar trens, manutenção'],
  ['7', 'Estrada'],
  ['8', 'Ponto de ônibus / terminal de carga'],
  ['9', 'Garagem (clique nela para comprar veículos)'],
  ['T', 'Terreno: subir, baixar, nivelar'],
  ['Delete / B', 'Demolir'],
  ['H / Esc', 'Voltar para Mover · Esc cancela o arrasto'],
  ['Espaço', 'Pausar / continuar'],
  ['Casa / rua da cidade', 'Clique (Mover) para abrir a janela da cidade'],
  ['Minimapa', 'Clique ou arraste para navegar'],
];

export function HelpOverlay() {
  const show = useGame((s) => s.showHelp);
  if (!show) return null;
  return (
    <div className="help-backdrop" onClick={() => useGame.setState({ showHelp: false })}>
      <div className="help panel" onClick={(e) => e.stopPropagation()}>
        <div className="help-head">
          <b>Controles</b>
          <button className="icon-btn sm" onClick={() => useGame.setState({ showHelp: false })}>
            <X size={14} />
          </button>
        </div>
        <table>
          <tbody>
            {ROWS.map(([k, v]) => (
              <tr key={k}>
                <td>
                  <kbd>{k}</kbd>
                </td>
                <td>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted">
          Dica: na ferramenta Trilhos, a posição do mouse dentro do tile escolhe a peça (reta ou curva). Arraste horizontal ou verticalmente na tela para traçar diagonais. Use <code>?seed=123</code> na URL para repetir um mapa.
        </p>
      </div>
    </div>
  );
}
