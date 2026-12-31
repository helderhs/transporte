const SUNRISE = 4.5;
const SUNSET = 20;
const W = 40;
const H = 22;

/** Momento do dia, nas mesmas horas em que a luz do mapa muda (`CYCLE`, em `scene/daylight.ts`). */
const momentOf = (h: number) => (h < 4 || h >= 20 ? 'Noite' : h < 7 ? 'Amanhecer' : h < 12 ? 'Manhã' : h < 17 ? 'Tarde' : 'Entardecer');
const skyOf = (h: number) => (h >= 7 && h < 17 ? 'day' : h >= 5.5 && h < 18.7 ? 'golden' : h >= 4 && h < 20.3 ? 'dusk' : 'night');

/** O céu desta hora, com o sol (ou a lua) no lugar, a hora de dez em dez minutos e uma linha embaixo (`sub`; o normal é o momento do dia). */
export function SkyFace({ hour, sub = momentOf(hour) }: { hour: number; sub?: string }) {
  const day = hour >= SUNRISE && hour < SUNSET;
  // quanto do arco o sol já percorreu; a lua faz o mesmo caminho durante a noite
  const k = day ? (hour - SUNRISE) / (SUNSET - SUNRISE) : ((hour - SUNSET + 24) % 24) / (24 - SUNSET + SUNRISE);
  const x = 3 + k * (W - 6);
  const y = H - 1 - Math.sin(Math.PI * k) * 14;
  const tens = Math.floor(hour * 6 + 0.01) % 144;
  const time = `${String(Math.floor(tens / 6)).padStart(2, '0')}:${tens % 6}0`;
  return (
    <>
      <svg className={`sky-${skyOf(hour)}`} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        <rect className="sky-bg" width={W} height={H} />
        {!day && <path className="sky-stars" d="M7 6h.01M14 10h.01M20 4h.01M28 8h.01M34 5h.01" />}
        {day ? <circle className="sky-sun" cx={x} cy={y} r="4" /> : <path className="sky-moon" transform={`translate(${x} ${y})`} d="M1.4-3.6A3.8 3.8 0 1 0 3.7 1.2 3.1 3.1 0 0 1 1.4-3.6z" />}
        <path className="sky-land" d={`M0 ${H - 4}q10-4 20-1t20-1v${6}H0z`} />
      </svg>
      <span className="sky-text">
        <time>{time}</time>
        <small>{sub}</small>
      </span>
    </>
  );
}

/** Relógio do dia. Anda sempre, mesmo com a luz do mapa fixa (`fixed`): aí avisa, e um clique devolve a luz ao horário (`onAuto`). */
export function SkyClock({ hour, fixed, onAuto }: { hour: number; fixed: boolean; onAuto: () => void }) {
  const moment = momentOf(hour);
  const face = <SkyFace hour={hour} sub={fixed ? 'Luz fixa' : moment} />;
  if (!fixed) return <span className="sky-clock" title={`${moment}. O dia passa em 3 minutos e não segue o calendário`}>{face}</span>;
  return (
    <button className="sky-clock is-fixed" onClick={onAuto} title={`${moment}. A luz do mapa está fixa: clique para ela voltar a seguir o relógio`}>
      {face}
    </button>
  );
}
