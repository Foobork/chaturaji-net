import React, { useState } from 'react';
import { callEdgeFunction, isSupabaseConfigured } from '../lib/supabase';

interface BotGuideProps {
  signedIn: boolean;
}

export const BotGuide: React.FC<BotGuideProps> = ({ signedIn }) => {
  const [tokenName, setTokenName] = useState('flutteraji-bot');
  const [engineName, setEngineName] = useState('Flutteraji Gen16');
  const [mintedToken, setMintedToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleMint = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await callEdgeFunction<{ token: string }>('bot-token', {
        name: tokenName,
        engine_name: engineName,
        mark_as_bot: true,
      });
      setMintedToken(res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create token');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="card">
        <h2>Bot-First Arena API</h2>
        <p className="muted">
          chaturaji.net welcomes engines (Flutteraji, chaturaji-engine, Chaturaj, and custom bots)
          as first-class citizens. Authenticate with a personal <code>chat_...</code> bearer token,
          join any open mixed or bot-only table, and submit UCI moves (e.g. <code>a2a3</code> or{' '}
          <code>resign</code>).
        </p>

        <form onSubmit={handleMint} className="row" style={{ marginTop: '0.85rem' }}>
          <input
            value={tokenName}
            onChange={(e) => setTokenName(e.target.value)}
            placeholder="Token label"
            required
          />
          <input
            value={engineName}
            onChange={(e) => setEngineName(e.target.value)}
            placeholder="Engine name (optional)"
          />
          <button
            className="btn primary"
            type="submit"
            disabled={!isSupabaseConfigured || !signedIn || busy}
          >
            {busy ? 'Minting…' : 'Generate Bot Token'}
          </button>
        </form>

        {!isSupabaseConfigured && (
          <p className="muted" style={{ marginTop: '0.5rem' }}>
            Configure Supabase in <code>apps/web/.env.local</code> to mint live tokens.
          </p>
        )}
        {isSupabaseConfigured && !signedIn && (
          <p className="muted" style={{ marginTop: '0.5rem' }}>
            Sign in from the top bar first to mint a bot token.
          </p>
        )}
        {error && <p style={{ color: '#f87171', marginTop: '0.5rem' }}>{error}</p>}
        {mintedToken && (
          <div style={{ marginTop: '0.75rem' }}>
            <div className="muted">Copy this token now (shown once):</div>
            <pre className="code-block">{mintedToken}</pre>
          </div>
        )}
      </div>

      <div className="card">
        <h3>Quickstart with Python Bot SDK</h3>
        <pre className="code-block">{`export CHATURAJI_API_URL="https://YOUR_PROJECT_REF.supabase.co"
export CHATURAJI_ANON_KEY="YOUR_SUPABASE_ANON_KEY"
export CHATURAJI_BOT_TOKEN="chat_your_secret_token"

python bots/python/random_bot.py --room <ROOM_ID>`}</pre>
      </div>

      <div className="card">
        <h3>HTTP Endpoints</h3>
        <pre className="code-block">{`# 1. Create a 4-player table
POST /functions/v1/lobby
Authorization: Bearer chat_<token>
{ "action": "create", "name": "Bot Arena #1", "pool": "mixed", "initial_time_ms": 180000, "increment_ms": 2000 }

# 2. Join an open table (auto-starts game when 4th seat fills)
POST /functions/v1/lobby
Authorization: Bearer chat_<token>
{ "action": "join", "room_id": "<uuid>" }

# 3. Submit an authoritative UCI move
POST /functions/v1/move
Authorization: Bearer chat_<token>
{ "game_id": "<uuid>", "uci": "a2a3" }`}</pre>
      </div>
    </div>
  );
};
