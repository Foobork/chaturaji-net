import { describe, expect, it } from 'vitest';
import { ChaturajiBoard, STARTING_FEN, parseVpgn, perft } from '../src';

describe('ChaturajiBoard — FEN & Perft (Flutteraji parity)', () => {
  it('round-trips the starting FEN', () => {
    const board = new ChaturajiBoard(STARTING_FEN);
    expect(board.toFen()).toBe(STARTING_FEN);
    expect(board.getLiveColors()).toEqual(['r', 'b', 'y', 'g']);
    expect(board.gameOver).toBe(false);
  });

  it('round-trips FEN with dead (*) pieces', () => {
    const fen = '8/8/8/4*bK3/3rK4/8/8/7yK 3/0/5/0 r';
    const board = new ChaturajiBoard(fen);
    expect(board.toFen()).toBe(fen);
    expect(board.getLiveColors()).toEqual(['r', 'y']);
    expect(board.points).toEqual({ r: 3, b: 0, y: 5, g: 0 });
  });

  it('matches Flutteraji perft reference node counts (depths 1-4)', () => {
    const board = new ChaturajiBoard();
    expect(perft(board, 1, true)).toBe(9);
    expect(perft(board, 2, true)).toBe(81);
    expect(perft(board, 3, true)).toBe(729);
    expect(perft(board, 4, true)).toBe(6553);
  });
});

describe('ChaturajiBoard — Captures, Elimination & Dead Pieces', () => {
  it('awards capture points and marks captured king color dead', () => {
    // Red Rook on a1 captures Blue King on a5; Blue Pawn on b5 becomes dead.
    const fen = '7yK/8/8/bKbP6/8/8/8/rR3rK2gK 0/0/0/0 r';
    const board = new ChaturajiBoard(fen);
    const res = board.makeUciMove('a1a5');

    expect(res.capturePoints).toBe(3);
    expect(res.eliminatedColor).toBe('b');
    expect(board.points.r).toBe(3);
    expect(board.live.b).toBe(false);
    // Blue is skipped; next turn is Yellow
    expect(board.turn).toBe('y');
    // Blue's remaining pawn on b5 is now dead (*bP)
    expect(board.toFen()).toContain('*bP');
  });

  it('gives 0 points for capturing non-king dead pieces, and +3 for standing dead king', () => {
    const fen = '7yK/8/8/rR*bP*bK5/8/8/8/4rK2gK 0/0/0/0 r';
    const board = new ChaturajiBoard(fen);

    // Red captures dead Blue pawn on b5 -> 0 points
    const res1 = board.makeUciMove('a5b5');
    expect(res1.capturePoints).toBe(0);
    expect(board.points.r).toBe(0);

    // Yellow and Green pass moves
    board.makeUciMove('h8g8');
    board.makeUciMove('h1g1');

    // Red captures standing dead Blue King on c5 -> +3 points
    const res2 = board.makeUciMove('b5c5');
    expect(res2.capturePoints).toBe(3);
    expect(board.points.r).toBe(3);
  });

  it('awards +3 per standing dead king to last surviving player on last_king_standing', () => {
    // Red and Blue alive; Yellow and Green resigned earlier (2 dead kings standing)
    const fen = '7*yK/8/8/8/8/8/8/rK*gK5bK 10/5/0/0 r';
    const board = new ChaturajiBoard(fen);
    const res = board.makeUciMove('resign');

    expect(res.gameOver).toBe(true);
    expect(res.termination).toBe('last_king_standing');
    // Blue is last survivor and collects 3 dead kings (r, y, g) = +9 points -> 5 + 9 = 14
    expect(board.points.b).toBe(14);
    expect(board.getWinners()).toEqual(['b']);
  });
});

describe('ChaturajiBoard — Pawn Promotion', () => {
  it('auto-promotes pawns to Rook on opposite edge', () => {
    // Red pawn on a7 -> a8 promotes to rR
    const fen = '7yK/rP7/8/8/8/8/8/rK6gK 0/0/0/0 r';
    const board = new ChaturajiBoard(fen);
    const res = board.makeUciMove('a7a8');
    expect(res.promoted).toBe(true);
    expect(board.toFen().startsWith('rR6yK/')).toBe(true);
  });
});

describe('ChaturajiBoard — Double & Triple Check Bonus', () => {
  it('awards +1 for forking two active enemy Kings with a Knight', () => {
    // Red Knight on d4 moves to e6, forking Blue King on c7 and Yellow King on g7
    const fen = '8/2bK3yK1/8/8/3rN4/8/8/rK6gK 0/0/0/0 r';
    const board = new ChaturajiBoard(fen);
    const res = board.makeUciMove('d4e6');
    expect(res.checkBonus).toBe(1);
    expect(board.points.r).toBe(1);
  });

  it('awards +5 for triple check (fork + discovered check)', () => {
    // Red Bishop on g1, Red Knight on d4, Green King on a7, Blue King on c7, Yellow King on g7.
    // Moving Knight d4->e6 forks Blue King (c7) and Yellow King (g7) AND discovers g1->a7 on Green King!
    const fen = '8/gK1bK3yK1/8/8/3rN4/8/8/rK5rB1 0/0/0/0 r';
    const board = new ChaturajiBoard(fen);
    const res = board.makeUciMove('d4e6');
    expect(res.checkBonus).toBe(5);
    expect(board.points.r).toBe(5);
  });

  it('does NOT count standing unchanged threats toward double check', () => {
    // Red Rook on a7 is ALREADY attacking Blue King on c7.
    // Red Knight moves d4->e6, attacking Yellow King on g7 AND also c7 -> wait, e6 IS a new attacker on c7!
    // Instead: Red Knight moves f5->e7? No, let's move Red Rook on g1->g6 to attack Yellow King on g7 ONLY.
    // Blue King on c7 is already attacked by Red Rook on a7 (unchanged).
    const fen = '8/rR1bK3yK1/8/8/8/8/8/rK5rRgK 0/0/0/0 r';
    const board = new ChaturajiBoard(fen);
    const res = board.makeUciMove('g1g6');
    expect(res.checkBonus).toBe(0);
    expect(board.points.r).toBe(0);
  });

  it('counts 3rd-player discovered slider threats', () => {
    // Green Rook on a4, Red Knight on d4, Blue King on h4.
    // Red Knight moves d4->e6: attacks Yellow King on g7 AND unblocks Green Rook (a4) onto Blue King (h4)!
    const fen = '8/6yK1/8/8/gR2rN3bK/8/8/rK6gK 0/0/0/0 r';
    const board = new ChaturajiBoard(fen);
    const res = board.makeUciMove('d4e6');
    expect(res.checkBonus).toBe(1);
    expect(board.points.r).toBe(1);
  });
});

describe('ChaturajiBoard — Draw Rules', () => {
  it('triggers threefold repetition and splits dead king points among survivors', () => {
    // Red & Blue alive, 1 standing dead Yellow King (*yK) -> worth 3 pts -> floor(3/2) = 1 pt each + 2 survivor pts = +3 each
    const fen = '7*yK/8/8/8/8/8/8/rK6bK 0/0/0/0 r';
    const board = new ChaturajiBoard(fen);

    // Repeat starting position 2 more times (total 3 occurrences)
    for (let cycle = 0; cycle < 2; cycle++) {
      board.makeUciMove('a1a2');
      board.makeUciMove('h1h2');
      board.makeUciMove('a2a1');
      const last = board.makeUciMove('h2h1');
      if (cycle === 1) {
        expect(last.gameOver).toBe(true);
        expect(last.termination).toBe('threefold_repetition');
      }
    }

    expect(board.points.r).toBe(3);
    expect(board.points.b).toBe(3);
  });
});

describe('parseVpgn — Chess.com Chaturaji VPGN', () => {
  it('parses headers, SAN moves, clocks, disambiguation, and resign', () => {
    const sample = `[Site "https://www.chess.com/variants/game/115325555"]
[Date "2026.12.13"]
[Result "3-2-1-0"]
[Red "Articpolarbear"]
[RedElo "2858"]
[Blue "IHaveTheSauce"]
[BlueElo "2914"]
[Yellow "jahimess"]
[YellowElo "2399"]
[Green "zisal2029"]
[GreenElo "2363"]
[TimeControl "6+6"]
[Variant "Chaturaji"]

1. b3 {[%clk 0:00:10.524] [%ts 1476]}
1. c5 {[%clk 0:00:10.246] [%ts 3230]}
1. f6 {[%clk 0:00:09.517] [%ts 5713]}
1. f2 {[%clk 0:00:11.078] [%ts 6635]}
2. Bb2 {[%clk 0:00:15.442] [%ts 7767]}
2. R {[%clk 0:00:15.08] [%ts 8983]} 3-2-1-0`;

    const game = parseVpgn(sample);
    expect(game.players.r).toEqual({ name: 'Articpolarbear', elo: 2858 });
    expect(game.players.b).toEqual({ name: 'IHaveTheSauce', elo: 2914 });
    expect(game.timeControl).toBe('6+6');
    expect(game.moves.length).toBe(6);
    expect(game.moves[0].uci).toBe('b2b3');
    expect(game.moves[0].clockMs).toBe(10524);
    expect(game.moves[1].uci).toBe('b5c5');
    expect(game.moves[4].uci).toBe('c1b2');
    expect(game.moves[5].resign).toBe(true);
    expect(game.moves[5].seat).toBe('b');
  });
});
