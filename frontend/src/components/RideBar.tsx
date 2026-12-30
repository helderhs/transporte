import { BusFront, TrainFront, Truck, Video, X } from 'lucide-react';
import { fmtEta } from '../format';
import type { VehicleRowData } from '../types';

/** Única coisa na tela durante a viagem: com quem se está, a que velocidade, para onde e quanto falta. */
export function RideBar({ v, view, onView, onClose }: { v: VehicleRowData; view: 'cab' | 'chase'; onView: () => void; onClose: () => void }) {
  const Icon = v.type === 'train' ? TrainFront : v.type === 'bus' ? BusFront : Truck;
  return (
    <div className="ride-bar panel">
      <span className={`ride-who kind-${v.type === 'train' ? 'rail' : 'road'}`}>
        <Icon size={20} />
        <b>{v.name}</b>
      </span>
      <span className="ride-speed">
        <b>{v.speedKmh}</b> km/h
      </span>
      <span className={`ride-to tone-${v.tone}`}>
        <span>{v.status}</span>
        {v.eta !== null && <small>{v.eta ? `Chega em ${fmtEta(v.eta)}` : 'Chegando'}</small>}
      </span>
      <button className="btn" onClick={onView} title="Trocar a vista (C)">
        <Video size={16} /> {view === 'cab' ? 'Ver de trás' : 'Ver da cabine'} <kbd>C</kbd>
      </button>
      <button className="btn" onClick={onClose}>
        <X size={16} /> Sair <kbd>Esc</kbd>
      </button>
    </div>
  );
}
