import { MapPin } from 'lucide-react';
import { useGame } from '../store';

export function InfoPanel() {
  const hover = useGame((s) => s.hover);
  if (!hover) return null;
  return (
    <div className="info panel">
      <div className="info-head">
        <MapPin size={15} />
        <div>
          <div className="info-title">{hover.title}</div>
          {hover.subtitle && <div className="info-sub">{hover.subtitle}</div>}
        </div>
      </div>
      <dl>
        {hover.lines.map((l) => (
          <div key={l.label} className="row">
            <dt>{l.label}</dt>
            <dd>{l.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
