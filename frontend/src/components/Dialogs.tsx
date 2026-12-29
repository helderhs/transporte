import { Dices, Map as MapIcon, TrainFront, X } from 'lucide-react';
import { useState } from 'react';

const HELP_ROWS: [string, string][] = [
  ['Arrastar (Mover)', 'Mover o mapa paralelo ao chão'],
  ['Botão direito / meio', 'Girar e inclinar a câmera'],
  ['Roda do mouse', 'Zoom direto no cursor'],
  ['Clique', 'Abrir trem, estação, cidade, indústria ou depósito'],
  ['Clique no minimapa', 'Levar a câmera até o ponto'],
  ['W A S D / Q E / Shift', 'Mover, girar e acelerar câmera'],
  ['1 – 6', 'Trilhos, Sinais, Ponte, Túnel, Estação, Depósito'],
  ['7 – 9', 'Estrada, Ponto, Garagem'],
  ['T / B (ou Delete)', 'Terreno / Demolir'],
  ['R', 'Girar eixo da estação'],
  ['Espaço / Esc', 'Pausar / Voltar para Mover ou fechar'],
];

export function HelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="help-modal glass" role="dialog" aria-label="Controles" onClick={(e) => e.stopPropagation()}>
        <div className="ctx-head">
          <div className="ctx-titles ctx-title">Controles</div>
          <button className="ctx-close" onClick={onClose} title="Fechar (Esc)"><X size={14} /></button>
        </div>
        <table className="help-table">
          <tbody>
            {HELP_ROWS.map(([k, v]) => (
              <tr key={k}>
                <td><kbd>{k}</kbd></td>
                <td>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const randomSeed = () => String(Math.floor(Math.random() * 1e6));

/** Gerar outro mapa apaga a partida atual: por isso passa por aqui. */
export function NewMapDialog({ seed, onStart, onClose }: { seed: number; onStart: (seed: number) => void; onClose: () => void }) {
  const [value, setValue] = useState(randomSeed);
  const parsed = Number(value);
  const valid = value !== '' && Number.isInteger(parsed) && parsed > 0;
  return (
    <div className="modal-bg" onClick={onClose}>
      <form
        className="help-modal newmap glass"
        role="dialog"
        aria-label="Novo mapa"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) onStart(parsed);
        }}
      >
        <div className="ctx-head">
          <div className="ctx-badge"><MapIcon size={16} /></div>
          <div className="ctx-titles">
            <div className="ctx-title">Novo mapa</div>
            <div className="ctx-sub">A partida atual (mapa {seed}) será perdida.</div>
          </div>
          <button type="button" className="ctx-close" onClick={onClose} title="Fechar (Esc)"><X size={14} /></button>
        </div>
        <label className="ctx-sec" htmlFor="map-seed">Número do mapa</label>
        <div className="seed-row">
          <input id="map-seed" autoFocus inputMode="numeric" value={value} maxLength={9} onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))} />
          <button type="button" className="mini-btn" onClick={() => setValue(randomSeed())}><Dices size={14} /> Sortear</button>
        </div>
        <div className="muted seed-hint">O mesmo número sempre gera o mesmo mapa.</div>
        <button type="submit" className="primary-btn" disabled={!valid}>Gerar mapa</button>
      </form>
    </div>
  );
}

export function LoadingScreen() {
  return (
    <div className="loading">
      <div className="loading-logo"><TrainFront size={34} /></div>
      <div className="loading-title">Ferrovias Horizonte</div>
      <div className="loading-track"><span /></div>
      <div className="muted">Preparando o terreno, as cidades e as linhas…</div>
    </div>
  );
}
