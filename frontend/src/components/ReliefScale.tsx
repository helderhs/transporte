import { hexColor } from '../format';
import { LEVEL_COLORS } from '../scene/relief';
import type { ReliefScaleData } from '../types';

/** cores escuras demais para o número em preto */
const DARK = [6, 7, 8];

/** A cor de cada altura, com a do lugar sob o mouse em destaque. */
export function ReliefScale({ scale }: { scale: ReliefScaleData }) {
  const { top, at } = scale;
  return (
    <div className="relief-scale panel">
      <span>Altura</span>
      <ol>
        {LEVEL_COLORS.slice(0, top + 1).map((c, k) => (
          <li key={k} className={`${DARK.includes(k) ? 'dark' : ''} ${at && k >= at[0] && k <= at[1] ? 'at' : ''}`} style={{ background: hexColor(c) }}>
            {k}
          </li>
        ))}
      </ol>
    </div>
  );
}
