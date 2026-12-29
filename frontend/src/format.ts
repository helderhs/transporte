const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const date = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' });

export const fmtMoney = (v: number) => money.format(v);
/** Dia do jogo (0 = 1º de janeiro de 1950) por extenso curto. */
export const fmtDate = (day: number) => date.format(new Date(1950, 0, 1 + day)).replace(/\./g, '');
export const fmtInt = (v: number) => v.toLocaleString('pt-BR');
export const fmtDays = (d?: number) => (d === undefined ? '—' : `${d.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} d`);

/** 0xrrggbb como cor de CSS. */
export const hexColor = (hex: number) => `#${hex.toString(16).padStart(6, '0')}`;

/** Previsão de chegada: "13 dias", "1 dia" ou "chegando". */
export const fmtEta = (days: number) => (days < 1 ? 'chegando' : `${days} ${days === 1 ? 'dia' : 'dias'}`);

/** Cor da avaliação da prefeitura (−1000 a 1000). */
export function ratingColor(r: number) {
  if (r < -200) return '#ff8a75';
  if (r < 0) return '#ffa96b';
  if (r < 200) return '#ffd061';
  return '#8fe3a4';
}
