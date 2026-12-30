import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';

const root = new URL('./src/engine/', import.meta.url);

/** A versão do motor do jogo: muda quando qualquer arquivo dele muda. O build das páginas e o do servidor chegam ao mesmo valor. */
export function engineId() {
  const hash = createHash('sha256');
  const files = readdirSync(root, { recursive: true }).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('.ts')).sort();
  // o fim de linha depende do computador, não do motor
  for (const f of files) hash.update(f).update(readFileSync(new URL(f, root), 'utf8').replaceAll('\r\n', '\n'));
  return hash.digest('hex').slice(0, 12);
}
