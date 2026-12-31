import { Camera, Check, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

const IDLE_MS = 2500;

/** Única coisa na tela no modo foto. Some quando o mouse para, para quem quiser só olhar (ou gravar). */
export function PhotoBar({ light, onLight, onSave, onClose }: { light: { label: string; icon: ReactNode }; onLight: () => void; onSave: () => void; onClose: () => void }) {
  const [idle, setIdle] = useState(false);
  /** quantas fotos já foram tiradas: cada uma repete o clarão */
  const [shots, setShots] = useState(0);
  const save = useRef(() => {});
  save.current = () => {
    onSave();
    setShots((n) => n + 1);
  };

  useEffect(() => {
    let timer = 0;
    const wake = () => {
      setIdle(false);
      clearTimeout(timer);
      timer = window.setTimeout(() => setIdle(true), IDLE_MS);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.repeat) return;
      // com o foco num botão, o Enter também o apertaria
      e.preventDefault();
      save.current();
    };
    wake();
    window.addEventListener('pointermove', wake);
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', key);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', wake);
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('keydown', key);
    };
  }, []);

  return (
    <>
      {shots > 0 && <div key={shots} className="photo-flash" />}
      <div className={`photo-bar panel ${idle ? 'idle' : ''}`}>
        <button className="btn go" onClick={() => save.current()}>
          {shots ? <Check size={16} /> : <Camera size={16} />} {shots ? 'Salvar outra' : 'Salvar foto'} <kbd>Enter</kbd>
        </button>
        <button className="btn" onClick={onLight}>
          {light.icon} Luz: {light.label}
        </button>
        <button className="btn" onClick={onClose}>
          <X size={16} /> Sair <kbd>Esc</kbd>
        </button>
      </div>
    </>
  );
}
