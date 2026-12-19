import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChaturajiBoard,
  Color,
  Move,
  Piece,
  makeSq,
  moveToUci,
  sqToAlgebraic,
} from '@chaturaji/rules';
import { ChessPiece } from './ChessPiece';

interface BoardProps {
  board: ChaturajiBoard;
  interactive?: boolean;
  /** Restrict moves to a specific seat color (undefined = allow any active turn, e.g. sandbox). */
  allowedColor?: Color | null;
  /** Which color's army is oriented at the bottom (South) edge of the board. */
  orientation?: Color;
  piecesFaceCenter?: boolean;
  lastMove?: { from: number; to: number } | null;
  bestMove?: { from: number; to: number } | null;
  onMove?: (uci: string) => void;
}

/**
 * Maps visual grid cell (visRow 0..7 top-to-bottom, visCol 0..7 left-to-right)
 * to board square index for any of the 4 seat orientations.
 */
function visToSq(visRow: number, visCol: number, orientation: Color): number {
  switch (orientation) {
    case 'r': return makeSq(visCol, 7 - visRow);
    case 'b': return makeSq(7 - visRow, 7 - visCol);
    case 'y': return makeSq(7 - visCol, visRow);
    case 'g': return makeSq(visRow, visCol);
  }
}

function sqToVis(sq: number, orientation: Color): { row: number; col: number } {
  const file = sq & 7;
  const rank = sq >> 3;
  switch (orientation) {
    case 'r': return { row: 7 - rank, col: file };
    case 'b': return { row: 7 - file, col: 7 - rank };
    case 'y': return { row: rank, col: 7 - file };
    case 'g': return { row: file, col: rank };
  }
}

interface DragState {
  fromSq: number;
  piece: Piece;
  startX: number;
  startY: number;
  x: number;
  y: number;
  sqSize: number;
  moved: boolean;
  hoverSq: number | null;
  wasSelectedBefore: boolean;
}

export const Board: React.FC<BoardProps> = ({
  board,
  interactive = true,
  allowedColor,
  orientation = 'r',
  piecesFaceCenter = false,
  lastMove = null,
  bestMove = null,
  onMove,
}) => {
  const boardRef = useRef<HTMLDivElement | null>(null);
  const [selectedSq, setSelectedSq] = useState<number | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);

  const canActNow =
    interactive &&
    !board.gameOver &&
    (allowedColor === undefined || allowedColor === board.turn);

  const legalMoves = useMemo(() => board.getLegalMoves(false), [board, board.ply, board.turn]);

  // Clear selection/drag if board position changes externally
  useEffect(() => {
    setSelectedSq(null);
    setDrag(null);
  }, [board.ply, board.turn]);

  const activeFromSq = drag ? drag.fromSq : selectedSq;

  const legalTargets = useMemo(() => {
    const map = new Map<number, Move>();
    if (activeFromSq === null) return map;
    for (const m of legalMoves) {
      if (m.from === activeFromSq) {
        map.set(m.to, m);
      }
    }
    return map;
  }, [legalMoves, activeFromSq]);

  const sqFromPoint = useCallback((clientX: number, clientY: number): number | null => {
    const el = boardRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (
      clientX < rect.left ||
      clientX >= rect.right ||
      clientY < rect.top ||
      clientY >= rect.bottom
    ) {
      return null;
    }
    const visCol = Math.min(7, Math.max(0, Math.floor(((clientX - rect.left) / rect.width) * 8)));
    const visRow = Math.min(7, Math.max(0, Math.floor(((clientY - rect.top) / rect.height) * 8)));
    return visToSq(visRow, visCol, orientation);
  }, [orientation]);

  useEffect(() => {
    if (!drag) return;

    const handlePointerMove = (e: PointerEvent) => {
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      const moved = drag.moved || dx * dx + dy * dy > 16;
      const hoverSq = sqFromPoint(e.clientX, e.clientY);
      setDrag((prev) =>
        prev
          ? {
              ...prev,
              x: e.clientX,
              y: e.clientY,
              moved,
              hoverSq,
            }
          : null
      );
    };

    const handlePointerUp = (e: PointerEvent) => {
      const dropSq = sqFromPoint(e.clientX, e.clientY);
      if (drag.moved) {
        if (dropSq !== null && dropSq !== drag.fromSq) {
          const move = legalTargets.get(dropSq);
          if (move) {
            setSelectedSq(null);
            setDrag(null);
            onMove?.(moveToUci(move));
            return;
          }
        }
        // Dropped on invalid square or back on origin -> cancel drag
        setSelectedSq(null);
      } else {
        // Treated as a click on the piece -> toggle selection
        setSelectedSq(drag.wasSelectedBefore ? null : drag.fromSq);
      }
      setDrag(null);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [drag, legalTargets, onMove, sqFromPoint]);

  const handleSquarePointerDown = (sq: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (!canActNow) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    // If a piece is already selected and user clicks/taps a legal destination square, move immediately
    if (selectedSq !== null) {
      const move = legalTargets.get(sq);
      if (move) {
        setSelectedSq(null);
        onMove?.(moveToUci(move));
        return;
      }
    }

    const piece = board.squares[sq];
    if (piece && !piece.dead && piece.color === board.turn) {
      e.preventDefault();
      const rect = boardRef.current?.getBoundingClientRect();
      const sqSize = rect ? rect.width / 8 : 72;
      const wasSelectedBefore = selectedSq === sq;
      setSelectedSq(sq);
      setDrag({
        fromSq: sq,
        piece,
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        sqSize,
        moved: false,
        hoverSq: sq,
        wasSelectedBefore,
      });
    } else {
      setSelectedSq(null);
    }
  };

  const cells: React.ReactNode[] = [];
  for (let visRow = 0; visRow < 8; visRow++) {
    for (let visCol = 0; visCol < 8; visCol++) {
      const sq = visToSq(visRow, visCol, orientation);
      const file = sq & 7;
      const rank = sq >> 3;
      const isLight = (file + rank) % 2 === 1;
      const piece = board.squares[sq];
      const isSelected = activeFromSq === sq;
      const isLegalTarget = legalTargets.has(sq);
      const isLast = lastMove && (lastMove.from === sq || lastMove.to === sq);
      const isDraggingOrigin = Boolean(drag?.moved && drag.fromSq === sq);
      const isDropHover = Boolean(drag?.moved && drag.hoverSq === sq && isLegalTarget);
      const isMovable = Boolean(
        canActNow && piece && !piece.dead && piece.color === board.turn
      );

      const className = [
        'sq',
        isLight ? 'light' : 'dark',
        isSelected ? 'selected' : '',
        isLast ? 'last-move' : '',
        isDropHover ? 'drop-hover' : '',
        isMovable ? 'movable' : '',
      ]
        .filter(Boolean)
        .join(' ');

      cells.push(
        <div
          key={sq}
          className={className}
          onPointerDown={(e) => handleSquarePointerDown(sq, e)}
          title={sqToAlgebraic(sq)}
        >
          {piece && (
            <div className={`piece-holder ${isDraggingOrigin ? 'dragging-origin' : ''}`}>
              <ChessPiece
                color={piece.color}
                type={piece.type}
                dead={piece.dead}
                faceCenter={piecesFaceCenter}
                boardOrientation={orientation}
              />
            </div>
          )}
          {isLegalTarget && !piece && <span className="dot" />}
          {isLegalTarget && piece && <span className="ring" />}
          {(visRow === 7 || visCol === 7) && (
            <span className="coord">{sqToAlgebraic(sq)}</span>
          )}
        </div>
      );
    }
  }

  return (
    <>
      <div
        ref={boardRef}
        className={`board-wrap ${drag?.moved ? 'is-dragging' : ''}`}
      >
        {cells}
        {bestMove && bestMove.from >= 0 && bestMove.to >= 0 && (() => {
          const fromVis = sqToVis(bestMove.from, orientation);
          const toVis = sqToVis(bestMove.to, orientation);
          const x1 = fromVis.col + 0.5;
          const y1 = fromVis.row + 0.5;
          const x2 = toVis.col + 0.5;
          const y2 = toVis.row + 0.5;
          const dx = x2 - x1;
          const dy = y2 - y1;
          const len = Math.hypot(dx, dy) || 1;
          const ux = dx / len;
          const uy = dy / len;
          const tipX = x2 - ux * 0.12;
          const tipY = y2 - uy * 0.12;
          const shaftEndX = x2 - ux * 0.34;
          const shaftEndY = y2 - uy * 0.34;
          const headSize = 0.28;
          const px = -uy;
          const py = ux;
          const p1x = shaftEndX + px * headSize;
          const p1y = shaftEndY + py * headSize;
          const p2x = shaftEndX - px * headSize;
          const p2y = shaftEndY - py * headSize;
          return (
            <svg className="board-arrows" viewBox="0 0 8 8" aria-hidden="true">
              <line
                x1={x1}
                y1={y1}
                x2={shaftEndX}
                y2={shaftEndY}
                stroke="rgba(34, 197, 94, 0.82)"
                strokeWidth="0.18"
                strokeLinecap="round"
              />
              <polygon
                points={`${tipX},${tipY} ${p1x},${p1y} ${p2x},${p2y}`}
                fill="rgba(34, 197, 94, 0.9)"
              />
            </svg>
          );
        })()}
      </div>

      {drag?.moved && (
        <div
          className="drag-ghost"
          style={{
            width: drag.sqSize,
            height: drag.sqSize,
            transform: `translate3d(${drag.x - drag.sqSize / 2}px, ${drag.y - drag.sqSize / 2}px, 0) scale(1.12)`,
          }}
        >
          <ChessPiece
            color={drag.piece.color}
            type={drag.piece.type}
            faceCenter={piecesFaceCenter}
            boardOrientation={orientation}
          />
        </div>
      )}
    </>
  );
};
