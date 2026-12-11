import React, { useEffect, useMemo, useRef } from 'react';
import { COLORS, COLOR_NAMES, Color } from '@chaturaji/rules';

export interface MoveEntry {
  ply: number;
  seat: Color;
  uci: string;
  capturePoints?: number;
  checkBonus?: number;
}

interface MoveListProps {
  moves: MoveEntry[];
  emptyMessage?: string;
}

interface MoveRow {
  round: number;
  cells: Partial<Record<Color, MoveEntry>>;
}

const COLOR_IDX: Record<Color, number> = { r: 0, b: 1, y: 2, g: 3 };

function groupIntoRounds(moves: MoveEntry[]): MoveRow[] {
  const rows: MoveRow[] = [];
  let current: MoveRow | null = null;
  let lastIdx = -1;

  for (const m of moves) {
    const idx = COLOR_IDX[m.seat];
    if (!current || idx <= lastIdx || current.cells[m.seat]) {
      current = { round: rows.length + 1, cells: {} };
      rows.push(current);
    }
    current.cells[m.seat] = m;
    lastIdx = idx;
  }

  return rows;
}

export const MoveList: React.FC<MoveListProps> = ({
  moves,
  emptyMessage = 'No moves yet.',
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rows = useMemo(() => groupIntoRounds(moves), [moves]);
  const latestPly = moves.length > 0 ? moves[moves.length - 1].ply : -1;

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [moves.length]);

  if (moves.length === 0) {
    return <p className="muted" style={{ margin: 0 }}>{emptyMessage}</p>;
  }

  return (
    <div ref={scrollRef} className="move-table-wrap">
      <table className="move-table">
        <thead>
          <tr>
            <th className="col-num">#</th>
            {COLORS.map((c) => (
              <th key={c} className={`col-seat ${c}`}>
                {COLOR_NAMES[c]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.round}>
              <td className="col-num">{row.round}.</td>
              {COLORS.map((c) => {
                const entry = row.cells[c];
                if (!entry) {
                  return (
                    <td key={c} className="move-cell empty">
                      —
                    </td>
                  );
                }
                const pts = (entry.capturePoints ?? 0) + (entry.checkBonus ?? 0);
                const isLatest = entry.ply === latestPly;
                return (
                  <td
                    key={c}
                    className={`move-cell ${isLatest ? 'latest' : ''} ${entry.uci === 'resign' ? 'resign' : ''}`}
                    title={
                      entry.checkBonus
                        ? `Capture +${entry.capturePoints ?? 0}, Check bonus +${entry.checkBonus}`
                        : entry.capturePoints
                          ? `Capture +${entry.capturePoints}`
                          : undefined
                    }
                  >
                    <span>{entry.uci}</span>
                    {pts > 0 && <span className="move-pts">+{pts}</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
