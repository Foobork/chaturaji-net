import React, { useEffect, useMemo, useRef } from 'react';
import { COLORS, COLOR_NAMES, Color } from '@chaturaji/rules';

export interface MoveEntry {
  ply: number;
  seat: Color;
  uci: string;
  label?: string;
  capturePoints?: number;
  checkBonus?: number;
  annotation?: string;
  annotationClass?: 'best' | 'inaccuracy' | 'mistake' | 'blunder';
  tooltip?: string;
}

interface MoveListProps {
  moves: MoveEntry[];
  emptyMessage?: string;
  /** Currently viewed ply (0 = start position, undefined = latest move). */
  selectedPly?: number;
  /** When provided, move cells become clickable and replay controls are shown. */
  onSelectPly?: (ply: number) => void;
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
  selectedPly,
  onSelectPly,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rows = useMemo(() => groupIntoRounds(moves), [moves]);
  const totalPlies = moves.length;
  const activePly = selectedPly ?? totalPlies;

  useEffect(() => {
    const el = scrollRef.current;
    if (el && (selectedPly === undefined || selectedPly >= totalPlies)) {
      el.scrollTop = el.scrollHeight;
    }
  }, [totalPlies, selectedPly]);

  if (moves.length === 0) {
    return <p className="muted" style={{ margin: 0 }}>{emptyMessage}</p>;
  }

  return (
    <div className="move-list-container">
      {onSelectPly && (
        <div className="replay-controls">
          <button
            type="button"
            className="btn"
            disabled={activePly <= 0}
            onClick={() => onSelectPly(0)}
            title="First move (Home)"
          >
            |&lt;
          </button>
          <button
            type="button"
            className="btn"
            disabled={activePly <= 0}
            onClick={() => onSelectPly(Math.max(0, activePly - 1))}
            title="Previous move (←)"
          >
            ‹
          </button>
          <span className="muted replay-counter">
            {activePly} / {totalPlies}
          </span>
          <button
            type="button"
            className="btn"
            disabled={activePly >= totalPlies}
            onClick={() => onSelectPly(Math.min(totalPlies, activePly + 1))}
            title="Next move (→)"
          >
            ›
          </button>
          <button
            type="button"
            className="btn"
            disabled={activePly >= totalPlies}
            onClick={() => onSelectPly(totalPlies)}
            title="Latest move (End)"
          >
            &gt;|
          </button>
        </div>
      )}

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
                  const isActive = entry.ply === activePly;
                  return (
                    <td
                      key={c}
                      className={[
                        'move-cell',
                        onSelectPly ? 'clickable' : '',
                        isActive ? 'latest' : '',
                        entry.uci === 'resign' ? 'resign' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      onClick={onSelectPly ? () => onSelectPly(entry.ply) : undefined}
                      title={
                        entry.tooltip ??
                        (entry.checkBonus
                          ? `Capture +${entry.capturePoints ?? 0}, Check bonus +${entry.checkBonus}`
                          : entry.capturePoints
                            ? `Capture +${entry.capturePoints}`
                            : undefined)
                      }
                    >
                      <span>{entry.label ?? entry.uci}</span>
                      {entry.annotation && (
                        <span className={`move-annot ${entry.annotationClass ?? ''}`}>
                          {entry.annotation}
                        </span>
                      )}
                      {pts > 0 && <span className="move-pts">+{pts}</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
