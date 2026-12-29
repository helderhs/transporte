const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const date = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' });

export const fmtMoney = (v: number) => money.format(v);
/** Dia do jogo (0 = 1º de janeiro de 1950) por extenso curto. */
export const fmtDate = (day: number) => date.format(new Date(1950, 0, 1 + day)).replace(/\./g, '');
export const fmtInt = (v: number) => v.toLocaleString('pt-BR');
export const fmtDays = (d?: number) => (d === undefined ? '—' : `${d.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} d`);
