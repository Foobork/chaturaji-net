import { ChaturajiBoard } from './board';
import {
  Color,
  Move,
  PieceType,
  STARTING_FEN,
  algebraicToSq,
  fileOf,
  rankOf,
} from './types';

export interface VpgnPlayerInfo {
  name: string;
  elo: number | null;
}

export interface VpgnMoveEntry {
  ply: number;
  seat: Color;
  san: string;
  uci: string;
  from: number;
  to: number;
  resign: boolean;
  capturePoints: number;
  checkBonus: number;
  promoted: boolean;
  eliminatedColor: Color | null;
  fenBefore: string;
  fenAfter: string;
  pointsAfter: Record<Color, number>;
  liveAfter: Record<Color, boolean>;
  clockMs: number | null;
}

export interface ParsedVpgnGame {
  headers: Record<string, string>;
  players: Record<Color, VpgnPlayerInfo>;
  timeControl: string | null;
  result: string | null;
  termination: string | null;
  site: string | null;
  date: string | null;
  initialFen: string;
  moves: VpgnMoveEntry[];
  finalFen: string;
  finalPoints: Record<Color, number>;
  winners: Color[];
}

function parseClockMs(comment: string): number | null {
  const match = comment.match(/\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return null;
  }
  return Math.round((hours * 3600 + minutes * 60 + seconds) * 1000);
}

interface RawToken {
  san: string;
  clockMs: number | null;
}

function tokenizeMoveText(moveText: string): RawToken[] {
  const tokens: RawToken[] = [];
  let i = 0;
  const n = moveText.length;

  while (i < n) {
    // Skip whitespace
    while (i < n && /\s/.test(moveText[i])) i++;
    if (i >= n) break;

    // Comment block { ... } attached to the previous move
    if (moveText[i] === '{') {
      const end = moveText.indexOf('}', i + 1);
      const comment = end === -1 ? moveText.slice(i + 1) : moveText.slice(i + 1, end);
      const clk = parseClockMs(comment);
      if (clk !== null && tokens.length > 0 && tokens[tokens.length - 1].clockMs === null) {
        tokens[tokens.length - 1].clockMs = clk;
      }
      i = end === -1 ? n : end + 1;
      continue;
    }

    // Semicolon line comment
    if (moveText[i] === ';') {
      const nl = moveText.indexOf('\n', i + 1);
      i = nl === -1 ? n : nl + 1;
      continue;
    }

    // Parenthesized variation (skip nested)
    if (moveText[i] === '(') {
      let depth = 1;
      i++;
      while (i < n && depth > 0) {
        if (moveText[i] === '(') depth++;
        else if (moveText[i] === ')') depth--;
        i++;
      }
      continue;
    }

    // Read word token
    const start = i;
    while (i < n && !/[\s{}();]/.test(moveText[i])) i++;
    const word = moveText.slice(start, i);

    // Skip move numbers (e.g. "1.", "12.", "1...")
    if (/^\d+\.+$/.test(word)) continue;
    // Skip NAGs ($1, $2, ...)
    if (/^\$\d+$/.test(word)) continue;
    // Skip game termination markers (e.g. "3-2-1-0", "1-0", "0-1", "1/2-1/2", "*")
    if (word === '*' || /^(\d+(?:\/\d+)?-)+\d+(?:\/\d+)?$/.test(word)) continue;

    // Strip leading move number if attached without space (e.g. "1.b3")
    const cleaned = word.replace(/^\d+\.+/, '');
    if (!cleaned) continue;

    tokens.push({ san: cleaned, clockMs: null });
  }

  return tokens;
}

function resolveMoveToken(board: ChaturajiBoard, rawSan: string): Move {
  const clean = rawSan.replace(/[+#!?]+$/g, '').trim();

  // Resign or timeout markers in Chess.com VPGN ("R" = resign, "T" = timeout)
  if (
    clean === 'R' ||
    clean === 'T' ||
    clean.toLowerCase() === 'resign' ||
    clean.toLowerCase() === 'timeout' ||
    clean === '0000'
  ) {
    return { from: -1, to: -1, resign: true };
  }

  const legal = board.getLegalMoves();

  // Direct UCI format (e.g. "b2b3" or "a7a8r")
  if (/^[a-h][1-8][a-h][1-8][rnbq]?$/i.test(clean)) {
    const from = algebraicToSq(clean.slice(0, 2).toLowerCase());
    const to = algebraicToSq(clean.slice(2, 4).toLowerCase());
    const match = legal.find((m) => !m.resign && m.from === from && m.to === to);
    if (match) return match;
  }

  // Chess.com VPGN SAN:
  // Optional piece [KRNBQ] (default P), optional disambiguation [a-h]?[1-8]?,
  // optional 'x', destination [a-h][1-8], optional promotion =[RNBQ]
  const m = clean.match(/^([KRNBQ])?([a-h])?([1-8])?x?([a-h][1-8])(?:=([RNBQ]))?$/);
  if (!m) {
    throw new Error(`Unrecognized move "${rawSan}" at ply ${board.ply + 1}`);
  }

  const pieceChar = (m[1] as PieceType | undefined) ?? 'P';
  const disambigFile = m[2] ? m[2].charCodeAt(0) - 97 : null;
  const disambigRank = m[3] ? m[3].charCodeAt(0) - 49 : null;
  const toSq = algebraicToSq(m[4]);

  const candidates = legal.filter((mv) => {
    if (mv.resign || mv.to !== toSq) return false;
    const p = board.squares[mv.from];
    if (!p || p.type !== pieceChar) return false;
    if (disambigFile !== null && fileOf(mv.from) !== disambigFile) return false;
    if (disambigRank !== null && rankOf(mv.from) !== disambigRank) return false;
    return true;
  });

  if (candidates.length === 1) {
    return candidates[0];
  }

  if (candidates.length === 0) {
    throw new Error(
      `Illegal move "${rawSan}" for ${board.turn} at ply ${board.ply + 1} (FEN: ${board.toFen()})`
    );
  }

  throw new Error(
    `Ambiguous move "${rawSan}" for ${board.turn} at ply ${board.ply + 1} (${candidates.length} candidates)`
  );
}

/**
 * Parse a Chess.com Chaturaji VPGN (or plain SAN/UCI move list) into a full
 * sequence of verified ChaturajiBoard states.
 */
export function parseVpgn(text: string): ParsedVpgnGame {
  const headers: Record<string, string> = {};
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const moveLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const headerMatch = trimmed.match(/^\[([A-Za-z0-9_]+)\s+"(.*)"\]$/);
    if (headerMatch) {
      headers[headerMatch[1]] = headerMatch[2];
    } else if (trimmed.length > 0) {
      moveLines.push(trimmed);
    }
  }

  const parseElo = (val?: string): number | null => {
    if (!val) return null;
    const num = Number(val);
    return Number.isFinite(num) ? num : null;
  };

  const players: Record<Color, VpgnPlayerInfo> = {
    r: { name: headers.Red || 'Red', elo: parseElo(headers.RedElo) },
    b: { name: headers.Blue || 'Blue', elo: parseElo(headers.BlueElo) },
    y: { name: headers.Yellow || 'Yellow', elo: parseElo(headers.YellowElo) },
    g: { name: headers.Green || 'Green', elo: parseElo(headers.GreenElo) },
  };

  const initialFen = STARTING_FEN;
  const board = new ChaturajiBoard(initialFen);
  const rawTokens = tokenizeMoveText(moveLines.join('\n'));
  const moves: VpgnMoveEntry[] = [];

  for (const tok of rawTokens) {
    if (board.gameOver) break;
    const fenBefore = board.toFen();
    const move = resolveMoveToken(board, tok.san);
    const res = board.makeMove(move);
    moves.push({
      ply: board.ply,
      seat: res.mover,
      san: tok.san,
      uci: res.uci,
      from: res.move.from,
      to: res.move.to,
      resign: Boolean(res.move.resign),
      capturePoints: res.capturePoints,
      checkBonus: res.checkBonus,
      promoted: res.promoted,
      eliminatedColor: res.eliminatedColor,
      fenBefore,
      fenAfter: res.fenAfter,
      pointsAfter: { ...board.points },
      liveAfter: { ...board.live },
      clockMs: tok.clockMs,
    });
  }

  return {
    headers,
    players,
    timeControl: headers.TimeControl ?? null,
    result: headers.Result ?? null,
    termination: headers.Termination ?? null,
    site: headers.Site ?? null,
    date: headers.Date ?? null,
    initialFen,
    moves,
    finalFen: board.toFen(),
    finalPoints: { ...board.points },
    winners: board.getWinners(),
  };
}
