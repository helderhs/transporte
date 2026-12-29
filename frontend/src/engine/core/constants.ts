/** Largura/altura de um tile isométrico (proporção 2:1, igual ao OpenTTD). */
export const TILE_W = 64;
export const TILE_H = 32;
export const HALF_W = TILE_W / 2;
export const HALF_H = TILE_H / 2;

/** Sprites procedurais são pintados em 2x para ficarem nítidos com zoom. */
export const RES = 2;

export const MAP_SIZE = 128;
/** Lado do mapa do jogo 3D, em tiles. */
export const MAP_SIZE_3D = 416;
export const CHUNK = 16;

/** Coordenada de tile (pode ser fracionária) -> coordenada de mundo em pixels. */
export function tileToWorld(x: number, y: number, z = 0) {
  return { x: (x - y) * HALF_W, y: (x + y) * HALF_H - z };
}

/** Coordenada de mundo em pixels -> coordenada de tile fracionária (plano z = 0). */
export function worldToTile(wx: number, wy: number) {
  const a = wx / HALF_W;
  const b = wy / HALF_H;
  return { x: (a + b) / 2, y: (b - a) / 2 };
}

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
