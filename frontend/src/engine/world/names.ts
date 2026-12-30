import type { Rng } from '../core/rng';

const TOWN_NAMES = [
  'Vale Verde',
  'Monte Alto',
  'Porto Novo',
  'Santa Clara',
  'Pedra Branca',
  'Rio Claro',
  'Campo Belo',
  'Vila Rica',
  'Lagoa Azul',
  'Serra Dourada',
  'Boa Vista',
  'Águas Claras',
  'Ponte Alta',
  'Três Pinheiros',
  'São Bento',
  'Ribeirão Fundo',
  'Bom Jardim',
  'Cachoeira Grande',
  'Primavera',
  'Alvorada',
  'Morro Grande',
  'Pinhal',
];

/** Os nomes de cima acabam depressa num mapa grande: os outros saem da mistura destas duas listas. */
const FIRST: [string, 'o' | 'a'][] = [
  ['Rio', 'o'],
  ['Campo', 'o'],
  ['Monte', 'o'],
  ['Porto', 'o'],
  ['Vale', 'o'],
  ['Ribeirão', 'o'],
  ['Morro', 'o'],
  ['Serra', 'a'],
  ['Lagoa', 'a'],
  ['Pedra', 'a'],
  ['Vila', 'a'],
  ['Mata', 'a'],
  ['Barra', 'a'],
  ['Várzea', 'a'],
];
const SECOND: [string, string][] = [
  ['Novo', 'Nova'],
  ['Alto', 'Alta'],
  ['Bonito', 'Bonita'],
  ['Vermelho', 'Vermelha'],
  ['Preto', 'Preta'],
  ['Dourado', 'Dourada'],
  ['Azul', 'Azul'],
  ['Alegre', 'Alegre'],
  ['Feliz', 'Feliz'],
  ['Largo', 'Larga'],
  ['Redondo', 'Redonda'],
  ['do Sul', 'do Sul'],
  ['do Norte', 'do Norte'],
  ['das Flores', 'das Flores'],
  ['dos Ipês', 'dos Ipês'],
  ['das Palmeiras', 'das Palmeiras'],
];

/** Nomes para `count` cidades, sem repetir: primeiro os escolhidos a dedo. */
export function townNames(rng: Rng, count: number): string[] {
  const names = rng.shuffle([...TOWN_NAMES]);
  if (count <= names.length) return names;
  const mixed = FIRST.flatMap(([a, g]) => SECOND.map(([m, f]) => `${a} ${g === 'o' ? m : f}`)).filter((n) => !names.includes(n));
  const all = [...names, ...rng.shuffle(mixed)];
  for (let k = 2; all.length < count; k++) all.push(...names.map((n) => `${n} ${k}`));
  return all;
}

export const STATION_SUFFIX = ['', ' Norte', ' Sul', ' Leste', ' Oeste', ' Central', ' Parque'];
