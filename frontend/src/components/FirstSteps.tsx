import { Check, ChevronDown, X } from 'lucide-react';
import { useState } from 'react';
import { say } from '../device';
import type { GameUIState } from '../types';

export interface FirstStepsProps {
  ui: GameUIState;
  /** leva ao que falta: liga a ferramenta, abre a janela ou move a câmera */
  onStart: (step: number) => void;
  onClose: () => void;
}

/** Roteiro curto até a primeira linha do jogador dar lucro. Cada passo se marca sozinho. */
export function FirstSteps({ ui, onStart, onClose }: FirstStepsProps) {
  const [open, setOpen] = useState(true);
  const s = ui.steps;
  const steps = [
    { done: s.openedVehicle, title: 'Veja um trem trabalhando', text: 'Clique num trem para abrir a janela dele.', action: 'Mostrar' },
    { done: s.busStops >= 2 || s.buses > 0, title: `Ponha dois pontos de ônibus${s.busStops === 1 ? ' (falta um)' : ''}`, text: 'Em ruas retas da mesma cidade, longe um do outro.', action: 'Começar' },
    { done: s.garages > 0 || s.buses > 0, title: 'Construa uma garagem', text: 'Num terreno vazio encostado numa dessas ruas.', action: 'Começar' },
    { done: s.buses > 0, title: 'Compre um ônibus', text: 'Na janela da garagem. Ele fica lá dentro, esperando a rota.', action: 'Abrir garagem' },
    { done: s.running || s.earned, title: 'Diga por onde ele passa', text: 'Clique nos dois pontos no mapa e depois em Partir, na janela dele.', action: 'Escolher pontos' },
    { done: s.earned, title: 'Receba a primeira passagem', text: 'O pagamento cai quando ele chega ao outro ponto.', action: 'Seguir ônibus' },
  ]
    .map((q, id) => ({ ...q, id }))
    // num mundo de vários o jogador começa sem trem nenhum para ver
    .filter((q) => !ui.world || q.id > 0);
  const current = steps.findIndex((q) => !q.done);
  const count = steps.filter((q) => q.done).length;

  return (
    <section className="steps panel" aria-label="Primeiros passos">
      <header>
        <button className="steps-head" onClick={() => setOpen(!open)} aria-expanded={open}>
          <b>{current < 0 ? 'Sua linha está dando lucro' : 'Primeiros passos'}</b>
          <span>{count} de {steps.length}</span>
          <ChevronDown size={16} className={open ? 'open' : ''} />
        </button>
        <button className="icon-btn" onClick={onClose} data-tip="Não mostrar mais" aria-label="Não mostrar mais">
          <X size={16} />
        </button>
      </header>
      <i className="steps-bar"><em style={{ width: `${(count / steps.length) * 100}%` }} /></i>
      {open && current < 0 && (
        <div className="steps-end">
          <p>{say('Agora vale tentar uma ferrovia sua: duas estações (5), trilhos (1) entre elas e um depósito (6) para montar o trem.')}</p>
          <button className="btn" onClick={onClose}>Entendi</button>
        </div>
      )}
      {open && current >= 0 && (
        <ol>
          {steps.map((q, i) => (
            <li key={i} className={q.done ? 'done' : i === current ? 'now' : ''}>
              <span className="steps-num">{q.done ? <Check size={13} strokeWidth={3} /> : i + 1}</span>
              <div>
                <b>{q.title}</b>
                {i === current && (
                  <>
                    <p>{say(q.text)}</p>
                    <button className="btn" onClick={() => onStart(q.id)}>{q.action}</button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
