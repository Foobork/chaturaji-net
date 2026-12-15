"""Flutteraji engine adapter for chaturaji.net.

Loads Flutteraji's native `chaturaji.dll` (or `.so`/`.dylib`) in-process via Python `ctypes`,
keeps the NNUE network (e.g. `gen16.nnue`) hot in memory, and plays live games on chaturaji.net.

Zero third-party Python dependencies required.
"""

from __future__ import annotations

import argparse
import ctypes
import os
import sys
import time
from pathlib import Path
from typing import Any

from chaturaji_client import ChaturajiBotClient

STARTING_FEN = (
    "bRbP2yKyByNyR/bNbP2yPyPyPyP/bBbP6/bKbP6/6gPgK/6gPgB/"
    "rPrPrPrP2gPgN/rRrNrBrK2gPgR 0/0/0/0 r"
)
COLOR_INDEX = {"r": 0, "b": 1, "y": 2, "g": 3}


def _repo_root() -> Path:
    return Path(__file__).resolve().parents[2]


def _default_dll_path() -> Path:
    env_val = os.environ.get("FLUTTERAJI_DLL")
    if env_val:
        return Path(env_val)
    sibling = _repo_root().parent / "flutteraji" / "engine" / "chaturaji.dll"
    return sibling


def _default_nnue_path() -> Path:
    env_val = os.environ.get("FLUTTERAJI_NNUE")
    if env_val:
        return Path(env_val)
    sibling = _repo_root().parent / "flutteraji" / "nnue" / "checkpoints" / "gen16.nnue"
    return sibling


def _read_env_file(path: Path, values: dict[str, str]) -> None:
    if not path.is_file():
        return
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        values[k.strip()] = v.strip().strip('"').strip("'")


def _load_env_fallback(extra_env_file: Path | None = None) -> dict[str, str]:
    """Reads apps/web/.env.local and .env.flutteraji_bot (plus optional --env-file)."""
    root = _repo_root()
    values: dict[str, str] = {}
    _read_env_file(root / "apps" / "web" / ".env.local", values)
    _read_env_file(root / ".env.flutteraji_bot", values)
    if extra_env_file is not None:
        _read_env_file(extra_env_file, values)
    return values


class FlutterajiEngine:
    """Thin ctypes wrapper around Flutteraji's C API (`api.h`)."""

    def __init__(self, dll_path: Path, nnue_path: Path | None = None) -> None:
        if not dll_path.is_file():
            raise FileNotFoundError(
                f"Flutteraji shared library not found at {dll_path}. "
                "Pass --dll or set FLUTTERAJI_DLL."
            )

        self._lib = ctypes.CDLL(str(dll_path))
        self._bind_signatures()

        self._handle = self._lib.engine_create()
        if not self._handle:
            raise RuntimeError("engine_create() returned NULL")

        self.nnue_loaded = False
        if nnue_path is not None:
            if not nnue_path.is_file():
                raise FileNotFoundError(
                    f"NNUE file not found at {nnue_path}. Pass --nnue or --no-nnue."
                )
            ok = self._lib.engine_load_nnue(self._handle, str(nnue_path).encode("utf-8"))
            if not ok:
                raise RuntimeError(f"engine_load_nnue failed for {nnue_path}")
            self.nnue_loaded = True

    def _bind_signatures(self) -> None:
        lib = self._lib
        lib.engine_create.argtypes = []
        lib.engine_create.restype = ctypes.c_void_p

        lib.engine_destroy.argtypes = [ctypes.c_void_p]
        lib.engine_destroy.restype = None

        lib.engine_load_nnue.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
        lib.engine_load_nnue.restype = ctypes.c_int

        lib.engine_set_position.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
        lib.engine_set_position.restype = ctypes.c_int

        lib.engine_search.argtypes = [ctypes.c_void_p, ctypes.c_int]
        lib.engine_search.restype = None

        lib.engine_get_best_move.argtypes = [ctypes.c_void_p]
        lib.engine_get_best_move.restype = ctypes.c_char_p

        lib.engine_get_eval.argtypes = [ctypes.c_void_p, ctypes.c_int]
        lib.engine_get_eval.restype = ctypes.c_float

    def search(self, fen: str, iterations: int) -> tuple[str, list[float]]:
        ok = self._lib.engine_set_position(self._handle, fen.encode("utf-8"))
        if not ok:
            raise ValueError(f"Engine rejected FEN: {fen}")
        self._lib.engine_search(self._handle, int(iterations))
        raw_move = self._lib.engine_get_best_move(self._handle)
        move = raw_move.decode("utf-8") if raw_move else "resign"
        evals = [float(self._lib.engine_get_eval(self._handle, i)) for i in range(4)]
        return move, evals

    def close(self) -> None:
        if getattr(self, "_handle", None):
            self._lib.engine_destroy(self._handle)
            self._handle = None

    def __enter__(self) -> "FlutterajiEngine":
        return self

    def __exit__(self, *_: object) -> None:
        self.close()


def wait_for_game_start(client: ChaturajiBotClient, room_id: str, poll_s: float = 0.75) -> str:
    last_hb = time.monotonic()
    while True:
        if time.monotonic() - last_hb >= 12.0:
            try:
                client.heartbeat(room_id)
            except RuntimeError:
                pass
            last_hb = time.monotonic()
        rows = client._request("GET", f"/rest/v1/rooms?id=eq.{room_id}&select=game_id,status")
        if not rows:
            raise RuntimeError(f"Room {room_id} disappeared")
        row = rows[0]
        if row.get("game_id"):
            return str(row["game_id"])
        if row.get("status") == "closed":
            raise RuntimeError(f"Room {room_id} was closed before starting")
        time.sleep(poll_s)


def resolve_assigned_seat(client: ChaturajiBotClient, game_id: str, player_id: str, fallback: str) -> str:
    game = client.get_game(game_id)
    for seat, col in (("r", "red_id"), ("b", "blue_id"), ("y", "yellow_id"), ("g", "green_id")):
        if game.get(col) == player_id:
            return seat
    return fallback


def run_single_match(
    client: ChaturajiBotClient,
    engine: FlutterajiEngine,
    args: argparse.Namespace,
) -> None:
    player_id = ""
    if args.create:
        res = client.create_room(name=args.name, pool=args.pool)
        room_id = res["room"]["id"]
        my_seat = res["seat"]
        player_id = str(res.get("player_id", ""))
        print(f"[bot] Created room {room_id}. Waiting for 3 more players...")
        game_id = wait_for_game_start(client, room_id)
    elif args.room:
        res = client.join_room(args.room, seat=args.seat)
        my_seat = res["seat"]
        player_id = str(res.get("player_id", ""))
        game_id = res["game"]["id"] if res.get("game") else None
        print(f"[bot] Joined room {args.room}.")
        if not game_id:
            print("[bot] Waiting for remaining seats to fill...")
            game_id = wait_for_game_start(client, args.room)
    else:
        # --auto: poll open rooms matching mixed/bot and join the first available one
        print("[bot] Scanning for an open room...")
        game_id = None
        my_seat = ""
        last_hb = 0.0
        while not game_id:
            if time.monotonic() - last_hb >= 15.0:
                try:
                    client.heartbeat()
                except RuntimeError:
                    pass
                last_hb = time.monotonic()
            rooms = client.list_open_rooms()
            eligible = [r for r in rooms if r.get("pool") in ("mixed", "bot")]
            if eligible:
                target = eligible[0]
                try:
                    res = client.join_room(target["id"])
                    my_seat = res["seat"]
                    player_id = str(res.get("player_id", ""))
                    print(f"[bot] Joined '{target['name']}' ({target['id']}).")
                    game_id = (
                        res["game"]["id"]
                        if res.get("game")
                        else wait_for_game_start(client, target["id"])
                    )
                    break
                except RuntimeError as exc:
                    print(f"[bot] Could not join {target['id']}: {exc}")
            time.sleep(1.5)

    if player_id:
        my_seat = resolve_assigned_seat(client, game_id, player_id, my_seat)

    print(f"[bot] Game started: {game_id} | shuffled seat={my_seat} | sims={args.iterations}")

    def choose_move(game: dict[str, Any]) -> str:
        t0 = time.perf_counter()
        uci, evals = engine.search(game["fen"], args.iterations)
        dt_ms = (time.perf_counter() - t0) * 1000.0
        my_q = evals[COLOR_INDEX[my_seat]]
        print(
            f"[bot] ply={game['ply']:>3} seat={my_seat} -> {uci:<6} "
            f"(Q={my_q:.2f}, {dt_ms:.0f}ms)"
        )
        return uci

    final_game = client.play_game_loop(
        game_id,
        my_seat,
        choose_move,
        poll_interval_s=args.poll,
    )
    print(
        f"[bot] Game finished ({final_game.get('termination')}) | "
        f"R/B/Y/G = {final_game['points_r']}/{final_game['points_b']}/"
        f"{final_game['points_y']}/{final_game['points_g']} | "
        f"winners={final_game.get('winners')}"
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Connect Flutteraji engine to chaturaji.net")
    parser.add_argument("--dll", type=Path, default=_default_dll_path(), help="Path to chaturaji.dll")
    parser.add_argument("--nnue", type=Path, default=_default_nnue_path(), help="Path to .nnue weights")
    parser.add_argument("--no-nnue", action="store_true", help="Use hand-crafted eval instead of NNUE")
    parser.add_argument("--iterations", type=int, default=1500, help="MCTS simulations per move")
    parser.add_argument("--poll", type=float, default=0.4, help="Polling interval in seconds")
    parser.add_argument("--token", help="Bot API token (or set CHATURAJI_BOT_TOKEN / BOT_TOKEN)")
    parser.add_argument("--env-file", type=Path, help="Optional .env file to load (in addition to .env.flutteraji_bot)")
    parser.add_argument("--api-url", help="Supabase project URL (or CHATURAJI_API_URL)")
    parser.add_argument("--anon-key", help="Supabase publishable/anon key (or CHATURAJI_ANON_KEY)")

    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--smoke-test", action="store_true", help="Test engine locally without connecting")
    mode.add_argument("--create", action="store_true", help="Create a new table and play")
    mode.add_argument("--room", help="Join a specific room UUID")
    mode.add_argument("--auto", action="store_true", help="Auto-join any open mixed/bot room")

    parser.add_argument("--name", default="Flutteraji Gen16 Arena", help="Room name for --create")
    parser.add_argument("--pool", default="mixed", choices=["mixed", "bot"])
    parser.add_argument("--seat", choices=["r", "b", "y", "g"], help="Optional preferred seat for --room")
    parser.add_argument("--loop", action="store_true", help="Keep joining new games in --auto mode")
    args = parser.parse_args()

    nnue_path = None if args.no_nnue else args.nnue
    with FlutterajiEngine(args.dll, nnue_path) as engine:
        print(
            f"[engine] Loaded {args.dll.name} "
            f"({'NNUE: ' + nnue_path.name if engine.nnue_loaded and nnue_path else 'hand-crafted eval'})"
        )

        if args.smoke_test:
            t0 = time.perf_counter()
            move, evals = engine.search(STARTING_FEN, args.iterations)
            dt_ms = (time.perf_counter() - t0) * 1000.0
            eval_str = "/".join(f"{q:.2f}" for q in evals)
            print(
                f"[smoke-test] {args.iterations} sims in {dt_ms:.0f}ms -> "
                f"best_move={move} | evals(R/B/Y/G)={eval_str}"
            )
            return 0

        fallback = _load_env_fallback(args.env_file)
        api_url = (
            args.api_url
            or os.environ.get("CHATURAJI_API_URL")
            or fallback.get("CHATURAJI_API_URL")
            or fallback.get("VITE_SUPABASE_URL")
        )
        anon_key = (
            args.anon_key
            or os.environ.get("CHATURAJI_ANON_KEY")
            or fallback.get("CHATURAJI_ANON_KEY")
            or fallback.get("VITE_SUPABASE_ANON_KEY")
        )
        bot_token = (
            args.token
            or os.environ.get("CHATURAJI_BOT_TOKEN")
            or os.environ.get("BOT_TOKEN")
            or fallback.get("CHATURAJI_BOT_TOKEN")
            or fallback.get("BOT_TOKEN")
        )

        if not api_url or not anon_key or not bot_token:
            print(
                "Missing credentials. Provide --token (or CHATURAJI_BOT_TOKEN), and ensure "
                "CHATURAJI_API_URL / CHATURAJI_ANON_KEY (or apps/web/.env.local) are set.",
                file=sys.stderr,
            )
            return 1

        client = ChaturajiBotClient(api_url, anon_key, bot_token)

        while True:
            run_single_match(client, engine, args)
            if not (args.auto and args.loop):
                break
            time.sleep(1.0)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
