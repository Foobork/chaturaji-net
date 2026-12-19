import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  COLORS,
  COLOR_NAMES,
  ChaturajiBoard,
  Color,
  ParsedVpgnGame,
  STARTING_FEN,
  parseVpgn,
  uciToMove,
} from '@chaturaji/rules';
import { useFlutterajiWasm, WasmSearchResult } from '../lib/useFlutterajiWasm';
import { Board } from './Board';
import { MoveEntry, MoveList } from './MoveList';

interface AnalyzeViewProps {
  piecesFaceCenter: boolean;
  onTogglePiecesFaceCenter: () => void;
}

interface PlyAnalysis {
  bestUci: string;
  evals: [number, number, number, number];
  sims: number;
  ms: number;
}

const COLOR_INDEX: Record<Color, number> = { r: 0, b: 1, y: 2, g: 3 };

function formatClockMs(ms: number | null): string {
  if (ms === null) return '—';
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, '0')}`;
}

function classifyMove(
  playedUci: string,
  seat: Color,
  before?: PlyAnalysis,
  after?: PlyAnalysis
): {
  symbol?: string;
  cls?: 'best' | 'inaccuracy' | 'mistake' | 'blunder';
  delta?: number;
} {
  if (!before || !after) return {};
  const idx = COLOR_INDEX[seat];
  const delta = after.evals[idx] - before.evals[idx];
  if (playedUci === before.bestUci) {
    return { symbol: '★', cls: 'best', delta };
  }
  if (delta <= -1.2) return { symbol: '??', cls: 'blunder', delta };
  if (delta <= -0.6) return { symbol: '?', cls: 'mistake', delta };
  if (delta <= -0.3) return { symbol: '?!', cls: 'inaccuracy', delta };
  return { delta };
}

export const AnalyzeView: React.FC<AnalyzeViewProps> = ({
  piecesFaceCenter,
  onTogglePiecesFaceCenter,
}) => {
  const [vpgnInput, setVpgnInput] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);
  const [game, setGame] = useState<ParsedVpgnGame | null>(null);
  const [viewPly, setViewPly] = useState(0);
  const [orientation, setOrientation] = useState<Color>('r');
  const [showArrow, setShowArrow] = useState(true);
  const [analysisSims, setAnalysisSims] = useState(400);

  // Per-ply cached engine analysis (ply 0 = before move 1, ply k = after move k)
  const [analysisMap, setAnalysisMap] = useState<Record<number, PlyAnalysis>>({});
  const [analyzingPly, setAnalyzingPly] = useState<number | null>(null);
  const [fullScanProgress, setFullScanProgress] = useState<{ done: number; total: number } | null>(
    null
  );
  const fullScanCancelRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const wasmEngine = useFlutterajiWasm(Boolean(game));

  const loadVpgnText = useCallback((text: string) => {
    setParseError(null);
    fullScanCancelRef.current = true;
    setFullScanProgress(null);
    try {
      const parsed = parseVpgn(text);
      if (parsed.moves.length === 0) {
        setParseError('No moves found in VPGN. Paste a Chess.com Chaturaji PGN/VPGN.');
        return;
      }
      setGame(parsed);
      setViewPly(0);
      setAnalysisMap({});
      setAnalyzingPly(null);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Failed to parse VPGN');
    }
  }, []);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      setVpgnInput(content);
      loadVpgnText(content);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const currentFen = useMemo(() => {
    if (!game) return STARTING_FEN;
    if (viewPly <= 0) return game.initialFen;
    return game.moves[viewPly - 1]?.fenAfter ?? game.finalFen;
  }, [game, viewPly]);

  const displayBoard = useMemo(() => new ChaturajiBoard(currentFen), [currentFen]);

  const displayLastMove = useMemo(() => {
    if (!game || viewPly <= 0) return null;
    const m = game.moves[viewPly - 1];
    if (!m || m.resign) return null;
    return { from: m.from, to: m.to };
  }, [game, viewPly]);

  // Remaining clock for each color as of viewPly
  const clocksAtPly = useMemo<Record<Color, number | null>>(() => {
    const res: Record<Color, number | null> = { r: null, b: null, y: null, g: null };
    if (!game) return res;
    for (let i = 0; i < Math.min(viewPly, game.moves.length); i++) {
      const m = game.moves[i];
      if (m.clockMs !== null) {
        res[m.seat] = m.clockMs;
      }
    }
    return res;
  }, [game, viewPly]);

  const handleSelectPly = useCallback(
    (ply: number) => {
      if (!game) return;
      setViewPly(Math.max(0, Math.min(ply, game.moves.length)));
    },
    [game]
  );

  // Keyboard scrubbing (Left / Right / Home / End)
  useEffect(() => {
    if (!game) return;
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
        handleSelectPly(viewPly - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleSelectPly(viewPly + 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        handleSelectPly(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        handleSelectPly(game.moves.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [game, viewPly, handleSelectPly]);

  // Auto-evaluate current ply when engine is ready and not cached (unless full scan is running)
  useEffect(() => {
    if (!game || wasmEngine.status !== 'ready') return;
    if (fullScanProgress !== null) return;
    if (displayBoard.gameOver) return;
    const cached = analysisMap[viewPly];
    if (cached && cached.sims >= analysisSims) return;

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setAnalyzingPly(viewPly);
      try {
        const res: WasmSearchResult = await wasmEngine.search(currentFen, analysisSims);
        if (cancelled) return;
        setAnalysisMap((prev) => ({
          ...prev,
          [viewPly]: {
            bestUci: res.uci,
            evals: res.evals,
            sims: analysisSims,
            ms: res.ms,
          },
        }));
      } catch {
        // Ignore transient search errors
      } finally {
        if (!cancelled) setAnalyzingPly(null);
      }
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    game,
    wasmEngine.status,
    wasmEngine.search,
    viewPly,
    currentFen,
    displayBoard.gameOver,
    analysisMap,
    analysisSims,
    fullScanProgress,
  ]);

  const handleAnalyzeFullGame = async () => {
    if (!game || wasmEngine.status !== 'ready') return;
    fullScanCancelRef.current = false;
    const total = game.moves.length + 1;
    setFullScanProgress({ done: 0, total });

    for (let ply = 0; ply < total; ply++) {
      if (fullScanCancelRef.current) break;
      const fen = ply === 0 ? game.initialFen : game.moves[ply - 1].fenAfter;
      const b = new ChaturajiBoard(fen);
      if (b.gameOver) {
        setFullScanProgress({ done: ply + 1, total });
        continue;
      }
      const existing = analysisMap[ply];
      if (existing && existing.sims >= analysisSims) {
        setFullScanProgress({ done: ply + 1, total });
        continue;
      }
      setAnalyzingPly(ply);
      try {
        const res = await wasmEngine.search(fen, analysisSims);
        if (fullScanCancelRef.current) break;
        setAnalysisMap((prev) => ({
          ...prev,
          [ply]: {
            bestUci: res.uci,
            evals: res.evals,
            sims: analysisSims,
            ms: res.ms,
          },
        }));
      } catch {
        // Continue to next ply
      }
      setFullScanProgress({ done: ply + 1, total });
    }

    setAnalyzingPly(null);
    setFullScanProgress(null);
  };

  const stopFullScan = () => {
    fullScanCancelRef.current = true;
    setFullScanProgress(null);
  };

  const currentAnalysis = analysisMap[viewPly];
  const bestMoveArrow = useMemo(() => {
    if (!showArrow || !currentAnalysis || currentAnalysis.bestUci === 'resign') return null;
    try {
      const m = uciToMove(currentAnalysis.bestUci);
      return m.resign ? null : { from: m.from, to: m.to };
    } catch {
      return null;
    }
  }, [showArrow, currentAnalysis]);

  const moveEntries = useMemo<MoveEntry[]>(() => {
    if (!game) return [];
    return game.moves.map((m) => {
      const cls = classifyMove(m.uci, m.seat, analysisMap[m.ply - 1], analysisMap[m.ply]);
      const bestBefore = analysisMap[m.ply - 1]?.bestUci;
      const tooltipParts: string[] = [];
      if (cls.delta !== undefined) {
        const sign = cls.delta >= 0 ? '+' : '';
        tooltipParts.push(`Eval Δ: ${sign}${cls.delta.toFixed(2)}`);
      }
      if (bestBefore && bestBefore !== m.uci) {
        tooltipParts.push(`Best: ${bestBefore}`);
      }
      if (m.capturePoints > 0) tooltipParts.push(`Capture +${m.capturePoints}`);
      if (m.checkBonus > 0) tooltipParts.push(`Check +${m.checkBonus}`);
      return {
        ply: m.ply,
        seat: m.seat,
        uci: m.uci,
        label: m.san,
        capturePoints: m.capturePoints,
        checkBonus: m.checkBonus,
        annotation: cls.symbol,
        annotationClass: cls.cls,
        tooltip: tooltipParts.length > 0 ? tooltipParts.join(' • ') : undefined,
      };
    });
  }, [game, analysisMap]);

  if (!game) {
    return (
      <div className="card" style={{ maxWidth: 760, margin: '0 auto' }}>
        <h2 style={{ marginTop: 0 }}>Analyze a Chaturaji Game (VPGN)</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Import a Chess.com 4-Player Chaturaji VPGN (<code>.pgn</code>) to replay every move and
          analyze positions locally with <strong>Flutteraji Gen 16 NNUE</strong> in your browser.
        </p>

        <div className="row" style={{ marginBottom: '0.75rem' }}>
          <input
            ref={fileInputRef}
            type="file"
            accept=".pgn,.vpgn,.txt"
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
          <button
            type="button"
            className="btn primary"
            onClick={() => fileInputRef.current?.click()}
          >
            Upload .pgn File
          </button>
          <span className="muted">or paste VPGN text below:</span>
        </div>

        <textarea
          className="vpgn-textarea"
          rows={12}
          placeholder={`[Variant "Chaturaji"]\n[Red "Player1"]\n...\n1. b3 1. c5 1. f6 1. f2 ...`}
          value={vpgnInput}
          onChange={(e) => setVpgnInput(e.target.value)}
        />

        {parseError && (
          <div style={{ color: '#f87171', fontSize: '0.88rem', marginTop: '0.5rem' }}>
            {parseError}
          </div>
        )}

        <div className="row" style={{ marginTop: '0.75rem', justifyContent: 'space-between' }}>
          <button
            type="button"
            className="btn primary"
            disabled={!vpgnInput.trim()}
            onClick={() => loadVpgnText(vpgnInput)}
          >
            Analyze Game
          </button>
          <span className="muted" style={{ fontSize: '0.8rem' }}>
            Runs 100% locally in WebAssembly — nothing is uploaded.
          </span>
        </div>
      </div>
    );
  }

  const oIdx = COLORS.indexOf(orientation);
  const topColors: Color[] = [COLORS[(oIdx + 1) % 4], COLORS[(oIdx + 2) % 4]];
  const bottomColors: Color[] = [COLORS[oIdx], COLORS[(oIdx + 3) % 4]];

  const evals = currentAnalysis?.evals ?? null;
  const evalSum = evals ? evals.reduce((acc, v) => acc + Math.max(0.05, v), 0) : 1;

  const prevMove = viewPly > 0 ? game.moves[viewPly - 1] : null;
  const prevMoveClass = prevMove
    ? classifyMove(prevMove.uci, prevMove.seat, analysisMap[viewPly - 1], analysisMap[viewPly])
    : null;
  const prevBest = prevMove ? analysisMap[viewPly - 1]?.bestUci : null;

  const renderPlayerCard = (c: Color) => {
    const info = game.players[c];
    const isTurn = !displayBoard.gameOver && displayBoard.turn === c;
    const isAlive = displayBoard.live[c];
    const isWinner = viewPly === game.moves.length && game.winners.includes(c);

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
              {info.name}
            </strong>
          </div>
          <div className="muted">
            {COLOR_NAMES[c]}
            {info.elo ? ` • ${info.elo}` : ''}
            {!isAlive ? ' • Out' : ''}
            {isWinner ? ' • Winner' : ''}
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div className="score-big">{displayBoard.points[c]}</div>
          <div className="clock">{formatClockMs(clocksAtPly[c])}</div>
        </div>
      </div>
    );
  };

  return (
    <div className="arena-grid live-arena">
      <div className="board-column">
        <div className="player-bar">{topColors.map(renderPlayerCard)}</div>
        <Board
          board={displayBoard}
          interactive={false}
          orientation={orientation}
          piecesFaceCenter={piecesFaceCenter}
          lastMove={displayLastMove}
          bestMove={bestMoveArrow}
        />
        <div className="player-bar">{bottomColors.map(renderPlayerCard)}</div>
      </div>

      <div className="sandbox-sidebar">
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: '0.55rem' }}>
            <div className="row" style={{ gap: '0.45rem' }}>
              <strong>Analysis</strong>
              {game.timeControl && <span className="muted">• {game.timeControl}</span>}
              {game.date && <span className="muted">• {game.date}</span>}
            </div>
            <div className="row" style={{ gap: '0.4rem' }}>
              <button
                type="button"
                className="btn"
                style={{ padding: '0.25rem 0.55rem', fontSize: '0.8rem' }}
                onClick={() => setOrientation((prev) => COLORS[(COLORS.indexOf(prev) + 1) % 4])}
                title="Rotate board 90°"
              >
                ↺ {COLOR_NAMES[orientation]}
              </button>
              <button
                type="button"
                className="btn"
                style={{ padding: '0.25rem 0.55rem', fontSize: '0.8rem' }}
                onClick={() => {
                  fullScanCancelRef.current = true;
                  setFullScanProgress(null);
                  setGame(null);
                }}
              >
                New VPGN
              </button>
            </div>
          </div>

          {/* 4-Player NNUE Eval Bar */}
          <div className="eval-bar" title="Flutteraji Gen 16 NNUE expected score share">
            {COLORS.map((c, i) => {
              const pct = evals ? (Math.max(0.05, evals[i]) / evalSum) * 100 : 25;
              return (
                <div
                  key={c}
                  className={`eval-seg ${c}`}
                  style={{ width: `${pct.toFixed(1)}%` }}
                />
              );
            })}
          </div>

          <div className="eval-numbers">
            {COLORS.map((c, i) => (
              <span key={c} className={`eval-val ${c}`}>
                {COLOR_NAMES[c][0]}: {evals ? evals[i].toFixed(2) : '—'}
              </span>
            ))}
          </div>

          <div className="muted" style={{ marginTop: '0.45rem', fontSize: '0.82rem' }}>
            {wasmEngine.status === 'loading' ? (
              'Loading Flutteraji Gen 16 NNUE WASM…'
            ) : wasmEngine.status === 'error' ? (
              `Engine error: ${wasmEngine.error}`
            ) : displayBoard.gameOver ? (
              `Game over${game.termination ? ` — ${game.termination}` : ''}`
            ) : currentAnalysis ? (
              <>
                Best for <strong>{COLOR_NAMES[displayBoard.turn]}</strong>:{' '}
                <code>{currentAnalysis.bestUci}</code>{' '}
                <span>
                  ({currentAnalysis.sims} sims, {currentAnalysis.ms}ms)
                </span>
              </>
            ) : analyzingPly === viewPly ? (
              `Analyzing ply ${viewPly}…`
            ) : (
              'Ready'
            )}
          </div>

          {prevMove && prevMoveClass?.delta !== undefined && (
            <div className="muted" style={{ marginTop: '0.25rem', fontSize: '0.8rem' }}>
              Last move ({COLOR_NAMES[prevMove.seat]} <code>{prevMove.san}</code>):{' '}
              <strong
                style={{
                  color:
                    prevMoveClass.cls === 'blunder'
                      ? '#f87171'
                      : prevMoveClass.cls === 'mistake'
                        ? '#fb923c'
                        : prevMoveClass.cls === 'inaccuracy'
                          ? '#facc15'
                          : prevMoveClass.cls === 'best'
                            ? '#4ade80'
                            : '#cbd5e1',
                }}
              >
                {prevMoveClass.delta >= 0 ? '+' : ''}
                {prevMoveClass.delta.toFixed(2)}
                {prevMoveClass.symbol ? ` ${prevMoveClass.symbol}` : ''}
              </strong>
              {prevBest && prevBest !== prevMove.uci && (
                <>
                  {' '}
                  • Engine preferred <code>{prevBest}</code>
                </>
              )}
            </div>
          )}

          <div
            className="row"
            style={{ justifyContent: 'space-between', marginTop: '0.6rem', gap: '0.45rem' }}
          >
            <div className="row" style={{ gap: '0.45rem' }}>
              {fullScanProgress ? (
                <button type="button" className="btn danger" onClick={stopFullScan}>
                  Stop ({fullScanProgress.done}/{fullScanProgress.total})
                </button>
              ) : (
                <button
                  type="button"
                  className="btn primary"
                  disabled={wasmEngine.status !== 'ready'}
                  onClick={handleAnalyzeFullGame}
                >
                  Analyze Full Game
                </button>
              )}
              <select
                value={analysisSims}
                onChange={(e) => setAnalysisSims(Number(e.target.value))}
                title="MCTS simulations per position"
              >
                <option value={200}>Fast (200)</option>
                <option value={400}>Balanced (400)</option>
                <option value={1000}>Deep (1000)</option>
              </select>
            </div>

            <div className="row" style={{ gap: '0.6rem' }}>
              <label className="checkbox-row" style={{ fontSize: '0.8rem' }}>
                <input
                  type="checkbox"
                  checked={showArrow}
                  onChange={() => setShowArrow((prev) => !prev)}
                />
                <span>Arrow</span>
              </label>
              <label className="checkbox-row" style={{ fontSize: '0.8rem' }}>
                <input
                  type="checkbox"
                  checked={piecesFaceCenter}
                  onChange={onTogglePiecesFaceCenter}
                />
                <span>Face center</span>
              </label>
            </div>
          </div>
        </div>

        <div className="card moves-card" style={{ padding: '0.65rem' }}>
          <MoveList
            moves={moveEntries}
            selectedPly={viewPly}
            onSelectPly={handleSelectPly}
            emptyMessage="No moves in VPGN."
          />
        </div>
      </div>
    </div>
  );
};
