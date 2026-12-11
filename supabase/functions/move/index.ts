import { corsHeaders, errorResponse, jsonResponse } from '../_shared/cors.ts';
import { authenticateRequest, createServiceClient } from '../_shared/auth.ts';
import { COLORS, ChaturajiBoard, Color, STARTING_FEN } from '../_shared/rules/index.ts';

function seatPlayerId(game: Record<string, unknown>, seat: Color): string {
  switch (seat) {
    case 'r': return String(game.red_id);
    case 'b': return String(game.blue_id);
    case 'y': return String(game.yellow_id);
    case 'g': return String(game.green_id);
  }
}

function clockColumn(seat: Color): string {
  switch (seat) {
    case 'r': return 'clock_r_ms';
    case 'b': return 'clock_b_ms';
    case 'y': return 'clock_y_ms';
    case 'g': return 'clock_g_ms';
  }
}

const CANONICAL_HOUSE_BOT_ID = '00000000-0000-4000-8000-000000000001';
const HOUSE_BOT_IDS = [
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000002',
  '00000000-0000-4000-8000-000000000003',
] as const;
const HOUSE_BOT_SET = new Set<string>(HOUSE_BOT_IDS);

function canonicalProfileId(id: string): string {
  return HOUSE_BOT_SET.has(id) ? CANONICAL_HOUSE_BOT_ID : id;
}

/**
 * 4-player pairwise Elo update based on final Chaturaji scores.
 * All house WASM bot seats share one canonical rating and skip self-vs-self pairs.
 */
async function updateRatingsForGame(
  admin: ReturnType<typeof createServiceClient>,
  playerIds: Record<Color, string>,
  points: Record<Color, number>,
  winners: Color[],
  rated: boolean
) {
  const canonicalIds: Record<Color, string> = {
    r: canonicalProfileId(playerIds.r),
    b: canonicalProfileId(playerIds.b),
    y: canonicalProfileId(playerIds.y),
    g: canonicalProfileId(playerIds.g),
  };

  const uniqueCanonical = Array.from(new Set(Object.values(canonicalIds)));
  const { data: profiles } = await admin
    .from('profiles')
    .select('id, rating, games_played, wins')
    .in('id', uniqueCanonical);

  if (!profiles || profiles.length === 0) return;

  const byId = new Map(profiles.map((p) => [p.id as string, p]));
  const deltaById = new Map<string, number>();
  const wonById = new Map<string, boolean>();
  for (const id of uniqueCanonical) {
    deltaById.set(id, 0);
    wonById.set(id, false);
  }

  for (const c of winners) {
    wonById.set(canonicalIds[c], true);
  }

  if (rated) {
    const K = 16;
    for (const a of COLORS) {
      const idA = canonicalIds[a];
      const pA = byId.get(idA);
      if (!pA) continue;
      let delta = 0;
      for (const b of COLORS) {
        if (a === b) continue;
        const idB = canonicalIds[b];
        if (idA === idB) continue; // Skip house-bot vs self-clone pairs
        const pB = byId.get(idB);
        if (!pB) continue;
        const expected = 1 / (1 + Math.pow(10, (pB.rating - pA.rating) / 400));
        const actual = points[a] > points[b] ? 1 : points[a] === points[b] ? 0.5 : 0;
        delta += K * (actual - expected);
      }
      deltaById.set(idA, (deltaById.get(idA) ?? 0) + delta);
    }
  }

  let newHouseBotRating: number | null = null;
  for (const id of uniqueCanonical) {
    const p = byId.get(id);
    if (!p) continue;
    const rawDelta = deltaById.get(id) ?? 0;
    const seatCount = COLORS.filter((c) => canonicalIds[c] === id).length;
    const normalizedDelta = seatCount > 1 ? rawDelta / seatCount : rawDelta;
    const nextRating = rated
      ? Math.max(100, (p.rating as number) + Math.round(normalizedDelta))
      : (p.rating as number);

    if (id === CANONICAL_HOUSE_BOT_ID) {
      newHouseBotRating = nextRating;
    }

    await admin
      .from('profiles')
      .update({
        rating: nextRating,
        games_played: (p.games_played as number) + 1,
        wins: (p.wins as number) + (wonById.get(id) ? 1 : 0),
      })
      .eq('id', id);
  }

  // Mirror unified rating onto secondary house bot seat profiles
  if (newHouseBotRating !== null) {
    await admin
      .from('profiles')
      .update({ rating: newHouseBotRating })
      .in('id', [HOUSE_BOT_IDS[1], HOUSE_BOT_IDS[2]]);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return errorResponse('Use POST with { game_id, uci }', 405);
  }

  try {
    const admin = createServiceClient();
    const auth = await authenticateRequest(req, admin);
    if (!auth) return errorResponse('Unauthorized', 401);

    const body = await req.json().catch(() => ({}));
    const gameId = String(body.game_id ?? '').trim();
    const rawUci = String(body.uci ?? '').trim().toLowerCase();

    if (!gameId || !rawUci) {
      return errorResponse('game_id and uci are required');
    }

    const { data: game, error: gameErr } = await admin
      .from('games')
      .select('*')
      .eq('id', gameId)
      .maybeSingle();

    if (gameErr || !game) return errorResponse('Game not found', 404);
    if (game.status !== 'active') return errorResponse('Game is already finished', 409);

    const turn = game.turn as Color;
    const expectedPlayerId = seatPlayerId(game, turn);
    const isClaimTimeout = rawUci === 'claim_timeout';
    const seatedIds = [
      String(game.red_id),
      String(game.blue_id),
      String(game.yellow_id),
      String(game.green_id),
    ];

    if (isClaimTimeout) {
      if (!seatedIds.includes(auth.userId) && String(game.host_id ?? '') !== auth.userId) {
        return errorResponse('Only players in this game can claim a timeout', 403);
      }
    } else if (expectedPlayerId !== auth.userId) {
      // Allow the game's host (or a seated human player) to submit moves for built-in house WASM bots
      const { data: turnProfile } = await admin
        .from('profiles')
        .select('is_house_bot')
        .eq('id', expectedPlayerId)
        .maybeSingle();

      const canDriveHouseBot =
        Boolean(turnProfile?.is_house_bot) &&
        (String(game.host_id ?? '') === auth.userId || seatedIds.includes(auth.userId));

      if (!canDriveHouseBot) {
        return errorResponse(`It is currently ${turn}'s turn`, 403);
      }
    }

    // Reconstruct full board state + repetition history from game_moves
    const { data: priorMoves, error: movesErr } = await admin
      .from('game_moves')
      .select('uci')
      .eq('game_id', gameId)
      .order('ply', { ascending: true });

    if (movesErr) return errorResponse(movesErr.message, 500);

    const board = new ChaturajiBoard(STARTING_FEN);
    for (const m of priorMoves ?? []) {
      board.makeUciMove(m.uci as string);
    }

    // Server-side clock deduction
    const now = Date.now();
    const lastMoveMs = new Date(game.last_move_at as string).getTime();
    const elapsedMs = game.ply === 0 ? 0 : Math.max(0, now - lastMoveMs);
    const currentClock = Number(game[clockColumn(turn)]);
    const remainingBeforeInc = currentClock - elapsedMs;

    let effectiveUci = rawUci;
    let clockAfterMs = Math.max(0, remainingBeforeInc);
    let timedOut = false;

    if (isClaimTimeout) {
      if (remainingBeforeInc > 0) {
        return errorResponse('Active player still has time remaining', 409);
      }
      effectiveUci = 'resign';
      clockAfterMs = 0;
      timedOut = true;
    } else if (remainingBeforeInc <= 0 && rawUci !== 'resign') {
      // Flagged on time -> auto-resign seat
      effectiveUci = 'resign';
      clockAfterMs = 0;
      timedOut = true;
    } else if (rawUci !== 'resign') {
      clockAfterMs = remainingBeforeInc + Number(game.increment_ms);
    }

    let result;
    try {
      result = board.makeUciMove(effectiveUci);
    } catch (moveErr) {
      return errorResponse(moveErr instanceof Error ? moveErr.message : 'Illegal move', 422);
    }

    const nextPly = Number(game.ply) + 1;
    const { error: insertMoveErr } = await admin.from('game_moves').insert({
      game_id: gameId,
      ply: nextPly,
      seat: turn,
      uci: result.uci,
      fen_after: result.fenAfter,
      capture_points: result.capturePoints,
      check_bonus: result.checkBonus,
      clock_after_ms: clockAfterMs,
    });

    if (insertMoveErr) {
      return errorResponse(`Move conflict: ${insertMoveErr.message}`, 409);
    }

    const winners = result.gameOver ? board.getWinners() : null;
    const updatePayload: Record<string, unknown> = {
      fen: result.fenAfter,
      turn: board.turn,
      ply: nextPly,
      half_move_clock: board.halfMoveClock,
      points_r: board.points.r,
      points_b: board.points.b,
      points_y: board.points.y,
      points_g: board.points.g,
      [clockColumn(turn)]: clockAfterMs,
      last_move_at: new Date(now).toISOString(),
      status: result.gameOver ? 'finished' : 'active',
      termination: result.termination,
      winners,
      ...(result.gameOver ? { finished_at: new Date(now).toISOString() } : {}),
    };

    const { data: updatedGame, error: updateErr } = await admin
      .from('games')
      .update(updatePayload)
      .eq('id', gameId)
      .select('*')
      .single();

    if (updateErr) return errorResponse(updateErr.message, 500);

    if (result.gameOver && winners) {
      await updateRatingsForGame(
        admin,
        {
          r: String(game.red_id),
          b: String(game.blue_id),
          y: String(game.yellow_id),
          g: String(game.green_id),
        },
        board.points,
        winners,
        Boolean(game.rated)
      );
    }

    return jsonResponse({
      move: result,
      timed_out: timedOut,
      game: updatedGame,
    });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : 'Internal error', 500);
  }
});
