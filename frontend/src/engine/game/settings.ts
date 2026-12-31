import { MAP_SIZE_3D } from '../core/constants';

/**
 * As regras de um mundo, escolhidas por quem o cria. Todo multiplicador vale 1 no jogo normal; o motor lê daqui (`world.settings`)
 * e a página de criar mundo monta o formulário destas mesmas tabelas.
 */
export interface WorldSettings {
  /** a data anda mais ou menos depressa; produção, pagamento e desgaste não mudam com ela */
  calendar: number;
  trainSpeed: number;
  roadSpeed: number;
  trainIncome: number;
  roadIncome: number;
  trainCost: number;
  roadCost: number;
  /** revisões e custo de cada dia rodando */
  trainUpkeep: number;
  roadUpkeep: number;
  trainWear: number;
  roadWear: number;
  buildCost: number;
  townGrowth: number;
  /** passageiros e correio que as cidades geram */
  cityCargo: number;
  ratingGain: number;
  ratingLoss: number;
  /** o que minas, fazendas, poços e florestas tiram da terra */
  production: number;
  /** o quanto uma indústria bem atendida aumenta por mês (0 = nunca cresce) */
  industryGrowth: number;
  /** até quantas vezes o normal ela chega */
  industryMax: number;
  /** quantos trabalhadores vale cada passageiro levado a uma indústria */
  workers: number;
  /** quanto a mais (%) ela produz com todos os trabalhadores (0 = sem bônus) */
  workerBonus: number;
  /** quantos trabalhadores por mês dão o bônus inteiro */
  workerGoal: number;
  towns: number;
  industries: number;
  /** caixa de cada companhia ao entrar */
  money: number;
  maxTrains: number;
  maxRoad: number;
  /** peças por trem, contando as locomotivas */
  maxCars: number;
  mapSize: number;
}

export type SettingKey = keyof WorldSettings;

export interface SettingSpec {
  key: SettingKey;
  label: string;
  hint?: string;
  min: number;
  max: number;
  /** só vale ao criar: o mapa já nasce assim */
  fixed?: boolean;
  /** fica no quadro das indústrias, e não no dos limites */
  industry?: boolean;
}

export const MULTIPLIERS: { title: string; items: SettingSpec[] }[] = [
  {
    title: 'Tempo',
    items: [{ key: 'calendar', label: 'Velocidade do calendário', hint: 'Só a data anda mais depressa', min: 0.01, max: 20 }],
  },
  {
    title: 'Trens',
    items: [
      { key: 'trainSpeed', label: 'Velocidade', min: 0.25, max: 4 },
      { key: 'trainIncome', label: 'Receita', min: 0, max: 20 },
      { key: 'trainCost', label: 'Custo de compra', min: 0, max: 20 },
      { key: 'trainUpkeep', label: 'Custo de manutenção', hint: 'Revisões e o custo de cada dia rodando', min: 0, max: 20 },
      { key: 'trainWear', label: 'Desgaste', min: 0, max: 10 },
    ],
  },
  {
    title: 'Ônibus e caminhões',
    items: [
      { key: 'roadSpeed', label: 'Velocidade', min: 0.25, max: 4 },
      { key: 'roadIncome', label: 'Receita', min: 0, max: 20 },
      { key: 'roadCost', label: 'Custo de compra', min: 0, max: 20 },
      { key: 'roadUpkeep', label: 'Custo de manutenção', hint: 'Revisões e o custo de cada dia rodando', min: 0, max: 20 },
      { key: 'roadWear', label: 'Desgaste', min: 0, max: 10 },
    ],
  },
  {
    title: 'Cidades',
    items: [
      { key: 'townGrowth', label: 'Crescimento', min: 0, max: 20 },
      { key: 'cityCargo', label: 'Passageiros e correio', min: 0, max: 20 },
      { key: 'ratingGain', label: 'Ganho de moral', min: 0, max: 20 },
      { key: 'ratingLoss', label: 'Perda de moral', hint: 'Derrubar árvores e casas, deixar a cidade sem atendimento', min: 0, max: 20 },
      { key: 'towns', label: 'Quantidade de cidades', min: 0.2, max: 5, fixed: true },
    ],
  },
  {
    title: 'Indústrias e obras',
    items: [
      { key: 'production', label: 'Produção das fábricas', hint: 'Minas, poços, fazendas e florestas', min: 0, max: 20 },
      { key: 'industryGrowth', label: 'Crescimento das indústrias', hint: 'Em 1, a bem atendida dobra em umas 3 horas; em 5, em 40 minutos. 0 = nunca cresce', min: 0, max: 100 },
      { key: 'workers', label: 'Trabalhadores', hint: 'Em 2, cada passageiro levado a uma indústria vale por dois. 0 = não contam', min: 0, max: 100 },
      { key: 'buildCost', label: 'Custo de construção', hint: 'Trilhos, ruas, estações, pontes e relevo', min: 0, max: 20 },
      { key: 'industries', label: 'Quantidade de indústrias', min: 0.2, max: 5, fixed: true },
    ],
  },
];

export const VALUES: SettingSpec[] = [
  { key: 'money', label: 'Dinheiro inicial', hint: 'Caixa de cada companhia ao entrar', min: 0, max: 1_000_000_000, fixed: true },
  { key: 'maxTrains', label: 'Trens por jogador', min: 0, max: 500 },
  { key: 'maxRoad', label: 'Ônibus e caminhões por jogador', min: 0, max: 500 },
  { key: 'maxCars', label: 'Comprimento do trem', hint: 'Peças por trem, contando as locomotivas', min: 2, max: 200 },
  { key: 'industryMax', label: 'Produção máxima das indústrias', hint: 'Até quantas vezes o normal uma indústria bem atendida cresce', min: 1, max: 20, industry: true },
  { key: 'workerBonus', label: 'Bônus máximo dos trabalhadores (%)', hint: 'Quanto a mais ela produz com todos eles. 0 = sem bônus', min: 0, max: 1000, industry: true },
  { key: 'workerGoal', label: 'Trabalhadores para o bônus máximo', hint: 'Quantos precisam chegar por mês. Com a metade, o bônus é a metade', min: 1, max: 100_000, industry: true },
];

export const MAP_SIZES: { size: number; label: string }[] = [
  { size: 256, label: 'Pequeno' },
  { size: MAP_SIZE_3D, label: 'Médio' },
  { size: 640, label: 'Grande' },
  { size: 1024, label: 'Gigante' },
];

/** Limite que ninguém alcança. */
export const NO_LIMIT = 9999;

/** O jogo de sempre. Quem joga sozinho não tem limite de tamanho nem de quantidade. */
export const SOLO: WorldSettings = {
  calendar: 1,
  trainSpeed: 1,
  roadSpeed: 1,
  trainIncome: 1,
  roadIncome: 1,
  trainCost: 1,
  roadCost: 1,
  trainUpkeep: 1,
  roadUpkeep: 1,
  trainWear: 1,
  roadWear: 1,
  buildCost: 1,
  townGrowth: 1,
  cityCargo: 1,
  ratingGain: 1,
  ratingLoss: 1,
  production: 1,
  industryGrowth: 1,
  industryMax: 3,
  workers: 1,
  workerBonus: 50,
  workerGoal: 100,
  towns: 1,
  industries: 1,
  money: 750_000,
  maxTrains: NO_LIMIT,
  maxRoad: NO_LIMIT,
  maxCars: NO_LIMIT,
  mapSize: MAP_SIZE_3D,
};

/** O que a página de criar mundo já traz preenchido. */
export const WORLD_DEFAULTS: WorldSettings = { ...SOLO, maxTrains: 60, maxRoad: 60, maxCars: 16 };

const SPECS = [...MULTIPLIERS.flatMap((g) => g.items), ...VALUES];
const WHOLE = new Set<SettingKey>(VALUES.map((v) => v.key));

/** Confere valores vindos de fora. Devolve só o que veio, já conferido, ou o motivo de não valer. */
export function readSettings(raw: Record<string, unknown>, creating: boolean): Partial<WorldSettings> | string {
  const out: Partial<WorldSettings> = {};
  for (const s of SPECS) {
    const v = raw[s.key];
    if (v === undefined) continue;
    if (s.fixed && !creating) return `${s.label} não pode mudar depois do mundo criado`;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < s.min || v > s.max) return `${s.label}: use um valor entre ${s.min} e ${s.max}`;
    if (WHOLE.has(s.key) && !Number.isInteger(v)) return `${s.label}: use um número inteiro`;
    out[s.key] = v;
  }
  if (raw.mapSize !== undefined) {
    if (!creating) return 'O tamanho do mapa não pode mudar depois do mundo criado';
    if (!MAP_SIZES.some((m) => m.size === raw.mapSize)) return 'Tamanho de mapa inválido';
    out.mapSize = raw.mapSize as number;
  }
  return out;
}

/** Preço de uma obra neste mundo. */
export const buildPrice = (s: WorldSettings, cost: number) => Math.round(cost * s.buildCost);
