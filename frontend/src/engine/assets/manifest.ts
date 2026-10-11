import type { VehicleKind } from '../gfx/paintVehicles';

/**
 * ============================================================================
 *  MANIFESTO DE SPRITES DE VEÍCULOS
 * ============================================================================
 *
 * Por padrão todo veículo é desenhado proceduralmente (caixas 3D isométricas).
 * Para trocar por arte própria, aponte o tipo para uma spritesheet PNG.
 * Nenhuma linha da simulação muda — o renderizador só pede "veh.<tipo>.<direção>".
 *
 * Formato da spritesheet:
 *   - 8 colunas = 8 direções, nesta ordem:
 *       0 ↘ sudeste   1 ↓ sul    2 ↙ sudoeste   3 ← oeste
 *       4 ↖ noroeste  5 ↑ norte  6 ↗ nordeste   7 → leste
 *   - N linhas = quadros de animação (ex.: rodas girando). 1 linha = estático.
 *   - Todos os quadros do mesmo tamanho (frameWidth x frameHeight).
 *   - anchorX/anchorY = ponto do quadro que fica sobre o trilho/estrada
 *     (normalmente o centro da base do veículo).
 *   - scale: 1 se a arte foi feita para o zoom 1 (tile = 64x32 px);
 *            0.5 se foi feita em 2x (tile = 128x64 px), etc.
 *
 * Exemplo (coloque o arquivo em frontend/public/sprites/):
 *
 *   steam: {
 *     type: 'sheet',
 *     url: '/sprites/steam.png',
 *     frameWidth: 96, frameHeight: 80,
 *     frames: 4, fps: 8,
 *     anchorX: 48, anchorY: 54,
 *     scale: 0.5,
 *   },
 */
export type SpriteSource =
  | { type: 'procedural' }
  | {
      type: 'sheet';
      url: string;
      frameWidth: number;
      frameHeight: number;
      frames?: number;
      fps?: number;
      anchorX: number;
      anchorY: number;
      scale?: number;
    };

export const VEHICLE_SPRITES: Record<VehicleKind, SpriteSource> = {
  steam: { type: 'procedural' },
  steam_big: { type: 'procedural' },
  diesel_fast: { type: 'procedural' },
  railcar: { type: 'procedural' },
  diesel: { type: 'procedural' },
  wagon_pass: { type: 'procedural' },
  wagon_coal: { type: 'procedural' },
  wagon_coal_e: { type: 'procedural' },
  wagon_grain: { type: 'procedural' },
  wagon_grain_e: { type: 'procedural' },
  wagon_goods: { type: 'procedural' },
  wagon_mail: { type: 'procedural' },
  car_0: { type: 'procedural' },
  car_1: { type: 'procedural' },
  car_2: { type: 'procedural' },
  car_3: { type: 'procedural' },
  car_4: { type: 'procedural' },
  car_5: { type: 'procedural' },
  bus: { type: 'procedural' },
  truck: { type: 'procedural' },
  bus_co: { type: 'procedural' },
  truck_co: { type: 'procedural' },
};
