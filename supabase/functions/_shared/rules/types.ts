// AUTO-GENERATED from packages/rules/src — run `npm run sync:rules` to update.

export type Color = 'r' | 'b' | 'y' | 'g';

export type PieceType = 'P' | 'N' | 'B' | 'R' | 'K';

export interface Piece {
  color: Color;
  type: PieceType;
  dead: boolean;
}

export interface Move {
  from: number; // 0..63 (rank * 8 + file), or -1 for resign
  to: number;   // 0..63, or -1 for resign
  resign?: boolean;
  promotion?: PieceType; // Always 'R' when a pawn promotes
}

export type GameTermination =
  | 'last_king_standing'
  | 'threefold_repetition'
  | 'fifty_move_rule'
  | 'ply_cap'
  | 'timeout_all';

export interface MoveResult {
  move: Move;
  uci: string;
  mover: Color;
  captured: Piece | null;
  capturePoints: number;
  checkBonus: number;
  promoted: boolean;
  eliminatedColor: Color | null;
  gameOver: boolean;
  termination: GameTermination | null;
  fenAfter: string;
}

export interface GameSnapshot {
  fen: string;
  turn: Color;
  points: Record<Color, number>;
  liveColors: Color[];
  ply: number;
  halfMoveClock: number;
  gameOver: boolean;
  termination: GameTermination | null;
  winners: Color[];
}

export const COLORS: readonly Color[] = ['r', 'b', 'y', 'g'] as const;

export const COLOR_NAMES: Record<Color, string> = {
  r: 'Red',
  b: 'Blue',
  y: 'Yellow',
  g: 'Green',
};

export const PIECE_POINTS: Record<PieceType, number> = {
  P: 1,
  N: 3,
  K: 3,
  B: 5,
  R: 5,
};

export const STARTING_FEN =
  'bRbP2yKyByNyR/bNbP2yPyPyPyP/bBbP6/bKbP6/6gPgK/6gPgB/rPrPrPrP2gPgN/rRrNrBrK2gPgR 0/0/0/0 r';

export function fileOf(sq: number): number {
  return sq & 7;
}

export function rankOf(sq: number): number {
  return sq >> 3;
}

export function makeSq(file: number, rank: number): number {
  return (rank << 3) | file;
}

export function inBounds(file: number, rank: number): boolean {
  return file >= 0 && file < 8 && rank >= 0 && rank < 8;
}

export function sqToAlgebraic(sq: number): string {
  const f = fileOf(sq);
  const r = rankOf(sq);
  return String.fromCharCode(97 + f) + String(r + 1);
}

export function algebraicToSq(alg: string): number {
  if (alg.length !== 2) {
    throw new Error(`Invalid square: "${alg}"`);
  }
  const f = alg.charCodeAt(0) - 97;
  const r = alg.charCodeAt(1) - 49;
  if (!inBounds(f, r)) {
    throw new Error(`Out-of-bounds square: "${alg}"`);
  }
  return makeSq(f, r);
}

export function moveToUci(move: Move): string {
  if (move.resign) return 'resign';
  return sqToAlgebraic(move.from) + sqToAlgebraic(move.to);
}

export function uciToMove(uci: string): Move {
  const trimmed = uci.trim().toLowerCase();
  if (trimmed === 'resign' || trimmed === '0000') {
    return { from: -1, to: -1, resign: true };
  }
  if (trimmed.length < 4 || trimmed.length > 5) {
    throw new Error(`Invalid UCI move: "${uci}"`);
  }
  const from = algebraicToSq(trimmed.slice(0, 2));
  const to = algebraicToSq(trimmed.slice(2, 4));
  return { from, to };
}
