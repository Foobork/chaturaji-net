// AUTO-GENERATED from packages/rules/src — run `npm run sync:rules` to update.

import {
  COLORS,
  Color,
  GameSnapshot,
  GameTermination,
  Move,
  MoveResult,
  PIECE_POINTS,
  Piece,
  PieceType,
  STARTING_FEN,
  fileOf,
  inBounds,
  makeSq,
  moveToUci,
  rankOf,
  uciToMove,
} from './types.ts';

const KNIGHT_DELTAS: readonly [number, number][] = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1],
];

const KING_DELTAS: readonly [number, number][] = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1],  [1, 0],  [1, 1],
];

const ROOK_DELTAS: readonly [number, number][] = [
  [-1, 0], [1, 0], [0, -1], [0, 1],
];

const BISHOP_DELTAS: readonly [number, number][] = [
  [-1, -1], [-1, 1], [1, -1], [1, 1],
];

const PAWN_FORWARD: Record<Color, [number, number]> = {
  r: [0, 1],  // North (+rank)
  b: [1, 0],  // East (+file)
  y: [0, -1], // South (-rank)
  g: [-1, 0], // West (-file)
};

const PAWN_CAPTURES: Record<Color, readonly [number, number][]> = {
  r: [[-1, 1], [1, 1]],
  b: [[1, -1], [1, 1]],
  y: [[-1, -1], [1, -1]],
  g: [[-1, -1], [-1, 1]],
};

function isPromotionSquare(color: Color, sq: number): boolean {
  const f = fileOf(sq);
  const r = rankOf(sq);
  switch (color) {
    case 'r': return r === 7;
    case 'b': return f === 7;
    case 'y': return r === 0;
    case 'g': return f === 0;
  }
}

function isColorChar(ch: string): ch is Color {
  return ch === 'r' || ch === 'b' || ch === 'y' || ch === 'g';
}

function isPieceChar(ch: string): ch is PieceType {
  return ch === 'P' || ch === 'N' || ch === 'B' || ch === 'R' || ch === 'K';
}

export class ChaturajiBoard {
  public squares: (Piece | null)[];
  public points: Record<Color, number>;
  public turn: Color;
  public live: Record<Color, boolean>;
  public ply: number;
  public halfMoveClock: number;
  public gameOver: boolean;
  public termination: GameTermination | null;
  private repetitionCounts: Map<string, number>;

  constructor(fen: string = STARTING_FEN) {
    this.squares = new Array<Piece | null>(64).fill(null);
    this.points = { r: 0, b: 0, y: 0, g: 0 };
    this.turn = 'r';
    this.live = { r: false, b: false, y: false, g: false };
    this.ply = 0;
    this.halfMoveClock = 0;
    this.gameOver = false;
    this.termination = null;
    this.repetitionCounts = new Map<string, number>();

    this.loadFen(fen);
  }

  public clone(): ChaturajiBoard {
    const copy = Object.create(ChaturajiBoard.prototype) as ChaturajiBoard;
    copy.squares = this.squares.map((p) => (p ? { ...p } : null));
    copy.points = { ...this.points };
    copy.turn = this.turn;
    copy.live = { ...this.live };
    copy.ply = this.ply;
    copy.halfMoveClock = this.halfMoveClock;
    copy.gameOver = this.gameOver;
    copy.termination = this.termination;
    copy.repetitionCounts = new Map(this.repetitionCounts);
    return copy;
  }

  public loadFen(fen: string): void {
    const parts = fen.trim().split(/\s+/);
    if (parts.length < 3) {
      throw new Error(`Invalid Chaturaji FEN: "${fen}"`);
    }

    const [placement, scoreStr, turnStr] = parts;
    const ranks = placement.split('/');
    if (ranks.length !== 8) {
      throw new Error(`FEN must have 8 ranks, got ${ranks.length}`);
    }

    this.squares.fill(null);
    this.live = { r: false, b: false, y: false, g: false };

    for (let fenRankIdx = 0; fenRankIdx < 8; fenRankIdx++) {
      const rank = 7 - fenRankIdx;
      const row = ranks[fenRankIdx];
      let file = 0;
      let i = 0;

      while (i < row.length) {
        const ch = row[i];
        if (ch >= '1' && ch <= '8') {
          file += Number(ch);
          i++;
          continue;
        }

        let dead = false;
        let colorCh = ch;
        if (colorCh === '*') {
          dead = true;
          i++;
          if (i >= row.length) {
            throw new Error(`Unexpected end of rank after '*' in FEN: "${fen}"`);
          }
          colorCh = row[i];
        }

        const pieceCh = row[i + 1];
        if (!isColorChar(colorCh) || !pieceCh || !isPieceChar(pieceCh)) {
          throw new Error(`Invalid piece token "${colorCh}${pieceCh ?? ''}" in FEN`);
        }

        if (file >= 8) {
          throw new Error(`Rank ${rank + 1} overflows 8 files in FEN`);
        }

        this.squares[makeSq(file, rank)] = {
          color: colorCh,
          type: pieceCh,
          dead,
        };
        if (!dead) {
          this.live[colorCh] = true;
        }

        file++;
        i += 2;
      }

      if (file !== 8) {
        throw new Error(`Rank ${rank + 1} has ${file} files instead of 8`);
      }
    }

    const scoreParts = scoreStr.split('/');
    if (scoreParts.length !== 4) {
      throw new Error(`FEN scores must have 4 parts, got "${scoreStr}"`);
    }
    this.points = {
      r: Number(scoreParts[0]),
      b: Number(scoreParts[1]),
      y: Number(scoreParts[2]),
      g: Number(scoreParts[3]),
    };

    if (!isColorChar(turnStr)) {
      throw new Error(`Invalid turn color "${turnStr}" in FEN`);
    }
    this.turn = turnStr;
    this.ply = 0;
    this.halfMoveClock = 0;
    this.gameOver = this.getLiveColors().length <= 1;
    this.termination = this.gameOver ? 'last_king_standing' : null;
    this.repetitionCounts = new Map<string, number>();
    this.repetitionCounts.set(this.positionKey(), 1);
  }

  public toFen(): string {
    return `${this.placementString()} ${this.points.r}/${this.points.b}/${this.points.y}/${this.points.g} ${this.turn}`;
  }

  private placementString(): string {
    const rankStrings: string[] = [];
    for (let rank = 7; rank >= 0; rank--) {
      let row = '';
      let empty = 0;
      for (let file = 0; file < 8; file++) {
        const piece = this.squares[makeSq(file, rank)];
        if (!piece) {
          empty++;
        } else {
          if (empty > 0) {
            row += String(empty);
            empty = 0;
          }
          if (piece.dead) row += '*';
          row += piece.color + piece.type;
        }
      }
      if (empty > 0) row += String(empty);
      rankStrings.push(row);
    }
    return rankStrings.join('/');
  }

  private positionKey(): string {
    return `${this.placementString()} ${this.turn}`;
  }

  public getLiveColors(): Color[] {
    return COLORS.filter((c) => this.live[c]);
  }

  public getWinners(): Color[] {
    const maxScore = Math.max(...COLORS.map((c) => this.points[c]));
    return COLORS.filter((c) => this.points[c] === maxScore);
  }

  public snapshot(): GameSnapshot {
    return {
      fen: this.toFen(),
      turn: this.turn,
      points: { ...this.points },
      liveColors: this.getLiveColors(),
      ply: this.ply,
      halfMoveClock: this.halfMoveClock,
      gameOver: this.gameOver,
      termination: this.termination,
      winners: this.getWinners(),
    };
  }

  public getLegalMoves(includeResign: boolean = false): Move[] {
    if (this.gameOver || !this.live[this.turn]) {
      return [];
    }

    const moves: Move[] = [];
    const color = this.turn;

    for (let sq = 0; sq < 64; sq++) {
      const piece = this.squares[sq];
      if (!piece || piece.dead || piece.color !== color) continue;

      const f = fileOf(sq);
      const r = rankOf(sq);

      switch (piece.type) {
        case 'P': {
          const [df, dr] = PAWN_FORWARD[color];
          const nf = f + df;
          const nr = r + dr;
          if (inBounds(nf, nr)) {
            const to = makeSq(nf, nr);
            if (!this.squares[to]) {
              moves.push(
                isPromotionSquare(color, to)
                  ? { from: sq, to, promotion: 'R' }
                  : { from: sq, to }
              );
            }
          }
          for (const [cf, cr] of PAWN_CAPTURES[color]) {
            const tf = f + cf;
            const tr = r + cr;
            if (!inBounds(tf, tr)) continue;
            const to = makeSq(tf, tr);
            const target = this.squares[to];
            if (target && target.color !== color) {
              moves.push(
                isPromotionSquare(color, to)
                  ? { from: sq, to, promotion: 'R' }
                  : { from: sq, to }
              );
            }
          }
          break;
        }
        case 'N': {
          for (const [df, dr] of KNIGHT_DELTAS) {
            const tf = f + df;
            const tr = r + dr;
            if (!inBounds(tf, tr)) continue;
            const to = makeSq(tf, tr);
            const target = this.squares[to];
            if (!target || target.color !== color) {
              moves.push({ from: sq, to });
            }
          }
          break;
        }
        case 'K': {
          for (const [df, dr] of KING_DELTAS) {
            const tf = f + df;
            const tr = r + dr;
            if (!inBounds(tf, tr)) continue;
            const to = makeSq(tf, tr);
            const target = this.squares[to];
            if (!target || target.color !== color) {
              moves.push({ from: sq, to });
            }
          }
          break;
        }
        case 'R':
        case 'B': {
          const deltas = piece.type === 'R' ? ROOK_DELTAS : BISHOP_DELTAS;
          for (const [df, dr] of deltas) {
            let tf = f + df;
            let tr = r + dr;
            while (inBounds(tf, tr)) {
              const to = makeSq(tf, tr);
              const target = this.squares[to];
              if (!target) {
                moves.push({ from: sq, to });
              } else {
                if (target.color !== color) {
                  moves.push({ from: sq, to });
                }
                break;
              }
              tf += df;
              tr += dr;
            }
          }
          break;
        }
      }
    }

    if (includeResign) {
      moves.push({ from: -1, to: -1, resign: true });
    }

    return moves;
  }

  public isLegalMove(move: Move): boolean {
    if (this.gameOver || !this.live[this.turn]) return false;
    if (move.resign) return true;
    const legal = this.getLegalMoves(false);
    return legal.some((m) => m.from === move.from && m.to === move.to);
  }

  public makeUciMove(uci: string): MoveResult {
    return this.makeMove(uciToMove(uci));
  }

  public makeMove(inputMove: Move): MoveResult {
    if (this.gameOver) {
      throw new Error('Cannot make a move: game is already over');
    }

    const mover = this.turn;
    if (!this.live[mover]) {
      throw new Error(`Player ${mover} is already eliminated`);
    }

    if (inputMove.resign) {
      this.markColorDead(mover);
      this.ply++;
      this.halfMoveClock = 0;
      this.repetitionCounts.clear();

      this.advanceTurnOrFinish();
      if (!this.gameOver) {
        this.recordRepetition();
      }

      return {
        move: { from: -1, to: -1, resign: true },
        uci: 'resign',
        mover,
        captured: null,
        capturePoints: 0,
        checkBonus: 0,
        promoted: false,
        eliminatedColor: mover,
        gameOver: this.gameOver,
        termination: this.termination,
        fenAfter: this.toFen(),
      };
    }

    const legal = this.getLegalMoves(false);
    const matched = legal.find((m) => m.from === inputMove.from && m.to === inputMove.to);
    if (!matched) {
      throw new Error(`Illegal move "${moveToUci(inputMove)}" for player ${mover}`);
    }

    const movingPiece = this.squares[matched.from]!;
    const targetPiece = this.squares[matched.to];

    // Snapshot threats to every currently active opponent King BEFORE the move
    const beforeThreats = new Map<Color, Set<string>>();
    for (const c of COLORS) {
      if (c === mover || !this.live[c]) continue;
      const kingSq = this.findLiveKing(c);
      if (kingSq !== -1) {
        beforeThreats.set(c, this.getAttackersOfSquare(kingSq, c));
      }
    }

    // Apply capture scoring
    let capturePoints = 0;
    let eliminatedColor: Color | null = null;
    if (targetPiece) {
      if (!targetPiece.dead) {
        capturePoints = PIECE_POINTS[targetPiece.type];
        if (targetPiece.type === 'K') {
          eliminatedColor = targetPiece.color;
        }
      } else if (targetPiece.type === 'K') {
        // Standing dead Kings retain their 3-point value
        capturePoints = 3;
      }
      this.points[mover] += capturePoints;
    }

    // Move piece & handle promotion
    const promoted = Boolean(matched.promotion);
    this.squares[matched.from] = null;
    this.squares[matched.to] = {
      color: mover,
      type: promoted ? 'R' : movingPiece.type,
      dead: false,
    };

    // If a live King was captured, mark that color's remaining pieces dead
    if (eliminatedColor) {
      this.markColorDead(eliminatedColor);
    }

    // Compute Double / Triple Check Bonus
    let newlyThreatenedKings = 0;
    for (const c of COLORS) {
      if (c === mover || !this.live[c]) continue;
      const kingSq = this.findLiveKing(c);
      if (kingSq === -1) continue;

      const after = this.getAttackersOfSquare(kingSq, c);
      const before = beforeThreats.get(c) ?? new Set<string>();
      let hasNewThreat = false;
      for (const threat of after) {
        if (!before.has(threat)) {
          hasNewThreat = true;
          break;
        }
      }
      if (hasNewThreat) {
        newlyThreatenedKings++;
      }
    }

    let checkBonus = 0;
    if (newlyThreatenedKings === 2) checkBonus = 1;
    else if (newlyThreatenedKings >= 3) checkBonus = 5;
    this.points[mover] += checkBonus;

    // Update ply, 50-move clock, and repetition history
    this.ply++;
    const isIrreversibleForFiftyMove = targetPiece !== null || movingPiece.type === 'P';
    if (isIrreversibleForFiftyMove) {
      this.halfMoveClock = 0;
    } else {
      this.halfMoveClock++;
    }

    if (isIrreversibleForFiftyMove || checkBonus > 0) {
      this.repetitionCounts.clear();
    }

    // Check Last King Standing, then advance turn, then check draw rules
    this.advanceTurnOrFinish();
    if (!this.gameOver) {
      const repCount = this.recordRepetition();
      const activeCount = this.getLiveColors().length;
      if (repCount >= 3) {
        this.finishAsDraw('threefold_repetition');
      } else if (this.halfMoveClock >= 50 * activeCount) {
        this.finishAsDraw('fifty_move_rule');
      }
    }

    return {
      move: matched,
      uci: moveToUci(matched),
      mover,
      captured: targetPiece ? { ...targetPiece } : null,
      capturePoints,
      checkBonus,
      promoted,
      eliminatedColor,
      gameOver: this.gameOver,
      termination: this.termination,
      fenAfter: this.toFen(),
    };
  }

  private markColorDead(color: Color): void {
    this.live[color] = false;
    for (let sq = 0; sq < 64; sq++) {
      const p = this.squares[sq];
      if (p && p.color === color) {
        p.dead = true;
      }
    }
  }

  private countStandingDeadKings(): number {
    let count = 0;
    for (let sq = 0; sq < 64; sq++) {
      const p = this.squares[sq];
      if (p && p.dead && p.type === 'K') {
        count++;
      }
    }
    return count;
  }

  private advanceTurnOrFinish(): void {
    const survivors = this.getLiveColors();
    if (survivors.length <= 1) {
      this.gameOver = true;
      this.termination = 'last_king_standing';
      if (survivors.length === 1) {
        const lastSurvivor = survivors[0];
        this.points[lastSurvivor] += this.countStandingDeadKings() * 3;
      }
      return;
    }

    const startIdx = COLORS.indexOf(this.turn);
    for (let step = 1; step <= 4; step++) {
      const nextColor = COLORS[(startIdx + step) % 4];
      if (this.live[nextColor]) {
        this.turn = nextColor;
        return;
      }
    }
  }

  private finishAsDraw(reason: GameTermination): void {
    const survivors = this.getLiveColors();
    const deadKingPool = this.countStandingDeadKings() * 3;
    const deadKingShare = survivors.length > 0 ? Math.floor(deadKingPool / survivors.length) : 0;

    for (const c of survivors) {
      this.points[c] += 2 + deadKingShare;
    }

    this.gameOver = true;
    this.termination = reason;
  }

  private recordRepetition(): number {
    const key = this.positionKey();
    const next = (this.repetitionCounts.get(key) ?? 0) + 1;
    this.repetitionCounts.set(key, next);
    return next;
  }

  private findLiveKing(color: Color): number {
    for (let sq = 0; sq < 64; sq++) {
      const p = this.squares[sq];
      if (p && !p.dead && p.color === color && p.type === 'K') {
        return sq;
      }
    }
    return -1;
  }

  /**
   * Returns all `(attackerColor, sourceSq)` keys for active live pieces of any color !== targetColor
   * that currently attack `targetSq`.
   */
  private getAttackersOfSquare(targetSq: number, targetColor: Color): Set<string> {
    const attackers = new Set<string>();
    const tf = fileOf(targetSq);
    const tr = rankOf(targetSq);

    // Knights
    for (const [df, dr] of KNIGHT_DELTAS) {
      const f = tf + df;
      const r = tr + dr;
      if (!inBounds(f, r)) continue;
      const sq = makeSq(f, r);
      const p = this.squares[sq];
      if (p && !p.dead && p.color !== targetColor && this.live[p.color] && p.type === 'N') {
        attackers.add(`${p.color}:${sq}`);
      }
    }

    // Kings
    for (const [df, dr] of KING_DELTAS) {
      const f = tf + df;
      const r = tr + dr;
      if (!inBounds(f, r)) continue;
      const sq = makeSq(f, r);
      const p = this.squares[sq];
      if (p && !p.dead && p.color !== targetColor && this.live[p.color] && p.type === 'K') {
        attackers.add(`${p.color}:${sq}`);
      }
    }

    // Rooks (orthogonal sliders)
    for (const [df, dr] of ROOK_DELTAS) {
      let f = tf + df;
      let r = tr + dr;
      while (inBounds(f, r)) {
        const sq = makeSq(f, r);
        const p = this.squares[sq];
        if (p) {
          if (!p.dead && p.color !== targetColor && this.live[p.color] && p.type === 'R') {
            attackers.add(`${p.color}:${sq}`);
          }
          break;
        }
        f += df;
        r += dr;
      }
    }

    // Bishops (diagonal sliders)
    for (const [df, dr] of BISHOP_DELTAS) {
      let f = tf + df;
      let r = tr + dr;
      while (inBounds(f, r)) {
        const sq = makeSq(f, r);
        const p = this.squares[sq];
        if (p) {
          if (!p.dead && p.color !== targetColor && this.live[p.color] && p.type === 'B') {
            attackers.add(`${p.color}:${sq}`);
          }
          break;
        }
        f += df;
        r += dr;
      }
    }

    // Pawns (reverse each active color's capture offsets)
    for (const c of COLORS) {
      if (c === targetColor || !this.live[c]) continue;
      for (const [cf, cr] of PAWN_CAPTURES[c]) {
        const f = tf - cf;
        const r = tr - cr;
        if (!inBounds(f, r)) continue;
        const sq = makeSq(f, r);
        const p = this.squares[sq];
        if (p && !p.dead && p.color === c && p.type === 'P') {
          attackers.add(`${c}:${sq}`);
        }
      }
    }

    return attackers;
  }
}

export function perft(board: ChaturajiBoard, depth: number, includeResign: boolean = true): number {
  if (depth === 0 || board.gameOver) return 1;
  const moves = board.getLegalMoves(includeResign);
  if (depth === 1) return moves.length;
  let nodes = 0;
  for (const m of moves) {
    const next = board.clone();
    next.makeMove(m);
    nodes += perft(next, depth - 1, includeResign);
  }
  return nodes;
}
