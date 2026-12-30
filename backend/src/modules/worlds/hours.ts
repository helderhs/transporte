/** Horário de um mundo em minutos desde a meia-noite, no fuso do servidor de jogo. Os dois iguais = aberto o dia inteiro. */
export interface Hours {
  open: number;
  close: number;
}

export const DAY = 1440;

const clocks = new Map<string, Intl.DateTimeFormat>();

export function minuteOfDay(timezone: string, at = new Date()) {
  let f = clocks.get(timezone);
  if (!f) clocks.set(timezone, (f = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })));
  const [h, m] = f.format(at).split(':').map(Number);
  return h * 60 + m;
}

/** Aberto neste minuto? Um horário pode atravessar a meia-noite (das 19:00 às 02:00). */
export function isOpen({ open, close }: Hours, minute: number) {
  if (open === close) return true;
  return open < close ? minute >= open && minute < close : minute >= open || minute < close;
}

const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** "das 08:00 às 22:00"; null = sem horário. */
export const hoursText = ({ open, close }: Hours) => (open === close ? null : `das ${clock(open)} às ${clock(close)}`);
