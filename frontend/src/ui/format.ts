const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const dateFmt = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' });

export const fmtMoney = (v: number) => currency.format(v);

export function fmtDate(day: number) {
  const d = new Date(1950, 0, 1 + day);
  return dateFmt.format(d).replace(/\./g, '');
}
