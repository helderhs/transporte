/**
 * Calcula os sons do jogo fora da página: no celular são uns segundos de conta, que travariam o desenho. Manda um por vez, na
 * ordem da lista, e quem recebe é o `Bank` (`audio.ts`).
 */
import { SOUNDS, type SoundName, type Wave } from './sounds';

export interface Made {
  name: SoundName;
  set: Wave[];
}

for (const name of Object.keys(SOUNDS) as SoundName[]) {
  const set = SOUNDS[name]();
  (self as unknown as Worker).postMessage({ name, set } satisfies Made, set.flat().map((d) => d.buffer));
}
self.close();
