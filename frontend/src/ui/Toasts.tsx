import { CircleAlert, CircleCheck, Info, Newspaper } from 'lucide-react';
import { useGame } from '../store';

const ICONS = {
  error: CircleAlert,
  success: CircleCheck,
  info: Info,
  news: Newspaper,
};

export function Toasts() {
  const toasts = useGame((s) => s.toasts);
  return (
    <div className="toasts">
      {toasts.map((t) => {
        const Icon = ICONS[t.kind];
        return (
          <div key={t.id} className={`toast panel ${t.kind}`}>
            <Icon size={18} />
            <div>
              <div className="toast-title">{t.title}</div>
              {t.text && <div className="toast-text">{t.text}</div>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
