const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const date = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' });

export const fmtMoney = (v: number) => money.format(v);
const short = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', notation: 'compact', maximumFractionDigits: 1 });
/** "R$ 12,3 mil", com o sinal à vista. */
export const fmtMoneyShort = (v: number) => (v > 0 ? '+' : '') + (Math.abs(v) < 1000 ? fmtMoney(v) : short.format(v));
/** Dia do jogo (0 = 1º de janeiro de 1950) por extenso curto. */
export const fmtDate = (day: number) => date.format(new Date(1950, 0, 1 + day)).replace(/\./g, '');
const hour = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const longDay = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long' });
/** Hora de verdade (ms desde 1970): "14:05". */
export const fmtHour = (at: number) => hour.format(at);
/** Dia de verdade: "Hoje", "Ontem" ou "3 de maio". */
export function fmtDay(at: number) {
  const ago = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  return ago <= 0 ? 'Hoje' : ago === 1 ? 'Ontem' : longDay.format(at);
}
/** Há quanto tempo foi, de verdade: "há 5 min", "há 3 h", "há 12 dias", "há 2 meses". */
export function fmtAgo(at: number) {
  const minutes = Math.max(1, Math.floor((Date.now() - at) / 60_000));
  const days = Math.floor(minutes / 1440);
  const some = (n: number, one: string, many: string) => `há ${n} ${n === 1 ? one : many}`;
  if (minutes < 60) return `há ${minutes} min`;
  if (!days) return `há ${Math.floor(minutes / 60)} h`;
  if (days < 30) return some(days, 'dia', 'dias');
  return days < 365 ? some(Math.floor(days / 30), 'mês', 'meses') : some(Math.floor(days / 365), 'ano', 'anos');
}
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
