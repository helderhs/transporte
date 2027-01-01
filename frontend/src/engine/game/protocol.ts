import type { Command, SystemCommand } from './commands';

/**
 * A conversa entre o servidor e quem joga. O servidor não manda o que acontece no mundo: manda até que passo ele já andou e os
 * comandos aceitos, e cada tela dá os mesmos passos e chega ao mesmo lugar (`Game`). O mundo inteiro (`saveGame`, comprimido) só vai
 * na entrada, ou quando uma tela se perde. Tudo é JSON, menos ele, que vai em binário logo depois do `hello`.
 */

declare const __ENGINE__: string;
/**
 * Versão do motor, posta pelo build (`engine-id.mjs`). Servidor e tela só chegam ao mesmo lugar com o mesmo motor: página aberta desde
 * antes de uma atualização é recusada e se recarrega. No desenvolvimento é sempre 'dev', que combina com qualquer uma.
 */
export const ENGINE = typeof __ENGINE__ === 'string' ? __ENGINE__ : 'dev';
export const sameEngine = (other: unknown) => ENGINE === 'dev' || other === 'dev' || other === ENGINE;

/** Passos por segundo na velocidade normal. */
export const TICKS_PER_SECOND = 20;
/** De quanto em quanto tempo o servidor avisa até onde o mundo andou (ms). */
export const PULSE = 50;
/** Velocidades que quem administra pode escolher (0 = pausado). */
export const SPEEDS = [0, 1, 2, 4] as const;

/** Um comando aceito: em que passo vale, de que companhia, de que conexão e o número que ela deu a ele. */
export type Entry = [tick: number, company: number, conn: number, n: number, cmd: Command | SystemCommand];

/** O que muda no mundo sem fazer parte da simulação. */
export interface WorldState {
  /** 0 = pausado, inclusive por estar fora do horário */
  speed: number;
  open: boolean;
  /** "das 08:00 às 22:00" (null = sem horário) */
  hours: string | null;
  /** companhias com alguém jogando agora */
  online: number[];
  /** última gravação (ms desde 1970) */
  savedAt: number | null;
  /** só para quem administra: a última vez que cada companhia esteve aqui (ms desde 1970); quem não está na lista não tem registro */
  seen?: Record<number, number>;
}

/** Uma fala no chat do mundo. Não faz parte da simulação. */
export interface ChatLine {
  /** quando foi dita (ms desde 1970); nunca se repete no mesmo mundo, então serve de número da fala */
  at: number;
  /** de que companhia */
  company: number;
  text: string;
}

/** Letras de uma fala. */
export const CHAT_MAX = 200;
/** Falas guardadas de cada mundo: é o que vê quem entra depois. */
export const CHAT_KEPT = 100;

/** O que se guarda de uma fala: sem quebras, sem caracteres de controle ou que viram o texto, sem acentos empilhados. '' = não sobrou nada. */
export function cleanChat(s: string): string {
  const text = s
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/[\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '')
    .replace(/(\p{M}{3})\p{M}+/gu, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CHAT_MAX);
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(text) ? text : '';
}

export type ServerMessage =
  /** entrou: em seguida vem o mundo em binário; `resume` = basta o que falta desde onde parou, e o mundo não vem */
  | { t: 'hello'; world: string; name: string; me: number; conn: number; admin: boolean; seq: number; resume: boolean; state: WorldState }
  /** pode andar até o passo `to`; `c` = comandos aceitos desde o último aviso; `h` = o resumo do mundo nesse passo, para conferir */
  | { t: 'go'; to: number; seq: number; c?: Entry[]; h?: number }
  /** comando que nem chegou a ser cumprido */
  | { t: 'no'; n: number; error: string; hint?: string }
  | { t: 'state'; state: WorldState }
  /** falas do chat: todas as guardadas, na entrada; depois, uma de cada vez */
  | { t: 'chat'; lines: ChatLine[] }
  | { t: 'note'; text: string };

export type ClientMessage =
  | { t: 'cmd'; n: number; c: Command }
  | { t: 'speed'; v: number }
  | { t: 'save' }
  | { t: 'chat'; text: string }
  /** a conta não bateu com a do servidor: manda o mundo de novo */
  | { t: 'lost'; tick: number };

/** Motivos de o servidor encerrar a conexão (código do WebSocket). Nos demais casos vale tentar de novo. */
export const CLOSE = {
  /** sem conta, ou a sessão venceu */
  auth: 4001,
  /** o mundo não existe mais */
  gone: 4004,
  /** o mundo está cheio */
  full: 4009,
  /** a página é de uma versão anterior do jogo */
  stale: 4010,
} as const;
