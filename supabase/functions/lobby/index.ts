import { corsHeaders, errorResponse, jsonResponse } from '../_shared/cors.ts';
import { authenticateRequest, createServiceClient } from '../_shared/auth.ts';
import { COLORS, Color, STARTING_FEN } from '../_shared/rules/index.ts';

const SEAT_TIMEOUT_MS = 30_000;
const HOUSE_BOT_IDS = [
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000002',
  '00000000-0000-4000-8000-000000000003',
] as const;
const HOUSE_BOT_SET = new Set<string>(HOUSE_BOT_IDS);

function shufflePlayers(playerIds: string[]): [string, string, string, string] {
  const arr = [...playerIds];
  const rand = new Uint32Array(arr.length);
  crypto.getRandomValues(rand);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = rand[i] % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return [arr[0], arr[1], arr[2], arr[3]];
}

/**
 * Removes seated players from open rooms if they haven't sent a heartbeat within 30s,
 * and closes any open rooms that become empty (or reassigns host_id if needed).
 */
async function sweepStaleSeats(admin: ReturnType<typeof createServiceClient>): Promise<number> {
  const cutoffIso = new Date(Date.now() - SEAT_TIMEOUT_MS).toISOString();

  const { data: openRooms } = await admin
    .from('rooms')
    .select('id, host_id')
    .eq('status', 'open');

  if (!openRooms || openRooms.length === 0) return 0;

  const openRoomIds = openRooms.map((r) => r.id as string);
  const { data: removed } = await admin
    .from('room_seats')
    .delete()
    .in('room_id', openRoomIds)
    .lt('last_seen_at', cutoffIso)
    .select('room_id, player_id');

  if (!removed || removed.length === 0) return 0;

  const touchedRoomIds = Array.from(new Set(removed.map((r) => r.room_id as string)));
  const hostByRoom = new Map(openRooms.map((r) => [r.id as string, r.host_id as string]));

  for (const roomId of touchedRoomIds) {
    const { data: remaining } = await admin
      .from('room_seats')
      .select('player_id')
      .eq('room_id', roomId)
      .order('joined_at', { ascending: true });

    const humanRemaining = (remaining ?? []).filter((s) => !HOUSE_BOT_SET.has(s.player_id as string));

    if (humanRemaining.length === 0) {
      await admin.from('room_seats').delete().eq('room_id', roomId);
      await admin.from('rooms').update({ status: 'closed' }).eq('id', roomId);
    } else {
      const currentHost = hostByRoom.get(roomId);
      if (currentHost && !humanRemaining.some((s) => s.player_id === currentHost)) {
        await admin
          .from('rooms')
          .update({ host_id: humanRemaining[0].player_id })
          .eq('id', roomId);
      }
    }
  }

  return removed.length;
}

async function startGameForRoom(
  admin: ReturnType<typeof createServiceClient>,
  room: {
    id: string;
    host_id: string;
    pool: string;
    rated: boolean;
    initial_time_ms: number;
    increment_ms: number;
  },
  seats: Array<{ seat: Color; player_id: string }>
) {
  const uniquePlayers = Array.from(new Set(seats.map((s) => s.player_id)));
  if (uniquePlayers.length !== 4) {
    throw new Error('Room requires 4 seated players to start');
  }

  const [redId, blueId, yellowId, greenId] = shufflePlayers(uniquePlayers);

  const { data: game, error: gameErr } = await admin
    .from('games')
    .insert({
      room_id: room.id,
      host_id: room.host_id,
      status: 'active',
      pool: room.pool,
      rated: room.rated,
      initial_time_ms: room.initial_time_ms,
      increment_ms: room.increment_ms,
      red_id: redId,
      blue_id: blueId,
      yellow_id: yellowId,
      green_id: greenId,
      fen: STARTING_FEN,
      turn: 'r',
      ply: 0,
      half_move_clock: 0,
      points_r: 0,
      points_b: 0,
      points_y: 0,
      points_g: 0,
      clock_r_ms: room.initial_time_ms,
      clock_b_ms: room.initial_time_ms,
      clock_y_ms: room.initial_time_ms,
      clock_g_ms: room.initial_time_ms,
      last_move_at: new Date().toISOString(),
    })
    .select('*')
    .single();

  if (gameErr || !game) {
    throw new Error(gameErr?.message ?? 'Failed to create game');
  }

  await admin
    .from('rooms')
    .update({ status: 'in_game', game_id: game.id })
    .eq('id', room.id);

  return game;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return errorResponse(
      'Use POST with { action: "create" | "join" | "leave" | "start" | "heartbeat" | "sweep" }',
      405
    );
  }

  try {
    const admin = createServiceClient();
    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? '').toLowerCase();

    // Public sweep endpoint so any lobby viewer can expire disconnected seats (>30s)
    if (action === 'sweep') {
      const removed = await sweepStaleSeats(admin);
      return jsonResponse({ swept: removed });
    }

    const auth = await authenticateRequest(req, admin);
    if (!auth) return errorResponse('Unauthorized', 401);

    if (action === 'heartbeat') {
      const nowIso = new Date().toISOString();
      const roomId = typeof body.room_id === 'string' ? body.room_id.trim() : '';
      let query = admin
        .from('room_seats')
        .update({ last_seen_at: nowIso })
        .eq('player_id', auth.userId);
      if (roomId) {
        query = query.eq('room_id', roomId);
      }
      await query;

      // Also keep house bots alive in any open rooms hosted by this user
      const { data: hostedRooms } = await admin
        .from('rooms')
        .select('id')
        .eq('status', 'open')
        .eq('host_id', auth.userId);
      if (hostedRooms && hostedRooms.length > 0) {
        await admin
          .from('room_seats')
          .update({ last_seen_at: nowIso })
          .in('room_id', hostedRooms.map((r) => r.id))
          .in('player_id', [...HOUSE_BOT_IDS]);
      }

      const removed = await sweepStaleSeats(admin);
      return jsonResponse({ ok: true, swept: removed });
    }

    // Keep open rooms clean before any lobby mutation
    await sweepStaleSeats(admin);

    if (action === 'create') {
      const { count: openOwnedCount } = await admin
        .from('rooms')
        .select('id', { count: 'exact', head: true })
        .eq('host_id', auth.userId)
        .eq('status', 'open');

      if ((openOwnedCount ?? 0) >= 1) {
        return errorResponse(
          'You already have an open table. Leave or fill it before creating another.',
          429
        );
      }

      const name = String(body.name ?? `${auth.username}'s table`).trim().slice(0, 64);
      const pool = ['human', 'bot', 'mixed'].includes(body.pool) ? body.pool : 'mixed';
      const initialTimeMs = Math.max(10000, Math.min(3600000, Number(body.initial_time_ms ?? 180000)));
      const incrementMs = Math.max(0, Math.min(60000, Number(body.increment_ms ?? 2000)));
      const rated = body.rated !== false;

      if (pool === 'human' && auth.isBot) {
        return errorResponse('Bot accounts cannot create human-only rooms', 403);
      }
      if (pool === 'bot' && !auth.isBot) {
        return errorResponse('Human accounts cannot join bot-only rooms', 403);
      }

      const { data: room, error: roomErr } = await admin
        .from('rooms')
        .insert({
          name,
          host_id: auth.userId,
          status: 'open',
          pool,
          initial_time_ms: initialTimeMs,
          increment_ms: incrementMs,
          rated,
        })
        .select('*')
        .single();

      if (roomErr || !room) return errorResponse(roomErr?.message ?? 'Failed to create room', 500);

      const { error: seatErr } = await admin
        .from('room_seats')
        .insert({
          room_id: room.id,
          seat: 'r',
          player_id: auth.userId,
          last_seen_at: new Date().toISOString(),
        });

      if (seatErr) return errorResponse(seatErr.message, 500);

      return jsonResponse({ room, seat: 'r', player_id: auth.userId }, 201);
    }

    if (action === 'join') {
      const roomId = String(body.room_id ?? '').trim();
      const requestedSeat = body.seat as Color | undefined;
      if (!roomId) return errorResponse('room_id is required');

      const { data: room } = await admin
        .from('rooms')
        .select('*')
        .eq('id', roomId)
        .maybeSingle();

      if (!room) return errorResponse('Room not found', 404);
      if (room.status !== 'open') return errorResponse('Room is no longer open', 409);

      if (room.pool === 'human' && auth.isBot) {
        return errorResponse('Bots cannot join human-only rooms', 403);
      }
      if (room.pool === 'bot' && !auth.isBot) {
        return errorResponse('Humans cannot join bot-only rooms', 403);
      }

      const { data: existingSeats } = await admin
        .from('room_seats')
        .select('seat, player_id')
        .eq('room_id', roomId);

      const seats = (existingSeats ?? []) as Array<{ seat: Color; player_id: string }>;
      const alreadySeated = seats.find((s) => s.player_id === auth.userId);
      if (alreadySeated) {
        await admin
          .from('room_seats')
          .update({ last_seen_at: new Date().toISOString() })
          .eq('room_id', roomId)
          .eq('player_id', auth.userId);
        return jsonResponse({ room, seat: alreadySeated.seat, player_id: auth.userId, already_joined: true });
      }

      const taken = new Set(seats.map((s) => s.seat));
      const seatToTake =
        requestedSeat && COLORS.includes(requestedSeat) && !taken.has(requestedSeat)
          ? requestedSeat
          : COLORS.find((c) => !taken.has(c));

      if (!seatToTake) return errorResponse('Room is full', 409);

      const { error: insertErr } = await admin
        .from('room_seats')
        .insert({
          room_id: roomId,
          seat: seatToTake,
          player_id: auth.userId,
          last_seen_at: new Date().toISOString(),
        });

      if (insertErr) return errorResponse(insertErr.message, 409);

      const updatedSeats = [...seats, { seat: seatToTake, player_id: auth.userId }];
      let startedGame = null;
      let assignedSeat: Color = seatToTake;
      if (updatedSeats.length === 4) {
        startedGame = await startGameForRoom(admin, room, updatedSeats);
        if (startedGame.red_id === auth.userId) assignedSeat = 'r';
        else if (startedGame.blue_id === auth.userId) assignedSeat = 'b';
        else if (startedGame.yellow_id === auth.userId) assignedSeat = 'y';
        else if (startedGame.green_id === auth.userId) assignedSeat = 'g';
      }

      return jsonResponse({
        room: startedGame ? { ...room, status: 'in_game', game_id: startedGame.id } : room,
        seat: assignedSeat,
        player_id: auth.userId,
        game: startedGame,
      });
    }

    if (action === 'add_bot') {
      const roomId = String(body.room_id ?? '').trim();
      if (!roomId) return errorResponse('room_id is required');

      const { data: room } = await admin
        .from('rooms')
        .select('*')
        .eq('id', roomId)
        .maybeSingle();

      if (!room) return errorResponse('Room not found', 404);
      if (room.status !== 'open') return errorResponse('Room is no longer open', 409);
      if (room.host_id !== auth.userId) {
        return errorResponse('Only the table creator can add bots', 403);
      }
      if (room.pool === 'human') {
        return errorResponse('Cannot add bots to a Humans Only table', 403);
      }

      const { data: existingSeats } = await admin
        .from('room_seats')
        .select('seat, player_id')
        .eq('room_id', roomId);

      const seats = (existingSeats ?? []) as Array<{ seat: Color; player_id: string }>;
      const takenSeats = new Set(seats.map((s) => s.seat));
      const takenPlayers = new Set(seats.map((s) => s.player_id));

      const seatToTake = COLORS.find((c) => !takenSeats.has(c));
      if (!seatToTake) return errorResponse('Room is already full', 409);

      const botId = HOUSE_BOT_IDS.find((id) => !takenPlayers.has(id));
      if (!botId) return errorResponse('Maximum of 3 house bots already added', 409);

      const { error: insertErr } = await admin
        .from('room_seats')
        .insert({
          room_id: roomId,
          seat: seatToTake,
          player_id: botId,
          last_seen_at: new Date().toISOString(),
        });

      if (insertErr) return errorResponse(insertErr.message, 409);

      const updatedSeats = [...seats, { seat: seatToTake, player_id: botId }];
      let startedGame = null;
      if (updatedSeats.length === 4) {
        startedGame = await startGameForRoom(admin, room, updatedSeats);
      }

      return jsonResponse({
        room: startedGame ? { ...room, status: 'in_game', game_id: startedGame.id } : room,
        bot_id: botId,
        game: startedGame,
      });
    }

    if (action === 'leave') {
      const roomId = String(body.room_id ?? '').trim();
      if (!roomId) return errorResponse('room_id is required');

      const { data: room } = await admin
        .from('rooms')
        .select('*')
        .eq('id', roomId)
        .maybeSingle();

      if (!room) return errorResponse('Room not found', 404);
      if (room.status !== 'open') return errorResponse('Cannot leave a room already in game', 409);

      await admin
        .from('room_seats')
        .delete()
        .eq('room_id', roomId)
        .eq('player_id', auth.userId);

      const { data: remainingSeats } = await admin
        .from('room_seats')
        .select('player_id')
        .eq('room_id', roomId)
        .order('joined_at', { ascending: true });

      const humanRemaining = (remainingSeats ?? []).filter(
        (s) => !HOUSE_BOT_SET.has(s.player_id as string)
      );

      if (humanRemaining.length === 0) {
        await admin.from('room_seats').delete().eq('room_id', roomId);
        await admin.from('rooms').update({ status: 'closed' }).eq('id', roomId);
      } else if (room.host_id === auth.userId) {
        await admin
          .from('rooms')
          .update({ host_id: humanRemaining[0].player_id })
          .eq('id', roomId);
      }

      return jsonResponse({ left: true, room_id: roomId });
    }

    if (action === 'start') {
      const roomId = String(body.room_id ?? '').trim();
      if (!roomId) return errorResponse('room_id is required');

      const { data: room } = await admin
        .from('rooms')
        .select('*')
        .eq('id', roomId)
        .maybeSingle();

      if (!room) return errorResponse('Room not found', 404);
      if (room.status !== 'open') return errorResponse('Room already started or closed', 409);

      const { data: seats } = await admin
        .from('room_seats')
        .select('seat, player_id')
        .eq('room_id', roomId);

      const game = await startGameForRoom(
        admin,
        room,
        (seats ?? []) as Array<{ seat: Color; player_id: string }>
      );
      return jsonResponse({ game });
    }

    return errorResponse(`Unknown action "${action}"`);
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : 'Internal error', 500);
  }
});
