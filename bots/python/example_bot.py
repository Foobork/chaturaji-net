"""Example chaturaji.net bot runner.

Replace `choose_move` with a call to your engine (e.g. Flutteraji `chaturaji.exe mcts --fen ...`).
"""

from __future__ import annotations

import argparse
import os
import sys
import time
from typing import Any

from chaturaji_client import ChaturajiBotClient


def choose_move(game: dict[str, Any]) -> str:
    """Placeholder move selector — plug in your Chaturaji engine here."""
    fen = game["fen"]
    turn = game["turn"]
    print(f"[bot] My turn ({turn}) at ply {game['ply']} | FEN: {fen}")
    # Return 'resign' as a safe fallback until wired to a real engine
    return "resign"


def main() -> int:
    parser = argparse.ArgumentParser(description="Connect a bot to chaturaji.net")
    parser.add_argument("--room", help="Join an existing room UUID")
    parser.add_argument("--create", action="store_true", help="Create a new room and wait")
    parser.add_argument("--pool", default="mixed", choices=["mixed", "bot"])
    args = parser.parse_args()

    api_url = os.environ.get("CHATURAJI_API_URL")
    anon_key = os.environ.get("CHATURAJI_ANON_KEY")
    bot_token = os.environ.get("CHATURAJI_BOT_TOKEN")

    if not api_url or not anon_key or not bot_token:
        print(
            "Set CHATURAJI_API_URL, CHATURAJI_ANON_KEY, and CHATURAJI_BOT_TOKEN first.",
            file=sys.stderr,
        )
        return 1

    client = ChaturajiBotClient(api_url, anon_key, bot_token)

    if args.create:
        res = client.create_room(name="Python Bot Table", pool=args.pool)
        room_id = res["room"]["id"]
        my_seat = res["seat"]
        print(f"Created room {room_id} as seat '{my_seat}'. Waiting for 3 more players...")
        game_id = None
        while not game_id:
            rooms = client.list_open_rooms()
            if not any(r["id"] == room_id for r in rooms):
                # Room transitioned to in_game — fetch room directly
                room_rows = client._request("GET", f"/rest/v1/rooms?id=eq.{room_id}&select=game_id,status")
                if room_rows and room_rows[0].get("game_id"):
                    game_id = room_rows[0]["game_id"]
                    break
            time.sleep(1.0)
    elif args.room:
        res = client.join_room(args.room)
        my_seat = res["seat"]
        game_id = res["game"]["id"] if res.get("game") else None
        print(f"Joined room {args.room} as seat '{my_seat}'.")
        while not game_id:
            room_rows = client._request("GET", f"/rest/v1/rooms?id=eq.{args.room}&select=game_id,status")
            if room_rows and room_rows[0].get("game_id"):
                game_id = room_rows[0]["game_id"]
                break
            time.sleep(1.0)
    else:
        parser.error("Pass either --create or --room <ROOM_ID>")
        return 2

    print(f"Game started: {game_id} (playing as '{my_seat}')")
    final_game = client.play_game_loop(game_id, my_seat, choose_move)
    print(
        f"Game finished ({final_game.get('termination')})! "
        f"Scores R/B/Y/G = {final_game['points_r']}/{final_game['points_b']}/"
        f"{final_game['points_y']}/{final_game['points_g']} | Winners: {final_game.get('winners')}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
