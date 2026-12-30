import type { WorldSettings } from '@engine/game/settings';

export interface User {
  id: string;
  name: string;
  email: string;
  role: 'player' | 'admin';
}

/** Um mundo na lista. */
export interface WorldCard {
  id: string;
  name: string;
  size: number;
  players: number;
  maxPlayers: number;
  online: number;
  /** já tem companhia nele */
  joined: boolean;
  open: boolean;
  /** "das 08:00 às 22:00" (null = o dia inteiro) */
  hours: string | null;
  paused: boolean;
  /** data do calendário do mundo, em dias */
  day: number;
}

export interface WorldForm {
  name: string;
  maxPlayers: number;
  /** minutos desde a meia-noite; iguais = o dia inteiro */
  open: number;
  close: number;
  runsEmpty: boolean;
  seed?: number;
  settings: Partial<WorldSettings>;
}

export class ApiError extends Error {
  constructor(
    message: string,
    /** 0 = o servidor não respondeu */
    readonly status: number,
  ) {
    super(message);
  }
}

export const OFFLINE = 'O servidor não respondeu. Tente de novo em instantes.';

export async function api<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api${path}`, { method, headers: body === undefined ? undefined : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(OFFLINE, 0);
  }
  const data = (await r.json().catch(() => null)) as (T & { message?: string }) | null;
  // sem JSON é o Vite ou um proxy respondendo no lugar do servidor, que está fora
  if (!data) throw new ApiError(OFFLINE, 0);
  if (!r.ok) throw new ApiError(data.message ?? 'Não foi possível concluir. Tente de novo.', r.status);
  return data;
}

export const messageOf = (e: unknown) => (e instanceof Error ? e.message : OFFLINE);
