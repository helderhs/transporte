import { say } from '../device';
import type { CursorTagData } from '../types';

/** O conteúdo da etiqueta: título, uma linha de apoio e linhas "rótulo + cargas". */
export function TagCard({ tag }: { tag: CursorTagData }) {
  return (
    <>
      <div>{say(tag.text)}</div>
      {tag.sub && <div className="cursor-sub">{say(tag.sub)}</div>}
      {tag.lines?.map((l) => (
        <div key={l.label} className="cursor-line">
          <span>{l.label}</span>
          {l.items.map((c) => (
            <span key={c.name}>
              <i className="cargo-dot" style={{ background: c.color }} />
              {c.name}
            </span>
          ))}
          {!l.items.length && <span className="none">nada por perto</span>}
        </div>
      ))}
    </>
  );
}
