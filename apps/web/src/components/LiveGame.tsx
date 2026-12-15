import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  COLORS,
  COLOR_NAMES,
  ChaturajiBoard,
  Color,
  STARTING_FEN,
  uciToMove,
} from '@chaturaji/rules';
import { Board } from './Board';
import { MoveList } from './MoveList';
import { callEdgeFunction, supabase } from '../lib/supabase';
import { useFlutterajiWasm } from '../lib/useFlutterajiWasm';

export interface GameRow {
  id: string;
  room_id: string | null;
  host_id?: string | null;
  status: 'active' | 'finished' | 'aborted';
  pool: string;
  rated: boolean;
  initial_time_ms: number;
  increment_ms: number;
  red_id: string;
  blue_id: string;
  yellow_id: string;
  green_id: string;
  fen: string;
  turn: Color;
  ply: number;
  half_move_clock: number;
  points_r: number;
  points_b: number;
  points_y: number;
  points_g: number;
  clock_r_ms: number;
  clock_b_ms: number;
  clock_y_ms: number;
  clock_g_ms: number;
  last_move_at: string;
  termination: string | null;
  winners: Color[] | null;
  created_at: string;
  finished_at: string | null;
}

interface GameMoveRow {
  id: number;
  game_id: string;
  ply: number;
  seat: Color;
  uci: string;
  fen_after: string;
  capture_points: number;
  check_bonus: number;
  clock_after_ms: number;
  created_at: string;
}

interface PlayerProfile {
  id: string;
  username: string;
  is_bot: boolean;
  is_house_bot?: boolean;
  engine_name: string | null;
  rating: number;
}

interface LiveGameProps {
  gameId: string;
  currentUserId: string | null;
  piecesFaceCenter?: boolean;
  onTogglePiecesFaceCenter?: () => void;
  onBack: () => void;
}

function formatClock(ms: number): string {
  const clamped = Math.max(0, ms);
  if (clamped < 10_000) {
    return `0:0${(clamped / 1000).toFixed(1)}`;
  }
  const totalSec = Math.ceil(clamped / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function seatPlayerId(game: GameRow, seat: Color): string {
  switch (seat) {
    case 'r': return game.red_id;
    case 'b': return game.blue_id;
    case 'y': return game.yellow_id;
    case 'g': return game.green_id;
  }
}

function seatClockMs(game: GameRow, seat: Color): number {
  switch (seat) {
    case 'r': return game.clock_r_ms;
    case 'b': return game.clock_b_ms;
    case 'y': return game.clock_y_ms;
    case 'g': return game.clock_g_ms;
  }
}

export const LiveGame: React.FC<LiveGameProps> = ({
  gameId,
  currentUserId,
  piecesFaceCenter = false,
  onTogglePiecesFaceCenter,
  onBack,
}) => {
  const [game, setGame] = useState<GameRow | null>(null);
  const [moves, setMoves] = useState<GameMoveRow[]>([]);
  const [profiles, setProfiles] = useState<Record<string, PlayerProfile>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [optimistic, setOptimistic] = useState<{
    board: ChaturajiBoard;
    lastMove: { from: number; to: number } | null;
  } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [orientation, setOrientation] = useState<Color>('r');
  const [userRotated, setUserRotated] = useState(false);
  const [viewPly, setViewPly] = useState<number | null>(null);
  const [botThinking, setBotThinking] = useState(false);
  const botTriggeredPlyRef = useRef<number>(-1);
  const timeoutClaimedPlyRef = useRef<number>(-1);

  const applyGameUpdate = (next: GameRow) => {
    setGame((prev) => {
      if (prev && (next.ply < prev.ply || (next.ply === prev.ply && prev.status === next.status))) {
        return prev;
      }
      return next;
    });
    setNowMs(Date.now());
  };

  const appendMoveUpdate = (incoming: GameMoveRow) => {
    setMoves((prev) =>
      prev.some((m) => m.ply === incoming.ply)
        ? prev
        : [...prev, incoming].sort((a, b) => a.ply - b.ply)
    );
  };
  useEffect(() => {
    const client = supabase;
    if (!client) return;

    let cancelled = false;

    const loadAll = async () => {
      setLoading(true);
      setError(null);

      const { data: gameData, error: gameErr } = await client
        .from('games')
        .select('*')
        .eq('id', gameId)
        .maybeSingle();

      if (cancelled) return;
      if (gameErr || !gameData) {
        setError(gameErr?.message ?? 'Game not found');
        setLoading(false);
        return;
      }

      const row = gameData as GameRow;
      setGame(row);

      const playerIds = Array.from(
        new Set([row.red_id, row.blue_id, row.yellow_id, row.green_id])
      );

      const [{ data: profileData }, { data: movesData }] = await Promise.all([
        client
          .from('profiles')
          .select('id, username, is_bot, is_house_bot, engine_name, rating')
          .in('id', playerIds),
        client
          .from('game_moves')
          .select('*')
          .eq('game_id', gameId)
          .order('ply', { ascending: true }),
      ]);

      if (cancelled) return;
      if (profileData) {
        const map: Record<string, PlayerProfile> = {};
        for (const p of profileData as PlayerProfile[]) {
          map[p.id] = p;
        }
        setProfiles(map);
      }
      if (movesData) {
        setMoves(movesData as GameMoveRow[]);
      }
      setLoading(false);
    };

    loadAll();

    const channel = client
      .channel(`game-${gameId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'games', filter: `id=eq.${gameId}` },
        (payload) => {
          applyGameUpdate(payload.new as GameRow);
        }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'game_moves', filter: `game_id=eq.${gameId}` },
        (payload) => {
          appendMoveUpdate(payload.new as GameMoveRow);
        }
      )
      .subscribe();

    return () => {
      cancelled = true;
      client.removeChannel(channel);
    };
  }, [gameId]);

  // Smooth ticking clock for the active player
  useEffect(() => {
    if (!game || game.status !== 'active' || game.ply === 0) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 200);
    return () => window.clearInterval(timer);
  }, [game?.status, game?.ply, game?.last_move_at]);

  const board = useMemo(() => {
    if (!game) return null;
    const b = new ChaturajiBoard(game.fen);
    b.ply = game.ply;
    b.halfMoveClock = game.half_move_clock;
    if (game.status !== 'active') {
      b.gameOver = true;
    }
    return b;
  }, [game]);

  const mySeat: Color | null = useMemo(() => {
    if (!game || !currentUserId) return null;
    for (const c of COLORS) {
      if (seatPlayerId(game, c) === currentUserId) return c;
    }
    return null;
  }, [game, currentUserId]);

  const hasHouseBots = useMemo(
    () => Object.values(profiles).some((p) => Boolean(p.is_house_bot)),
    [profiles]
  );

  const shouldDriveHouseBots = Boolean(
    game &&
      game.status === 'active' &&
      currentUserId &&
      hasHouseBots &&
      (game.host_id === currentUserId || (!game.host_id && mySeat !== null))
  );

  const wasmEngine = useFlutterajiWasm(shouldDriveHouseBots);

  const gameStatus = game?.status ?? null;
  const gamePly = game?.ply ?? -1;
  const gameTurn = game?.turn ?? null;
  const gameFen = game?.fen ?? '';
  const gameRowId = game?.id ?? '';

  // Automatically drive built-in house WASM bot seats on the host's browser
  useEffect(() => {
    if (!shouldDriveHouseBots || !gameRowId || gameStatus !== 'active' || !gameTurn) return;
    if (wasmEngine.status !== 'ready' || submitting) return;

    const turnPlayerId = seatPlayerId(game!, gameTurn);
    const turnProfile = profiles[turnPlayerId];
    if (!turnProfile?.is_house_bot) return;
    if (botTriggeredPlyRef.current === gamePly) return;

    botTriggeredPlyRef.current = gamePly;
    let cancelled = false;
    setBotThinking(true);

    const timer = window.setTimeout(async () => {
      try {
        const res = await wasmEngine.search(gameFen, 1000);
        if (cancelled) return;
        const moveRes = await callEdgeFunction<{
          game: GameRow;
          move?: {
            uci: string;
            mover: Color;
            capturePoints: number;
            checkBonus: number;
            fenAfter: string;
          };
        }>('move', {
          game_id: gameRowId,
          uci: res.uci,
        });
        if (!cancelled && moveRes.game) {
          if (moveRes.move) {
            appendMoveUpdate({
              id: -moveRes.game.ply,
              game_id: moveRes.game.id,
              ply: moveRes.game.ply,
              seat: moveRes.move.mover,
              uci: moveRes.move.uci,
              fen_after: moveRes.move.fenAfter,
              capture_points: moveRes.move.capturePoints,
              check_bonus: moveRes.move.checkBonus,
              clock_after_ms: seatClockMs(moveRes.game, moveRes.move.mover),
              created_at: moveRes.game.last_move_at,
            });
          }
          applyGameUpdate(moveRes.game);
        }
      } catch (err) {
        if (!cancelled) {
          botTriggeredPlyRef.current = -1;
          setError(err instanceof Error ? err.message : 'House bot move failed');
        }
      } finally {
        if (!cancelled) setBotThinking(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      setBotThinking(false);
    };
  }, [
    shouldDriveHouseBots,
    gameRowId,
    gameStatus,
    gamePly,
    gameTurn,
    gameFen,
    profiles,
    wasmEngine.status,
    wasmEngine.search,
    submitting,
  ]);

  // Automatically claim timeout when the active player's clock hits 0:00
  useEffect(() => {
    if (!game || game.status !== 'active' || game.ply === 0) return;
    if (!mySeat && game.host_id !== currentUserId) return;
    if (timeoutClaimedPlyRef.current === game.ply) return;

    const elapsed = Math.max(0, nowMs - new Date(game.last_move_at).getTime());
    const remaining = seatClockMs(game, game.turn) - elapsed;
    if (remaining > 0) return;

    timeoutClaimedPlyRef.current = game.ply;
    callEdgeFunction<{ game: GameRow }>('move', {
      game_id: game.id,
      uci: 'claim_timeout',
    })
      .then((res) => {
        if (res.game) {
          setGame(res.game);
          setNowMs(Date.now());
        }
      })
      .catch(() => {
        // Another client may have claimed it first, or server clock had slight skew
        timeoutClaimedPlyRef.current = -1;
      });
  }, [game, nowMs, mySeat, currentUserId]);
  // Auto-orient board to the player's own seat unless they manually rotated
  useEffect(() => {
    if (mySeat && !userRotated) {
      setOrientation(mySeat);
    }
  }, [mySeat, userRotated]);

  const rotateBoard = () => {
    setUserRotated(true);
    setOrientation((prev) => COLORS[(COLORS.indexOf(prev) + 1) % 4]);
  };

  const lastMove = useMemo(() => {
    if (moves.length === 0) return null;
    const latest = moves[moves.length - 1];
    if (latest.uci === 'resign') return null;
    try {
      const m = uciToMove(latest.uci);
      return m.resign ? null : { from: m.from, to: m.to };
    } catch {
      return null;
    }
  }, [moves]);

  // Reset replay cursor when switching games
  useEffect(() => {
    setViewPly(null);
  }, [gameId]);

  const totalPlies = moves.length;
  const isViewingHistory = viewPly !== null && viewPly < totalPlies;
  const effectivePly = isViewingHistory ? viewPly : totalPlies;

  const handleSelectPly = (ply: number) => {
    const clamped = Math.max(0, Math.min(totalPlies, ply));
    setViewPly(clamped >= totalPlies ? null : clamped);
  };

  // Keyboard navigation: Left / Right / Home / End
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleSelectPly(effectivePly - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleSelectPly(effectivePly + 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        handleSelectPly(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        handleSelectPly(totalPlies);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [effectivePly, totalPlies]);

  const displayBoard = useMemo(() => {
    if (!board) return null;
    if (!isViewingHistory) return optimistic?.board ?? board;
    if (effectivePly === 0) {
      const start = new ChaturajiBoard(STARTING_FEN);
      start.gameOver = true;
      return start;
    }
    const moveRow = moves[effectivePly - 1];
    if (!moveRow) return board;
    const hist = new ChaturajiBoard(moveRow.fen_after);
    hist.ply = moveRow.ply;
    hist.gameOver = true;
    return hist;
  }, [board, optimistic, isViewingHistory, effectivePly, moves]);

  const displayLastMove = useMemo(() => {
    if (!isViewingHistory) return optimistic ? optimistic.lastMove : lastMove;
    if (effectivePly === 0) return null;
    const moveRow = moves[effectivePly - 1];
    if (!moveRow || moveRow.uci === 'resign') return null;
    try {
      const m = uciToMove(moveRow.uci);
      return m.resign ? null : { from: m.from, to: m.to };
    } catch {
      return null;
    }
  }, [isViewingHistory, optimistic, lastMove, effectivePly, moves]);

  const handleSubmitMove = async (uci: string) => {
    if (!game || !board || submitting || game.status !== 'active') return;
    setError(null);
    setSubmitting(true);

    // Apply move optimistically so the piece never snaps back during the server round-trip
    try {
      const nextBoard = board.clone();
      const res = nextBoard.makeUciMove(uci);
      setOptimistic({
        board: nextBoard,
        lastMove: res.move.resign ? null : { from: res.move.from, to: res.move.to },
      });
    } catch {
      // Let server return authoritative error if local validation disagrees
    }

    try {
      const res = await callEdgeFunction<{
        game: GameRow;
        move?: {
          uci: string;
          mover: Color;
          capturePoints: number;
          checkBonus: number;
          fenAfter: string;
        };
      }>('move', {
        game_id: game.id,
        uci,
      });
      setOptimistic(null);
      if (res.game) {
        if (res.move) {
          appendMoveUpdate({
            id: -res.game.ply,
            game_id: res.game.id,
            ply: res.game.ply,
            seat: res.move.mover,
            uci: res.move.uci,
            fen_after: res.move.fenAfter,
            capture_points: res.move.capturePoints,
            check_bonus: res.move.checkBonus,
            clock_after_ms: seatClockMs(res.game, res.move.mover),
            created_at: res.game.last_move_at,
          });
        }
        applyGameUpdate(res.game);
      }
    } catch (err) {
      setOptimistic(null);
      setError(err instanceof Error ? err.message : 'Move rejected');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="card">
        <p className="muted">Loading live game…</p>
      </div>
    );
  }

  if (!game || !board || !displayBoard) {
    return (
      <div className="card">
        <p style={{ color: '#f87171' }}>{error ?? 'Could not load game.'}</p>
        <button className="btn" onClick={onBack}>
          ← Back to Lobby
        </button>
      </div>
    );
  }

  const isMyTurn = Boolean(
    mySeat &&
      game.status === 'active' &&
      game.turn === mySeat &&
      board.live[mySeat] &&
      !submitting
  );

  const elapsedActiveMs =
    game.status === 'active' && game.ply > 0
      ? Math.max(0, nowMs - new Date(game.last_move_at).getTime())
      : 0;

  return (
    <div>
      {error && (
        <div className="banner" style={{ borderColor: '#b91c1c', color: '#fca5a5' }}>
          {error}
        </div>
      )}

      <div className="arena-grid live-arena">
        {(() => {
          const oIdx = COLORS.indexOf(orientation);
          const topColors: Color[] = [COLORS[(oIdx + 1) % 4], COLORS[(oIdx + 2) % 4]];
          const bottomColors: Color[] = [COLORS[oIdx], COLORS[(oIdx + 3) % 4]];

          const renderLiveCard = (c: Color) => {
            const pid = seatPlayerId(game, c);
            const prof = profiles[pid];
            const isTurn = !isViewingHistory && game.status === 'active' && game.turn === c;
            const isAlive = displayBoard.live[c];
            const isWinner = !isViewingHistory && Boolean(game.winners?.includes(c));
            const baseClock = seatClockMs(game, c);
            const liveClock = isTurn ? Math.max(0, baseClock - elapsedActiveMs) : baseClock;

            return (
              <div
                key={c}
                className={[
                  'player-pill',
                  c,
                  isTurn ? 'active-turn' : '',
                  !isAlive ? 'eliminated' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <div style={{ minWidth: 0 }}>
                  <div className="row" style={{ gap: '0.3rem' }}>
                    <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {prof?.username ?? COLOR_NAMES[c]}
                    </strong>
                    {prof?.is_bot && <span className="badge">BOT</span>}
                  </div>
                  <div className="muted">
                    {COLOR_NAMES[c]} • {prof ? prof.rating : '—'}
                    {mySeat === c ? ' • You' : ''}
                    {!isAlive ? ' • Out' : ''}
                    {isWinner ? ' • Winner' : ''}
                  </div>
                </div>

                <div style={{ textAlign: 'right' }}>
                  <div className="score-big">{displayBoard.points[c]}</div>
                  <div className={`clock ${isTurn ? 'ticking' : ''} ${liveClock < 15_000 ? 'low' : ''}`}>
                    {formatClock(liveClock)}
                  </div>
                </div>
              </div>
            );
          };

          return (
            <div className="board-column">
              <div className="player-bar">{topColors.map(renderLiveCard)}</div>
              <Board
                board={displayBoard}
                interactive={Boolean(
                  !isViewingHistory && mySeat && game.status === 'active' && !submitting
                )}
                allowedColor={mySeat}
                orientation={orientation}
                piecesFaceCenter={piecesFaceCenter}
                lastMove={displayLastMove}
                onMove={handleSubmitMove}
              />
              <div className="player-bar">{bottomColors.map(renderLiveCard)}</div>
            </div>
          );
        })()}

        <div className="sandbox-sidebar">
          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: '0.65rem' }}>
              <div className="row" style={{ gap: '0.5rem' }}>
                <span className={`live-pill ${game.status === 'active' ? 'live' : ''}`}>
                  {game.status === 'active' ? '● LIVE' : 'Finished'}
                </span>
                <span className="muted">
                  {mySeat ? `Playing as ${COLOR_NAMES[mySeat]}` : 'Spectating'} •{' '}
                  {Math.round(game.initial_time_ms / 60000)}+{Math.round(game.increment_ms / 1000)} •{' '}
                  {game.rated ? 'Rated' : 'Casual'}
                </span>
              </div>
              {onTogglePiecesFaceCenter && (
                <label className="checkbox-row" style={{ fontSize: '0.82rem' }}>
                  <input
                    type="checkbox"
                    checked={piecesFaceCenter}
                    onChange={onTogglePiecesFaceCenter}
                  />
                  <span>Pieces face center</span>
                </label>
              )}
            </div>

            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div>
                <h2 style={{ margin: 0 }}>
                  {game.status === 'active'
                    ? isMyTurn
                      ? `Your Turn (${COLOR_NAMES[game.turn]})`
                      : botThinking
                        ? `🤖 ${profiles[seatPlayerId(game, game.turn)]?.username ?? COLOR_NAMES[game.turn]} thinking…`
                        : `Turn: ${COLOR_NAMES[game.turn]}`
                    : (() => {
                        const winList =
                          game.winners && game.winners.length > 0
                            ? game.winners
                            : board.getWinners();
                        const topPts = board.points[winList[0]];
                        const labels = winList.map((c) => {
                          const name = profiles[seatPlayerId(game, c)]?.username;
                          return name ? `${name} (${COLOR_NAMES[c]})` : COLOR_NAMES[c];
                        });
                        return winList.length === 1
                          ? `🏆 ${labels[0]} wins! (${topPts} pts)`
                          : `🏆 Tie: ${labels.join(' & ')} (${topPts} pts)`;
                      })()}
                </h2>
                {game.status !== 'active' && game.termination && (
                  <div className="muted" style={{ marginTop: '0.2rem' }}>
                    {game.termination.replace(/_/g, ' ')}
                  </div>
                )}
              </div>

              <div className="row">
                {mySeat && game.status === 'active' && board.live[mySeat] && (
                  <button
                    className="btn danger"
                    disabled={!isMyTurn}
                    title={isMyTurn ? 'Resign your seat' : 'You can resign on your turn'}
                    onClick={() => handleSubmitMove('resign')}
                  >
                    Resign
                  </button>
                )}
                <button className="btn" onClick={rotateBoard} title="Rotate board 90°">
                  ↺ Rotate ({COLOR_NAMES[orientation]})
                </button>
              </div>
            </div>
          </div>

          <div className="card moves-card" style={{ padding: '0.65rem' }}>
            <MoveList
              moves={moves.map((m) => ({
                ply: m.ply,
                seat: m.seat,
                uci: m.uci,
                capturePoints: m.capture_points,
                checkBonus: m.check_bonus,
              }))}
              selectedPly={effectivePly}
              onSelectPly={handleSelectPly}
              emptyMessage="Waiting for Red's opening move…"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
