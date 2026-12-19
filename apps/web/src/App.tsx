import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  COLORS,
  COLOR_NAMES,
  ChaturajiBoard,
  Color,
  STARTING_FEN,
} from '@chaturaji/rules';
import { AnalyzeView } from './components/AnalyzeView';
import { AuthModal } from './components/AuthModal';
import { Board } from './components/Board';
import { BotGuide } from './components/BotGuide';
import { GlobalChat } from './components/GlobalChat';
import { GameRow, LiveGame } from './components/LiveGame';
import { MoveEntry, MoveList } from './components/MoveList';
import { RulesPage } from './components/RulesPage';
import { logSiteEvent, logVisitOnce } from './lib/analytics';
import {
  callEdgeFunction,
  fireEdgeFunctionKeepalive,
  isSupabaseConfigured,
  supabase,
} from './lib/supabase';
import { useFlutterajiWasm } from './lib/useFlutterajiWasm';

type Tab = 'sandbox' | 'lobby' | 'analyze' | 'leaderboard' | 'bots' | 'rules';

interface RoomSeatProfile {
  username: string;
  is_bot: boolean;
  rating: number;
}

interface RoomSeatRow {
  seat: Color;
  player_id: string;
  profiles?: RoomSeatProfile | RoomSeatProfile[] | null;
}

interface RoomRow {
  id: string;
  name: string;
  host_id: string;
  pool: string;
  status: string;
  initial_time_ms: number;
  increment_ms: number;
  rated: boolean;
  game_id: string | null;
  room_seats?: RoomSeatRow[];
}

interface LeaderboardRow {
  id: string;
  username: string;
  is_bot: boolean;
  engine_name: string | null;
  rating: number;
  games_played: number;
  wins: number;
  global_rank: number;
}

interface UserProfile {
  id: string;
  username: string;
  is_bot: boolean;
  engine_name: string | null;
  rating: number;
}

interface OnlineUser {
  id: string;
  username: string;
  is_bot: boolean;
  rating: number;
}

interface SandboxMoveEntry extends MoveEntry {
  fenAfter: string;
  lastMove: { from: number; to: number } | null;
}

function getInitialGameIdFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  return params.get('game');
}

export const App: React.FC = () => {
  const initialGameId = useMemo(() => getInitialGameIdFromUrl(), []);
  const [tab, setTab] = useState<Tab>(initialGameId ? 'lobby' : 'sandbox');
  const [activeGameId, setActiveGameId] = useState<string | null>(initialGameId);
  const [userId, setUserId] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authModalMode, setAuthModalMode] = useState<'signin' | 'register' | null>(null);
  const accessTokenRef = useRef<string | null>(null);
  const seatedOpenRoomIdsRef = useRef<string[]>([]);
  const [piecesFaceCenter, setPiecesFaceCenter] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('chaturaji.piecesFaceCenter') === 'true';
    } catch {
      return false;
    }
  });

  const togglePiecesFaceCenter = () => {
    setPiecesFaceCenter((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('chaturaji.piecesFaceCenter', String(next));
      } catch {
        // Ignore storage restrictions
      }
      return next;
    });
  };

  // Local Sandbox / Play vs WASM Bot board state
  const [sandboxBoard, setSandboxBoard] = useState<ChaturajiBoard>(() => new ChaturajiBoard(STARTING_FEN));
  const [sandboxLog, setSandboxLog] = useState<SandboxMoveEntry[]>([]);
  const [sandboxLastMove, setSandboxLastMove] = useState<{ from: number; to: number } | null>(null);
  const [sandboxViewPly, setSandboxViewPly] = useState<number | null>(null);
  const [seatControl, setSeatControl] = useState<Record<Color, 'human' | 'bot'>>({
    r: 'human',
    b: 'human',
    y: 'human',
    g: 'human',
  });
  const [botSims, setBotSims] = useState<number>(1000);
  const [botThinking, setBotThinking] = useState(false);
  const [lastBotInfo, setLastBotInfo] = useState<string | null>(null);
  const [sandboxOrientation, setSandboxOrientation] = useState<Color>('r');

  const rotateSandboxBoard = () => {
    setSandboxOrientation((prev) => COLORS[(COLORS.indexOf(prev) + 1) % 4]);
  };

  const anyBotSeat = useMemo(
    () => COLORS.some((c) => seatControl[c] === 'bot'),
    [seatControl]
  );

  // Log anonymous visit once per browser session
  useEffect(() => {
    logVisitOnce();
  }, []);
  const wasmEngine = useFlutterajiWasm(anyBotSeat);

  // Supabase Lobby, Live Games & Leaderboard state
  const [rooms, setRooms] = useState<RoomRow[]>([]);
  const [liveGames, setLiveGames] = useState<GameRow[]>([]);
  const [gameProfiles, setGameProfiles] = useState<Record<string, { username: string; is_bot: boolean }>>({});
  const [leaders, setLeaders] = useState<LeaderboardRow[]>([]);
  const [presenceUsers, setPresenceUsers] = useState<OnlineUser[]>([]);
  const [onlineBots, setOnlineBots] = useState<OnlineUser[]>([]);

  const onlineUsers = useMemo(() => {
    const map = new Map<string, OnlineUser>();
    for (const u of presenceUsers) map.set(u.id, u);
    for (const b of onlineBots) map.set(b.id, b);
    return Array.from(map.values()).sort((a, b) => a.username.localeCompare(b.username));
  }, [presenceUsers, onlineBots]);
  const [newRoomName, setNewRoomName] = useState('Open 4P Table');
  const [newRoomPool, setNewRoomPool] = useState<'mixed' | 'human' | 'bot'>('mixed');
  const [lobbyMsg, setLobbyMsg] = useState<string | null>(null);

  const openGame = (gameId: string) => {
    setActiveGameId(gameId);
    setTab('lobby');
    const url = new URL(window.location.href);
    url.searchParams.set('game', gameId);
    window.history.replaceState({}, '', url.toString());
  };

  const closeGame = () => {
    setActiveGameId(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('game');
    window.history.replaceState({}, '', url.toString());
  };

  const leaveAllSeatedOpenRooms = useCallback((useKeepalive: boolean) => {
    const ids = seatedOpenRoomIdsRef.current;
    if (ids.length === 0) return;
    seatedOpenRoomIdsRef.current = [];
    for (const roomId of ids) {
      if (useKeepalive) {
        fireEdgeFunctionKeepalive('lobby', { action: 'leave', room_id: roomId }, accessTokenRef.current);
      } else {
        callEdgeFunction('lobby', { action: 'leave', room_id: roomId }).catch(() => {
          // Best-effort cleanup
        });
      }
    }
  }, []);

  const switchTab = (next: Tab) => {
    if (tab === 'lobby' && next !== 'lobby') {
      leaveAllSeatedOpenRooms(false);
    }
    if (activeGameId) closeGame();
    setTab(next);
  };

  const loadProfile = async (uid: string | null) => {
    if (!supabase || !uid) {
      setProfile(null);
      return;
    }
    const { data } = await supabase
      .from('profiles')
      .select('id, username, is_bot, engine_name, rating')
      .eq('id', uid)
      .maybeSingle();
    if (data) setProfile(data as UserProfile);
  };

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => {
      const uid = data.session?.user.id ?? null;
      accessTokenRef.current = data.session?.access_token ?? null;
      setUserId(uid);
      loadProfile(uid);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      const uid = session?.user.id ?? null;
      accessTokenRef.current = session?.access_token ?? null;
      setUserId(uid);
      loadProfile(uid);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  // Track which open rooms the current user is seated in, and auto-leave on page close/refresh
  useEffect(() => {
    if (!userId) {
      seatedOpenRoomIdsRef.current = [];
      return;
    }
    seatedOpenRoomIdsRef.current = rooms
      .filter(
        (r) =>
          r.status === 'open' &&
          r.room_seats?.some((s) => s.player_id === userId)
      )
      .map((r) => r.id);
  }, [rooms, userId]);

  useEffect(() => {
    const handlePageExit = () => {
      leaveAllSeatedOpenRooms(true);
    };
    window.addEventListener('pagehide', handlePageExit);
    window.addEventListener('beforeunload', handlePageExit);
    return () => {
      window.removeEventListener('pagehide', handlePageExit);
      window.removeEventListener('beforeunload', handlePageExit);
    };
  }, [leaveAllSeatedOpenRooms]);

  useEffect(() => {
    const client = supabase;
    if (!client || tab !== 'lobby' || activeGameId) return;

    const fetchLobby = async () => {
      const [{ data: roomData }, { data: gameData }] = await Promise.all([
        client
          .from('rooms')
          .select(
            'id, name, host_id, pool, status, initial_time_ms, increment_ms, rated, game_id, room_seats(seat, player_id, profiles(username, is_bot, rating))'
          )
          .in('status', ['open', 'in_game'])
          .order('created_at', { ascending: false })
          .limit(20),
        client
          .from('games')
          .select('*')
          .in('status', ['active', 'finished'])
          .order('created_at', { ascending: false })
          .limit(20),
      ]);

      if (roomData) {
        const list = roomData as unknown as RoomRow[];
        // Only auto-open if the user was actively waiting in this room while it was 'open'
        if (userId && seatedOpenRoomIdsRef.current.length > 0) {
          const waitingIds = new Set(seatedOpenRoomIdsRef.current);
          const startedMyRoom = list.find(
            (r) =>
              r.status === 'in_game' &&
              r.game_id &&
              waitingIds.has(r.id) &&
              r.room_seats?.some((s) => s.player_id === userId)
          );
          if (startedMyRoom?.game_id) {
            seatedOpenRoomIdsRef.current = [];
            openGame(startedMyRoom.game_id);
          }
        }
        setRooms(list);
      }
      if (gameData) {
        const gamesList = gameData as GameRow[];
        setLiveGames(gamesList);
        const ids = Array.from(
          new Set(
            gamesList.flatMap((g) => [g.red_id, g.blue_id, g.yellow_id, g.green_id])
          )
        );
        if (ids.length > 0) {
          const { data: profData } = await client
            .from('profiles')
            .select('id, username, is_bot')
            .in('id', ids);
          if (profData) {
            const map: Record<string, { username: string; is_bot: boolean }> = {};
            for (const p of profData as Array<{ id: string; username: string; is_bot: boolean }>) {
              map[p.id] = { username: p.username, is_bot: p.is_bot };
            }
            setGameProfiles(map);
          }
        }
      }
    };

    fetchLobby();

    // Sweep stale disconnected seats on entering Lobby and periodically while open rooms exist
    callEdgeFunction('lobby', { action: 'sweep' }).catch(() => {});
    const lobbyTick = window.setInterval(() => {
      if (seatedOpenRoomIdsRef.current.length > 0 && accessTokenRef.current) {
        callEdgeFunction('lobby', { action: 'heartbeat' }).catch(() => {});
      } else {
        callEdgeFunction('lobby', { action: 'sweep' }).catch(() => {});
      }
    }, 12_000);

    const channel = client
      .channel('lobby-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms' }, fetchLobby)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'room_seats' }, fetchLobby)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'games' }, fetchLobby)
      .subscribe();

    return () => {
      window.clearInterval(lobbyTick);
      client.removeChannel(channel);
    };
  }, [tab, activeGameId, userId]);

  useEffect(() => {
    const client = supabase;
    if (!client) return;

    const channel = client.channel('arena-presence', {
      config: {
        presence: {
          key: profile?.id ?? `viewer-${Math.random().toString(36).slice(2, 10)}`,
        },
      },
    });

    const syncOnline = () => {
      const state = channel.presenceState<OnlineUser>();
      const seen = new Map<string, OnlineUser>();
      for (const metas of Object.values(state)) {
        for (const m of metas) {
          if (m && m.id && m.username) {
            seen.set(m.id, {
              id: m.id,
              username: m.username,
              is_bot: Boolean(m.is_bot),
              rating: Number(m.rating ?? 1500),
            });
          }
        }
      }
      const list = Array.from(seen.values()).sort((a, b) =>
        a.username.localeCompare(b.username)
      );
      setPresenceUsers(list);
    };

    channel
      .on('presence', { event: 'sync' }, syncOnline)
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED' && profile) {
          await channel.track({
            id: profile.id,
            username: profile.username,
            is_bot: profile.is_bot,
            rating: profile.rating,
          });
        }
      });

    return () => {
      client.removeChannel(channel);
    };
  }, [profile]);

  // Poll active external HTTP bots (seen within the last 45s) while viewing the Lobby
  useEffect(() => {
    const client = supabase;
    if (!client || tab !== 'lobby' || activeGameId) return;

    const fetchActiveBots = async () => {
      const cutoffIso = new Date(Date.now() - 45_000).toISOString();
      const { data } = await client
        .from('profiles')
        .select('id, username, is_bot, rating')
        .eq('is_bot', true)
        .eq('is_house_bot', false)
        .gte('last_seen_at', cutoffIso);
      if (data) {
        setOnlineBots(data as OnlineUser[]);
      }
    };

    fetchActiveBots();
    const timer = window.setInterval(fetchActiveBots, 12_000);
    return () => window.clearInterval(timer);
  }, [tab, activeGameId]);

  useEffect(() => {
    if (!supabase || tab !== 'leaderboard') return;
    supabase
      .from('leaderboard')
      .select('*')
      .limit(50)
      .then(({ data }) => {
        if (data) setLeaders(data as LeaderboardRow[]);
      });
  }, [tab]);

  const signOut = async () => {
    if (!supabase) return;
    leaveAllSeatedOpenRooms(false);
    await supabase.auth.signOut();
    accessTokenRef.current = null;
    setProfile(null);
  };

  const handleSandboxMove = (uci: string) => {
    const isFirstMove = sandboxLog.length === 0;
    const next = sandboxBoard.clone();
    const res = next.makeUciMove(uci);
    const moveCoords = res.move.resign ? null : { from: res.move.from, to: res.move.to };
    setSandboxBoard(next);
    setSandboxLastMove(moveCoords);
    setSandboxViewPly(null);
    setSandboxLog((prev) => [
      ...prev,
      {
        ply: next.ply,
        seat: res.mover,
        uci: res.uci,
        capturePoints: res.capturePoints,
        checkBonus: res.checkBonus,
        fenAfter: next.toFen(),
        lastMove: moveCoords,
      },
    ]);
    if (isFirstMove) {
      const botCount = COLORS.filter((c) => seatControl[c] === 'bot').length;
      const mode =
        botCount === 0
          ? '4humans'
          : botCount === 4
            ? '4bots'
            : botCount === 3
              ? 'vs_3bots'
              : `custom_${botCount}bots`;
      logSiteEvent('sandbox_game', mode);
    }
  };

  const resetSandbox = () => {
    setSeatControl({ r: 'human', b: 'human', y: 'human', g: 'human' });
    setSandboxBoard(new ChaturajiBoard(STARTING_FEN));
    setSandboxLog([]);
    setSandboxLastMove(null);
    setSandboxViewPly(null);
    setLastBotInfo(null);
  };

  const isViewingSandboxHistory =
    sandboxViewPly !== null && sandboxViewPly < sandboxLog.length;
  const effectiveSandboxPly =
    sandboxViewPly === null
      ? sandboxLog.length
      : Math.min(sandboxViewPly, sandboxLog.length);

  const sandboxDisplayBoard = useMemo(() => {
    if (!isViewingSandboxHistory) return sandboxBoard;
    if (effectiveSandboxPly === 0) return new ChaturajiBoard(STARTING_FEN);
    const entry = sandboxLog[effectiveSandboxPly - 1];
    return entry ? new ChaturajiBoard(entry.fenAfter) : sandboxBoard;
  }, [isViewingSandboxHistory, effectiveSandboxPly, sandboxLog, sandboxBoard]);

  const sandboxDisplayLastMove = useMemo(() => {
    if (!isViewingSandboxHistory) return sandboxLastMove;
    if (effectiveSandboxPly === 0) return null;
    return sandboxLog[effectiveSandboxPly - 1]?.lastMove ?? null;
  }, [isViewingSandboxHistory, effectiveSandboxPly, sandboxLog, sandboxLastMove]);

  const handleSelectSandboxPly = useCallback(
    (ply: number) => {
      const clamped = Math.max(0, Math.min(ply, sandboxLog.length));
      setSandboxViewPly(clamped >= sandboxLog.length ? null : clamped);
    },
    [sandboxLog.length]
  );

  // Keyboard scrubbing in Sandbox (Left / Right / Home / End)
  useEffect(() => {
    if (tab !== 'sandbox' || activeGameId || sandboxLog.length === 0) return;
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
        handleSelectSandboxPly(effectiveSandboxPly - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleSelectSandboxPly(effectiveSandboxPly + 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        handleSelectSandboxPly(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        handleSelectSandboxPly(sandboxLog.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tab, activeGameId, sandboxLog.length, effectiveSandboxPly, handleSelectSandboxPly]);

  // Trigger WASM Flutteraji bot whenever it is a bot seat's turn in Sandbox/Play
  useEffect(() => {
    if (tab !== 'sandbox' || activeGameId) return;
    if (isViewingSandboxHistory) return;
    if (sandboxBoard.gameOver) return;
    if (seatControl[sandboxBoard.turn] !== 'bot') return;
    if (wasmEngine.status !== 'ready') return;

    let cancelled = false;
    setBotThinking(true);
    const fen = sandboxBoard.toFen();
    const turnColor = sandboxBoard.turn;

    const timer = window.setTimeout(async () => {
      try {
        const res = await wasmEngine.search(fen, botSims);
        if (cancelled) return;
        const evalStr = res.evals.map((q) => q.toFixed(2)).join('/');
        setLastBotInfo(
          `${COLOR_NAMES[turnColor]} played ${res.uci} (${botSims} sims in ${res.ms}ms, Q=${evalStr})`
        );
        handleSandboxMove(res.uci);
      } catch (err) {
        if (!cancelled) {
          setLastBotInfo(err instanceof Error ? err.message : 'WASM search error');
        }
      } finally {
        if (!cancelled) setBotThinking(false);
      }
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      setBotThinking(false);
    };
  }, [
    tab,
    activeGameId,
    isViewingSandboxHistory,
    sandboxBoard,
    seatControl,
    wasmEngine.status,
    wasmEngine.search,
    botSims,
  ]);

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setLobbyMsg(null);
    try {
      const res = await callEdgeFunction<{ room: RoomRow }>('lobby', {
        action: 'create',
        name: newRoomName,
        pool: newRoomPool,
        initial_time_ms: 180000,
        increment_ms: 2000,
      });
      setLobbyMsg(`Created room "${res.room.name}" — waiting for 3 more players.`);
    } catch (err) {
      setLobbyMsg(err instanceof Error ? err.message : 'Failed to create room');
    }
  };

  const handleJoinRoom = async (roomId: string) => {
    setLobbyMsg(null);
    try {
      const res = await callEdgeFunction<{ seat: Color; game: { id: string } | null }>('lobby', {
        action: 'join',
        room_id: roomId,
      });
      if (res.game?.id) {
        openGame(res.game.id);
      } else {
        setLobbyMsg(`Seated as ${COLOR_NAMES[res.seat]}. Waiting for remaining seats…`);
      }
    } catch (err) {
      setLobbyMsg(err instanceof Error ? err.message : 'Failed to join room');
    }
  };

  const winners = useMemo(() => sandboxBoard.getWinners(), [sandboxBoard]);

  const handleLeaveRoom = async (roomId: string) => {
    setLobbyMsg(null);
    try {
      await callEdgeFunction('lobby', {
        action: 'leave',
        room_id: roomId,
      });
      setLobbyMsg('Left table.');
    } catch (err) {
      setLobbyMsg(err instanceof Error ? err.message : 'Failed to leave room');
    }
  };

  const handleAddBot = async (roomId: string) => {
    setLobbyMsg(null);
    try {
      const res = await callEdgeFunction<{ game: { id: string } | null }>('lobby', {
        action: 'add_bot',
        room_id: roomId,
      });
      if (res.game?.id) {
        openGame(res.game.id);
      } else {
        setLobbyMsg('Added Flutteraji WASM bot to table.');
      }
    } catch (err) {
      setLobbyMsg(err instanceof Error ? err.message : 'Failed to add bot');
    }
  };

  return (
    <>
      <header className="topbar">
        <div className="brand">
          <img
            src={`${import.meta.env.BASE_URL}logo.png`}
            alt=""
            width={42}
            height={42}
            style={{ display: 'block' }}
          />
          <span>chaturaji.net</span>
          <span className="beta-badge" title="chaturaji.net is currently in beta">
            BETA
          </span>
        </div>

        <nav className="nav">
          <button
            className={tab === 'sandbox' && !activeGameId ? 'active' : ''}
            onClick={() => switchTab('sandbox')}
          >
            Sandbox
          </button>
          <button
            className={tab === 'lobby' ? 'active' : ''}
            onClick={() => switchTab('lobby')}
          >
            Lobby
          </button>
          <button
            className={tab === 'analyze' && !activeGameId ? 'active' : ''}
            onClick={() => switchTab('analyze')}
          >
            Analyze
          </button>
          <button
            className={tab === 'leaderboard' && !activeGameId ? 'active' : ''}
            onClick={() => switchTab('leaderboard')}
          >
            Leaderboard
          </button>
          <button
            className={tab === 'bots' && !activeGameId ? 'active' : ''}
            onClick={() => switchTab('bots')}
          >
            Bot API
          </button>
          <button
            className={tab === 'rules' && !activeGameId ? 'active' : ''}
            onClick={() => switchTab('rules')}
          >
            Rules
          </button>
        </nav>

        <div className="row">
          {isSupabaseConfigured ? (
            userId ? (
              <>
                <span className="row" style={{ gap: '0.35rem' }}>
                  <strong>{profile?.username ?? userId.slice(0, 8)}</strong>
                  {profile?.is_bot && <span className="badge">BOT</span>}
                  {profile && <span className="muted">({profile.rating})</span>}
                </span>
                <button className="btn" onClick={signOut}>
                  Sign out
                </button>
              </>
            ) : (
              <>
                <button className="btn" onClick={() => setAuthModalMode('signin')}>
                  Sign In
                </button>
                <button className="btn primary" onClick={() => setAuthModalMode('register')}>
                  Register
                </button>
              </>
            )
          ) : (
            <span className="muted">Local Sandbox Mode</span>
          )}
          <a
            className="icon-link"
            href="https://github.com/Foobork/chaturaji-net"
            target="_blank"
            rel="noopener noreferrer"
            title="View source on GitHub"
            aria-label="View source on GitHub"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
              <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.17 1.18a10.9 10.9 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.62 1.58.23 2.75.11 3.04.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.14 0 1.55-.01 2.8-.01 3.18 0 .31.21.67.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
            </svg>
          </a>
        </div>
      </header>

      {authModalMode && (
        <AuthModal
          mode={authModalMode}
          onSwitchMode={setAuthModalMode}
          onClose={() => setAuthModalMode(null)}
          onSuccess={() => loadProfile(userId)}
        />
      )}

      <main className="container">
        {!isSupabaseConfigured && (
          <div className="banner">
            Running in <strong>Local Sandbox Mode</strong> — the 4-player Chaturaji board and rules
            referee work locally right now. To enable online rooms, leaderboards, and Bot API tokens,
            copy <code>apps/web/.env.example</code> to <code>apps/web/.env.local</code> with your
            Supabase project URL &amp; anon key.
          </div>
        )}

        {activeGameId ? (
          <LiveGame
            gameId={activeGameId}
            currentUserId={userId}
            piecesFaceCenter={piecesFaceCenter}
            onTogglePiecesFaceCenter={togglePiecesFaceCenter}
            onBack={closeGame}
          />
        ) : (
          <>
            {tab === 'sandbox' && (() => {
              const oIdx = COLORS.indexOf(sandboxOrientation);
              const topColors: Color[] = [COLORS[(oIdx + 1) % 4], COLORS[(oIdx + 2) % 4]];
              const bottomColors: Color[] = [COLORS[oIdx], COLORS[(oIdx + 3) % 4]];
              const renderSandboxCard = (c: Color) => (
                <div
                  key={c}
                  className={[
                    'player-pill',
                    c,
                    !isViewingSandboxHistory && !sandboxBoard.gameOver && sandboxBoard.turn === c
                      ? 'active-turn'
                      : '',
                    !sandboxDisplayBoard.live[c] ? 'eliminated' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <div style={{ minWidth: 0 }}>
                    <div className="row" style={{ gap: '0.35rem' }}>
                      <strong>{COLOR_NAMES[c]}</strong>
                      <button
                        className="btn"
                        style={{ padding: '0.1rem 0.4rem', fontSize: '0.72rem' }}
                        onClick={() =>
                          setSeatControl((prev) => ({
                            ...prev,
                            [c]: prev[c] === 'human' ? 'bot' : 'human',
                          }))
                        }
                      >
                        {seatControl[c] === 'bot' ? '🤖 Bot' : 'Human'}
                      </button>
                    </div>
                    <div className="muted">
                      {sandboxDisplayBoard.live[c] ? 'Active' : 'Eliminated'}
                      {!isViewingSandboxHistory && sandboxBoard.gameOver && winners.includes(c)
                        ? ' • Winner'
                        : ''}
                    </div>
                  </div>
                  <div className="score-big">{sandboxDisplayBoard.points[c]}</div>
                </div>
              );

              return (
                <div className="arena-grid">
                  <div className="board-column">
                    <div className="player-bar">{topColors.map(renderSandboxCard)}</div>
                    <Board
                      board={sandboxDisplayBoard}
                      interactive={!isViewingSandboxHistory && seatControl[sandboxBoard.turn] === 'human'}
                      orientation={sandboxOrientation}
                      piecesFaceCenter={piecesFaceCenter}
                      lastMove={sandboxDisplayLastMove}
                      onMove={handleSandboxMove}
                    />
                    <div className="player-bar">{bottomColors.map(renderSandboxCard)}</div>
                  </div>

                  <div className="sandbox-sidebar">
                    <div className="card">
                      <div className="row" style={{ justifyContent: 'space-between', marginBottom: '0.75rem' }}>
                        <div>
                          <h2 style={{ margin: 0 }}>
                            {sandboxBoard.gameOver
                              ? winners.length === 1
                                ? `🏆 ${COLOR_NAMES[winners[0]]} wins! (${sandboxBoard.points[winners[0]]} pts)`
                                : `🏆 Tie: ${winners.map((c) => COLOR_NAMES[c]).join(' & ')} (${sandboxBoard.points[winners[0]]} pts)`
                              : botThinking
                                ? `${COLOR_NAMES[sandboxBoard.turn]} (Bot) thinking…`
                                : `Turn: ${COLOR_NAMES[sandboxBoard.turn]}`}
                          </h2>
                          {sandboxBoard.gameOver && sandboxBoard.termination && (
                            <div className="muted" style={{ marginTop: '0.2rem' }}>
                              {sandboxBoard.termination.replace(/_/g, ' ')}
                            </div>
                          )}
                        </div>
                        <div className="row">
                          {!isViewingSandboxHistory &&
                            !sandboxBoard.gameOver &&
                            seatControl[sandboxBoard.turn] === 'human' && (
                            <button
                              className="btn danger"
                              onClick={() => handleSandboxMove('resign')}
                            >
                              Resign {COLOR_NAMES[sandboxBoard.turn]}
                            </button>
                          )}
                          <button className="btn" onClick={rotateSandboxBoard} title="Rotate board 90°">
                            ↺ Rotate ({COLOR_NAMES[sandboxOrientation]})
                          </button>
                          <button className="btn" onClick={resetSandbox}>
                            Reset
                          </button>
                        </div>
                      </div>

                      <div className="row" style={{ justifyContent: 'space-between' }}>
                        <div className="row">
                          <button
                            className="btn"
                            onClick={() => setSeatControl({ r: 'human', b: 'bot', y: 'bot', g: 'bot' })}
                          >
                            Play vs 3 Bots
                          </button>
                          <button
                            className="btn"
                            onClick={() => setSeatControl({ r: 'bot', b: 'bot', y: 'bot', g: 'bot' })}
                          >
                            4-Bot Battle
                          </button>
                          <button
                            className="btn"
                            onClick={() => setSeatControl({ r: 'human', b: 'human', y: 'human', g: 'human' })}
                          >
                            4 Humans
                          </button>
                        </div>
                        <div className="row">
                          <label className="checkbox-row" style={{ fontSize: '0.84rem' }}>
                            <input
                              type="checkbox"
                              checked={piecesFaceCenter}
                              onChange={togglePiecesFaceCenter}
                            />
                            <span>Pieces face center</span>
                          </label>
                          <select
                            value={botSims}
                            onChange={(e) => setBotSims(Number(e.target.value))}
                            title="Flutteraji MCTS simulations per move"
                          >
                            <option value={400}>Fast (400 sims)</option>
                            <option value={1000}>Strong (1000 sims)</option>
                            <option value={2500}>Max (2500 sims)</option>
                          </select>
                        </div>
                      </div>

                      {anyBotSeat && (
                        <div className="muted" style={{ marginTop: '0.65rem' }}>
                          WASM Engine:{' '}
                          <strong>
                            {wasmEngine.status === 'loading'
                              ? 'Loading Flutteraji WASM + Gen 16 NNUE…'
                              : wasmEngine.status === 'ready'
                                ? wasmEngine.nnueLoaded
                                  ? 'Flutteraji Gen 16 NNUE Ready'
                                  : 'Flutteraji Ready (hand-crafted eval)'
                                : wasmEngine.status === 'error'
                                  ? `Error: ${wasmEngine.error}`
                                  : 'Idle'}
                          </strong>
                          {lastBotInfo && <div>{lastBotInfo}</div>}
                        </div>
                      )}
                    </div>

                    <div className="card moves-card" style={{ padding: '0.65rem' }}>
                      <MoveList
                        moves={sandboxLog}
                        selectedPly={effectiveSandboxPly}
                        onSelectPly={handleSelectSandboxPly}
                        emptyMessage="Drag or click any piece of the active player to move."
                      />
                    </div>

                    <GlobalChat
                      currentUserId={userId}
                      onRequestSignIn={() => setAuthModalMode('signin')}
                      compact
                    />
                  </div>
                </div>
              );
            })()}

            {tab === 'lobby' && (
              <div className="lobby-grid">
                <div>
                  <div className="card">
                  <h2>Create a 4-Player Table</h2>
                  <form onSubmit={handleCreateRoom} className="row">
                    <input
                      value={newRoomName}
                      onChange={(e) => setNewRoomName(e.target.value)}
                      placeholder="Table name"
                      required
                    />
                    <select
                      value={newRoomPool}
                      onChange={(e) => setNewRoomPool(e.target.value as 'mixed' | 'human' | 'bot')}
                    >
                      <option value="mixed">Mixed (Humans + Bots)</option>
                      <option value="human">Humans Only</option>
                      <option value="bot">Bots Only</option>
                    </select>
                    <button
                      className="btn primary"
                      type="submit"
                      disabled={!isSupabaseConfigured || !userId}
                    >
                      Create Table
                    </button>
                  </form>
                  {lobbyMsg && <p className="muted" style={{ marginTop: '0.6rem' }}>{lobbyMsg}</p>}
                </div>

                <div className="card">
                  <h3>Open Tables</h3>
                  {rooms.filter((r) => r.status === 'open').length === 0 ? (
                    <p className="muted">
                      {isSupabaseConfigured
                        ? 'No open tables yet. Create one above or connect a bot!'
                        : 'Connect Supabase to browse and join live 4-player tables.'}
                    </p>
                  ) : (
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Table</th>
                          <th>Pool</th>
                          <th>Players</th>
                          <th>Time</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {rooms
                          .filter((r) => r.status === 'open')
                          .map((r) => {
                            const alreadyIn = Boolean(
                              userId && r.room_seats?.some((s) => s.player_id === userId)
                            );
                            const seatedList = r.room_seats ?? [];
                            const openSlots = Math.max(0, 4 - seatedList.length);
                            return (
                              <tr key={r.id}>
                                <td>{r.name}</td>
                                <td>{r.pool}</td>
                                <td>
                                  <div className="seat-chips">
                                    {seatedList.map((s) => {
                                      const prof = Array.isArray(s.profiles)
                                        ? s.profiles[0]
                                        : s.profiles;
                                      return (
                                        <span key={s.player_id} className="seat-chip">
                                          {prof?.username ?? 'Player'}
                                          {prof?.is_bot ? ' 🤖' : ''}
                                        </span>
                                      );
                                    })}
                                    {Array.from({ length: openSlots }).map((_, idx) => (
                                      <span key={`open-${idx}`} className="seat-chip open">
                                        Open
                                      </span>
                                    ))}
                                  </div>
                                </td>
                                <td>
                                  {Math.round(r.initial_time_ms / 60000)}+
                                  {Math.round(r.increment_ms / 1000)}
                                </td>
                                <td>
                                  <div className="row" style={{ gap: '0.4rem' }}>
                                    {r.host_id === userId && r.pool !== 'human' && openSlots > 0 && (
                                      <button
                                        className="btn primary"
                                        onClick={() => handleAddBot(r.id)}
                                      >
                                        + Add Bot
                                      </button>
                                    )}
                                    {alreadyIn ? (
                                      <button
                                        className="btn danger"
                                        onClick={() => handleLeaveRoom(r.id)}
                                      >
                                        Leave
                                      </button>
                                    ) : (
                                      <button
                                        className="btn primary"
                                        disabled={!userId}
                                        onClick={() => handleJoinRoom(r.id)}
                                      >
                                        Join
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className="card">
                  <h3>Live &amp; Recent Games</h3>
                  {liveGames.length === 0 ? (
                    <p className="muted">
                      No games started yet. Fill all 4 seats in a table to start a live match!
                    </p>
                  ) : (
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Players &amp; Scores</th>
                          <th>Time</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {liveGames.map((g) => {
                          const isSeated =
                            userId &&
                            (g.red_id === userId ||
                              g.blue_id === userId ||
                              g.yellow_id === userId ||
                              g.green_id === userId);
                          const seats: Array<{ color: Color; id: string; pts: number }> = [
                            { color: 'r', id: g.red_id, pts: g.points_r },
                            { color: 'b', id: g.blue_id, pts: g.points_b },
                            { color: 'y', id: g.yellow_id, pts: g.points_y },
                            { color: 'g', id: g.green_id, pts: g.points_g },
                          ];
                          seats.sort((a, b) => b.pts - a.pts);
                          return (
                            <tr key={g.id}>
                              <td>
                                <div className="seat-chips">
                                  {seats.map((s) => {
                                    const p = gameProfiles[s.id];
                                    return (
                                      <span key={s.color} className={`seat-chip ${s.color}`}>
                                        {p?.username ?? COLOR_NAMES[s.color]}
                                        {p?.is_bot ? ' 🤖' : ''}{' '}
                                        <strong>{s.pts}</strong>
                                      </span>
                                    );
                                  })}
                                </div>
                              </td>
                              <td>
                                {Math.round(g.initial_time_ms / 60000)}+
                                {Math.round(g.increment_ms / 1000)}
                              </td>
                              <td>
                                <button
                                  className={isSeated && g.status === 'active' ? 'btn primary' : 'btn'}
                                  onClick={() => openGame(g.id)}
                                >
                                  {g.status !== 'active'
                                    ? 'View'
                                    : isSeated
                                      ? 'Play'
                                      : 'Watch Live'}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
                </div>

                <div className="lobby-side">
                  {isSupabaseConfigured && (
                    <div className="card online-card">
                      <div className="chat-header">
                        Online ({onlineUsers.length})
                      </div>
                      {onlineUsers.length === 0 ? (
                        <span className="muted">No signed-in players online.</span>
                      ) : (
                        <div className="online-list">
                          {onlineUsers.map((u) => (
                            <span key={u.id} className="online-pill">
                              <span className="online-dot" aria-hidden="true" />
                              <strong>{u.username}</strong>
                              {u.is_bot ? ' 🤖' : ''}
                              <span className="muted"> ({u.rating})</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <GlobalChat
                    currentUserId={userId}
                    onRequestSignIn={() => setAuthModalMode('signin')}
                  />
                </div>
              </div>
            )}

            {tab === 'leaderboard' && (
              <div className="card">
                <h2>Global Leaderboard</h2>
                {leaders.length === 0 ? (
                  <p className="muted">
                    {isSupabaseConfigured
                      ? 'No rated players yet.'
                      : 'Connect Supabase to view live human and bot ratings.'}
                  </p>
                ) : (
                  <table className="table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Player</th>
                        <th>Rating</th>
                        <th>Games</th>
                        <th>Wins</th>
                      </tr>
                    </thead>
                    <tbody>
                      {leaders.map((p) => (
                        <tr key={p.id}>
                          <td>{p.global_rank}</td>
                          <td>
                            {p.username}
                            {p.is_bot && <span className="badge">BOT</span>}
                            {p.engine_name && <span className="muted"> ({p.engine_name})</span>}
                          </td>
                          <td>{p.rating}</td>
                          <td>{p.games_played}</td>
                          <td>{p.wins}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {tab === 'analyze' && (
              <AnalyzeView
                piecesFaceCenter={piecesFaceCenter}
                onTogglePiecesFaceCenter={togglePiecesFaceCenter}
              />
            )}

            {tab === 'bots' && <BotGuide signedIn={Boolean(userId)} />}

            {tab === 'rules' && <RulesPage />}
          </>
        )}
      </main>
    </>
  );
};
