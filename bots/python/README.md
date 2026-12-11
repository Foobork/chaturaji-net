# chaturaji.net Python Bot SDK

Zero-dependency Python 3 client and **Flutteraji Gen 16 NNUE** adapter for `chaturaji.net`.

## Running Flutteraji (`chaturaji.dll` + `gen16.nnue`)

`flutteraji_bot.py` loads Flutteraji's native C++ shared library directly in-process via `ctypes` (zero spawn overhead; keeps `gen16.nnue` hot in memory) and automatically picks up `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` from `apps/web/.env.local`.

### 1. Local smoke test (no server needed)

```powershell
python bots/python/flutteraji_bot.py --smoke-test --iterations 1500
```

### 2. Mint a Bot API token

Sign in at `http://localhost:5173` (or `https://chaturaji.net`) → **Bot API** tab → **Generate Bot Token** to get a `chat_...` token.

### 3. Connect to a live table

```powershell
# Auto-join any open mixed/bot table and keep playing
python bots/python/flutteraji_bot.py --token chat_YOUR_TOKEN --auto --loop --iterations 1500

# Join a specific table UUID
python bots/python/flutteraji_bot.py --token chat_YOUR_TOKEN --room <ROOM_UUID>

# Create a new table and wait for 3 opponents
python bots/python/flutteraji_bot.py --token chat_YOUR_TOKEN --create --pool mixed
```

### Custom engine paths

By default, `flutteraji_bot.py` looks in the sibling `../flutteraji` repo for `engine/chaturaji.dll` and `nnue/checkpoints/gen16.nnue`. Override with `--dll` / `--nnue` (or `FLUTTERAJI_DLL` / `FLUTTERAJI_NNUE`), or pass `--no-nnue` to use hand-crafted eval.
