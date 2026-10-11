import { useGame } from '../store';

export function CursorTag() {
  const tag = useGame((s) => s.cursorTag);
  if (!tag) return null;
  return (
    <div className={`cursor-tag tag-${tag.kind}`} style={{ transform: `translate(${tag.x + 18}px, ${tag.y + 14}px)` }}>
      <div>{tag.text}</div>
      {tag.sub && <div className="cursor-sub">{tag.sub}</div>}
    </div>
  );
}
