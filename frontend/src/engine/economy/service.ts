import type { StationCargo } from '../world/types';

/**
 * O serviço de uma carga numa estação: a parte do que se produz por perto que vem para ela. É uma nota de 0 a 100 feita de
 * quatro partes, e quem atende bem chega aos 100%. As medidas são nossas, a pedido do dono do projeto: no OpenTTD a régua
 * de velocidade é a dos trens modernos e a visita conta em degraus.
 */
export const SERVICE = { often: 60, speed: 15, stock: 15, care: 10 } as const;
export type ServicePart = keyof typeof SERVICE;

/** dias sem ninguém passar: até quantos a frequência vale inteira, e a partir de quantos não vale nada */
const OFTEN_DAYS = [5, 21];
/** largada há mais tempo que isso, a estação vai perdendo também os pontos do último veículo que passou, até não sobrar nenhum */
const LEFT_DAYS = [30, 75];
/** velocidade (km/h) da nota cheia: a da locomotiva de carga mais rápida que os vagões aguentam */
export const FULL_SPEED = 112;
/** carga esperando: até quanto não incomoda, e a partir de quanto não sobra ponto nenhum. Daí para a frente ela tira pontos dos outros */
export const FREE_STOCK = 100;
const STOCK = [FREE_STOCK, 600];
const STOCK_WORST = -2;
/**
 * confiabilidade (%) da nota cheia. Entre uma revisão e outra (150 dias) um caminhão cai de 86 para uns 48, e a Mogul para 56:
 * abaixo disto só fica quem passou da hora
 */
export const FULL_CARE = 45;
const CARE = [FULL_CARE, 25];

/** 1 em `full`, 0 em `none`, e uma reta entre os dois. */
const ramp = (v: number, [full, none]: number[]) => Math.max(0, Math.min(1, (v - none) / (full - none)));

/** Os pontos de cada parte neste instante. A soma é para onde o serviço vai, aos poucos. */
export function serviceParts(g: StationCargo, day: number): Record<ServicePart, number> {
  const days = day - g.lastVisit;
  const last = ramp(days, LEFT_DAYS);
  return {
    often: SERVICE.often * ramp(days, OFTEN_DAYS),
    speed: SERVICE.speed * last * ramp(g.lastSpeed, [FULL_SPEED, 0]),
    stock: SERVICE.stock * Math.max(STOCK_WORST, Math.min(1, (STOCK[1] - g.waiting) / (STOCK[1] - STOCK[0]))),
    care: SERVICE.care * last * ramp(g.lastCare, CARE),
  };
}

/** Carga esperando que se perde a cada rodada (2,5 dias; num mês, uns 30%) numa estação com menos de metade da nota. */
export const spoiled = (g: StationCargo) => (g.rating < 128 && g.waiting > 200 ? Math.ceil(g.waiting * 0.03) : 0);

/** Para onde o serviço vai, de 0 a 100. */
export function serviceGoal(g: StationCargo, day: number) {
  const p = serviceParts(g, day);
  return Math.max(0, Math.min(100, p.often + p.speed + p.stock + p.care));
}
