import type { Texture } from 'pixi.js';

export interface SpriteEntry {
  texture: Texture;
  /** ponto de ancoragem em pixels da textura */
  ax: number;
  ay: number;
  /** escala aplicada ao sprite (procedurais são pintados em 2x => 0.5) */
  scale: number;
}

/**
 * Registro central de sprites por chave ("veh.steam.3", "house.12", ...).
 * A engine só pede chaves; de onde vem a imagem (procedural ou PNG) é detalhe do registro.
 */
export class SpriteRegistry {
  private map = new Map<string, SpriteEntry>();
  private frames = new Map<string, { list: SpriteEntry[]; fps: number }>();
  private warned = new Set<string>();

  set(key: string, e: SpriteEntry) {
    this.map.set(key, e);
  }

  has(key: string) {
    return this.map.has(key);
  }

  get(key: string): SpriteEntry {
    const e = this.map.get(key);
    if (e) return e;
    if (!this.warned.has(key)) {
      this.warned.add(key);
      console.warn(`[sprites] chave ausente: ${key}`);
    }
    return this.map.get('fx.missing')!;
  }

  setFrames(key: string, list: SpriteEntry[], fps: number) {
    this.frames.set(key, { list, fps });
    if (list[0]) this.map.set(key, list[0]);
  }

  /** Sprite animado: retorna o quadro para o tempo `t` (segundos). */
  frameAt(key: string, t: number): SpriteEntry {
    const f = this.frames.get(key);
    if (!f || f.list.length < 2) return this.get(key);
    return f.list[Math.floor(t * f.fps) % f.list.length];
  }
}
