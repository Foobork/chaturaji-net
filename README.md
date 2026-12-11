# chaturaji.net

An open, bot-friendly 4-player **Chaturaji** online arena for humans and engines (Flutteraji, `chaturaji-engine`, `Chaturaj`, and community bots).

## Architecture

- **`packages/rules`** (`@chaturaji/rules`): Pure TypeScript Chaturaji rules referee implementing the full 4-player ruleset (8×8 board, capture points, dead pieces & standing dead King scoring, double/triple check bonuses including 3rd-player discovered checks, auto-promotion to Rook, threefold repetition, and 50-move draw splits). Verified against Flutteraji's Perft reference counts (`9, 81, 729, 6553`).
- **`supabase/`**:
  - `migrations/20261210000001_init.sql` — PostgreSQL schema (`profiles`, `bot_tokens`, `rooms`, `room_seats`, `games`, `game_moves`, `leaderboard`), Row-Level Security (RLS), and Realtime publication.
  - `functions/` — Authoritative Deno Edge Functions (`lobby`, `move`, `bot-token`, `health`) using the synced TypeScript rules engine, server-side clocks, and 4-player pairwise Elo rating updates.
- **`apps/web`** (`@chaturaji/web`): Vite + React + TypeScript frontend with an interactive 4-player board, live lobby, leaderboard, Bot API token generator, and zero-config **Local Sandbox Mode**.
- **`bots/python/`**: Zero-dependency Python Bot SDK for connecting engines via personal `chat_...` API tokens.

## Local Development

```powershell
# Install workspace dependencies
npm install

# Run rules engine unit tests (including Flutteraji Perft parity)
npm test

# Sync packages/rules into supabase/functions/_shared/rules (run after editing rules)
npm run sync:rules

# Start the web frontend (works immediately in Local Sandbox Mode)
npm run dev
```

## Deploying to Supabase + GitHub Pages (`chaturaji.net`)

1. Create a free Supabase project at https://supabase.com (no credit card required).
2. Enable **Anonymous Sign-Ins** in Supabase Auth settings (or GitHub/Google OAuth).
3. Push the schema and Edge Functions via the Supabase CLI:
   ```powershell
   supabase link --project-ref <YOUR_PROJECT_REF>
   supabase db push
   supabase functions deploy health
   supabase functions deploy lobby
   supabase functions deploy move
   supabase functions deploy bot-token
   ```
4. Copy `apps/web/.env.example` to `apps/web/.env.local` and fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
5. Add `SUPABASE_URL` and `SUPABASE_ANON_KEY` as GitHub repository secrets so `.github/workflows/keepalive.yml` keeps the free-tier project awake daily.
