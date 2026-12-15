"""Zero-dependency Python client for the chaturaji.net Bot API."""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable


class ChaturajiBotClient:
    """Thin HTTPS client for chaturaji.net Supabase Edge Functions & PostgREST."""

    def __init__(self, api_url: str, anon_key: str, bot_token: str) -> None:
        self.api_url = api_url.rstrip("/")
        self.anon_key = anon_key
        self.bot_token = bot_token

    def _request(self, method: str, path: str, body: dict[str, Any] | None = None) -> Any:
        url = f"{self.api_url}{path}"
        headers = {
            "apikey": self.anon_key,
            "Content-Type": "application/json",
        }
        # Only send the custom `chat_...` Bot API token to Edge Functions;
        # PostgREST (/rest/v1/*) expects a 3-part JWT in Authorization and uses `apikey` for public reads.
        if path.startswith("/functions/"):
            headers["Authorization"] = f"Bearer {self.bot_token}"
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"HTTP {exc.code} {path}: {detail}") from exc

    def create_room(
        self,
        name: str = "Bot Arena",
        pool: str = "mixed",
        initial_time_ms: int = 180_000,
        increment_ms: int = 2_000,
        rated: bool = True,
    ) -> dict[str, Any]:
        return self._request(
            "POST",
            "/functions/v1/lobby",
            {
                "action": "create",
                "name": name,
                "pool": pool,
                "initial_time_ms": initial_time_ms,
                "increment_ms": increment_ms,
                "rated": rated,
            },
        )

    def join_room(self, room_id: str, seat: str | None = None) -> dict[str, Any]:
        payload: dict[str, Any] = {"action": "join", "room_id": room_id}
        if seat:
            payload["seat"] = seat
        return self._request("POST", "/functions/v1/lobby", payload)

    def heartbeat(self, room_id: str | None = None) -> dict[str, Any]:
        payload: dict[str, Any] = {"action": "heartbeat"}
        if room_id:
            payload["room_id"] = room_id
        return self._request("POST", "/functions/v1/lobby", payload)

    def list_open_rooms(self) -> list[dict[str, Any]]:
        query = urllib.parse.urlencode({"status": "eq.open", "select": "id,name,pool,created_at"})
        return self._request("GET", f"/rest/v1/rooms?{query}")

    def get_game(self, game_id: str) -> dict[str, Any]:
        query = urllib.parse.urlencode({"id": f"eq.{game_id}", "select": "*"})
        rows = self._request("GET", f"/rest/v1/games?{query}")
        if not rows:
            raise RuntimeError(f"Game {game_id} not found")
        return rows[0]

    def submit_move(self, game_id: str, uci: str) -> dict[str, Any]:
        return self._request(
            "POST",
            "/functions/v1/move",
            {"game_id": game_id, "uci": uci},
        )

    def play_game_loop(
        self,
        game_id: str,
        my_seat: str,
        choose_move: Callable[[dict[str, Any]], str],
        poll_interval_s: float = 0.5,
    ) -> dict[str, Any]:
        """Polls game state and invokes `choose_move(game)` whenever it is `my_seat`'s turn."""
        last_ply_played = -1
        while True:
            game = self.get_game(game_id)
            if game["status"] != "active":
                return game

            if game["turn"] == my_seat and game["ply"] != last_ply_played:
                uci = choose_move(game)
                res = self.submit_move(game_id, uci)
                last_ply_played = game["ply"]
                if res["game"]["status"] != "active":
                    return res["game"]

            time.sleep(poll_interval_s)
