import React, { useState } from 'react';
import { callEdgeFunction, supabase } from '../lib/supabase';

interface AuthModalProps {
  mode: 'signin' | 'register';
  onSwitchMode: (mode: 'signin' | 'register') => void;
  onClose: () => void;
  onSuccess: () => void;
}

function toInternalEmail(username: string): string {
  return `${username.trim().toLowerCase()}@users.chaturaji.local`;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  mode,
  onSwitchMode,
  onClose,
  onSuccess,
}) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isBot, setIsBot] = useState(false);
  const [engineName, setEngineName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setError(null);

    const cleanUser = username.trim();
    if (!/^[a-zA-Z0-9_-]{3,24}$/.test(cleanUser)) {
      setError('Username must be 3–24 characters (letters, numbers, _ or -).');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }

    if (mode === 'register' && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'register') {
        await callEdgeFunction('auth-register', {
          username: cleanUser,
          password,
          is_bot: isBot,
          ...(isBot && engineName.trim() ? { engine_name: engineName.trim() } : {}),
        });
      }

      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: toInternalEmail(cleanUser),
        password,
      });

      if (signInErr) {
        setError('Invalid username or password.');
        return;
      }

      onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: '0.9rem' }}>
          <h2 style={{ margin: 0, fontSize: '1.1rem' }}>
            {mode === 'signin' ? 'Sign In' : 'Create Account'}
          </h2>
          <button type="button" className="btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="stack">
          <label className="field">
            <span>Username</span>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. Magnus4P"
              autoComplete="username"
              autoFocus
              required
            />
          </label>

          <label className="field">
            <span>Password</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              required
            />
          </label>

          {mode === 'register' && (
            <>
              <label className="field">
                <span>Confirm Password</span>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repeat password"
                  autoComplete="new-password"
                  required
                />
              </label>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={isBot}
                  onChange={(e) => setIsBot(e.target.checked)}
                />
                <span>Register as a Bot account</span>
              </label>

              {isBot && (
                <label className="field">
                  <span>Engine Name (optional)</span>
                  <input
                    value={engineName}
                    onChange={(e) => setEngineName(e.target.value)}
                    placeholder="e.g. Flutteraji Gen16"
                  />
                </label>
              )}
            </>
          )}

          {error && <div className="form-error">{error}</div>}

          <button className="btn primary" type="submit" disabled={busy}>
            {busy
              ? mode === 'signin'
                ? 'Signing in…'
                : 'Creating account…'
              : mode === 'signin'
                ? 'Sign In'
                : 'Create Account'}
          </button>

          <div className="muted" style={{ textAlign: 'center', marginTop: '0.2rem' }}>
            {mode === 'signin' ? (
              <>
                Need an account?{' '}
                <a
                  href="#register"
                  onClick={(e) => {
                    e.preventDefault();
                    setError(null);
                    onSwitchMode('register');
                  }}
                >
                  Register
                </a>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <a
                  href="#signin"
                  onClick={(e) => {
                    e.preventDefault();
                    setError(null);
                    onSwitchMode('signin');
                  }}
                >
                  Sign In
                </a>
              </>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
