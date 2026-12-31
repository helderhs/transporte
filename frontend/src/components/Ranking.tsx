import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { fmtInt, fmtMoney } from '../format';
import { say } from '../device';
import type { RankingRowData } from '../types';
import { useForm } from './Sheet';
import { Modal } from './Window';

type Measure = 'worth' | 'money' | 'profit' | 'trains' | 'road' | 'stations';

const COLUMNS: { id: Measure; label: string; hint: string; money?: boolean }[] = [
  { id: 'worth', label: 'Valor', hint: 'O dinheiro em caixa mais o que a frota vale se for vendida hoje', money: true },
  { id: 'money', label: 'Dinheiro', hint: 'O que há em caixa agora', money: true },
  { id: 'profit', label: 'Lucro em 12 meses', hint: 'O que os fretes e as passagens renderam, menos o custo diário e as revisões. Obras e compras não entram', money: true },
  { id: 'trains', label: 'Trens', hint: 'Trens da companhia' },
  { id: 'road', label: 'Ônibus e caminhões', hint: 'Ônibus e caminhões da companhia' },
  { id: 'stations', label: 'Estações', hint: 'Estações de trem, pontos de ônibus e terminais de carga' },
];

const STEP = 7;
const HEIGHT = 26;

/** O lucro de cada mês: para cima ganhou, para baixo perdeu. O último é o mês que ainda corre. */
function Months({ months }: { months: readonly number[] }) {
  const top = Math.max(0, ...months);
  const span = top - Math.min(0, ...months) || 1;
  const y = (v: number) => ((top - v) / span) * HEIGHT;
  const from = 12 - months.length;
  return (
    <svg className="rank-months" viewBox={`0 0 ${12 * STEP} ${HEIGHT}`} role="img" aria-label={`Lucro por mês, do mais antigo ao atual: ${months.map(fmtMoney).join(', ')}`}>
      <line x1={0} x2={12 * STEP} y1={y(0)} y2={y(0)} />
      {months.map((v, k) => {
        const ago = months.length - 1 - k;
        return (
          <g key={ago}>
            <title>{`${ago ? (ago === 1 ? 'Mês passado' : `Há ${ago} meses`) : 'Este mês, até agora'}: ${fmtMoney(v)}`}</title>
            {/* a área que responde ao mouse é a coluna inteira, não só a barra */}
            <rect className="hit" x={(from + k) * STEP} width={STEP} height={HEIGHT} />
            <rect className={v < 0 ? 'loss' : ''} x={(from + k) * STEP + 1} y={Math.min(y(v), y(0))} width={STEP - 2} height={v ? Math.max(1, Math.abs(y(v) - y(0))) : 0} rx={1} />
          </g>
        );
      })}
    </svg>
  );
}

/** Quem está na frente neste mundo, pela medida que a pessoa escolher. */
export function Ranking({ rows, world, onClose }: { rows: RankingRowData[]; world: string; onClose: () => void }) {
  const form = useForm();
  const [by, setBy] = useState<Measure>('worth');
  const column = COLUMNS.find((c) => c.id === by)!;
  const order = [...rows].sort((a, b) => b[by] - a[by] || b.worth - a.worth || a.id - b.id);
  const best = Math.max(0, order[0]?.[by] ?? 0);
  // empatados ficam no mesmo lugar
  const place = (r: RankingRowData) => 1 + rows.filter((o) => o[by] > r[by]).length;
  const mine = rows.find((r) => r.me);

  return (
    <Modal title="Ranking" className="ranking" onClose={onClose}>
      <p className="rank-lead">
        {mine && rows.length > 1 && <b>Você está em {place(mine)}º de {rows.length}. </b>}
        {column.hint}.
      </p>
      <div className="rank-scroll">
        <table>
          <thead>
            <tr>
              <th className="rank-place" aria-label="Posição" />
              <th scope="col">Companhia</th>
              {COLUMNS.map((c) => (
                <th key={c.id} scope="col" className={`num rank-${c.id}`} aria-sort={by === c.id ? 'descending' : undefined}>
                  <button className={by === c.id ? 'on' : ''} title={c.hint} onClick={() => setBy(c.id)}>
                    {c.label}
                    <ChevronDown size={13} />
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {order.map((r) => {
              const share = best > 0 ? Math.max(0, r[by] / best) : 0;
              return (
                <tr key={r.id} className={r.me ? 'me' : ''}>
                  <td className="rank-place">{place(r)}</td>
                  <th scope="row">
                    <span className="dir-name">
                      <i className="comp-color" style={{ background: r.color }} />
                      <b title={r.name}>{r.name}</b>
                      {r.me ? <small>você</small> : r.online && <small className="on">jogando</small>}
                    </span>
                    <span className="rank-bar" title={`${column.label}: ${Math.round(share * 100)}% do primeiro lugar`}>
                      <i style={{ width: `${share * 100}%`, background: r.color }} />
                    </span>
                  </th>
                  {COLUMNS.map((c) => (
                    <td key={c.id} className={`num rank-${c.id} ${by === c.id ? 'on' : ''} ${c.money && r[c.id] < 0 ? 'neg' : ''}`}>
                      {c.id === 'profit' && <Months months={r.months} />}
                      <span>{c.money ? fmtMoney(r[c.id]) : fmtInt(r[c.id])}</span>
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="rank-foot">{world}. {form ? 'Toque numa medida para comparar por ela.' : say('Clique no nome de uma coluna para ordenar por ela.')}</p>
    </Modal>
  );
}
