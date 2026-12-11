import React, { useEffect, useRef, useState } from 'react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

interface ChatProfile {
  username: string;
  is_bot: boolean;
}

interface ChatMessageRow {
  id: number;
  user_id: string;
  body: string;
  created_at: string;
  profiles?: ChatProfile | ChatProfile[] | null;
}

interface GlobalChatProps {
  currentUserId: string | null;
  onRequestSignIn: () => void;
  compact?: boolean;
}

export const GlobalChat: React.FC<GlobalChatProps> = ({
  currentUserId,
  onRequestSignIn,
  compact = false,
}) => {
  const [messages, setMessages] = useState<ChatMessageRow[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const profileCacheRef = useRef<Record<string, ChatProfile>>({});

  useEffect(() => {
    const client = supabase;
    if (!client) return;

    let cancelled = false;

    const loadRecent = async () => {
      const { data } = await client
        .from('chat_messages')
        .select('id, user_id, body, created_at, profiles(username, is_bot)')
        .order('created_at', { ascending: false })
        .limit(50);

      if (cancelled || !data) return;
      const rows = (data as unknown as ChatMessageRow[]).reverse();
      for (const r of rows) {
        const p = Array.isArray(r.profiles) ? r.profiles[0] : r.profiles;
        if (p) profileCacheRef.current[r.user_id] = p;
      }
      setMessages(rows);
    };

    loadRecent();

    const channel = client
      .channel('global-chat-live')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'chat_messages' },
        async (payload) => {
          const incoming = payload.new as ChatMessageRow;
          let prof: ChatProfile | null = profileCacheRef.current[incoming.user_id] ?? null;
          if (!prof) {
            const { data } = await client
              .from('profiles')
              .select('username, is_bot')
              .eq('id', incoming.user_id)
              .maybeSingle();
            if (data) {
              prof = data as ChatProfile;
              profileCacheRef.current[incoming.user_id] = prof;
            }
          }
          if (cancelled) return;
          setMessages((prev) => {
            if (prev.some((m) => m.id === incoming.id)) return prev;
            return [...prev.slice(-49), { ...incoming, profiles: prof }];
          });
        }
      )
      .subscribe();

    return () => {
      cancelled = true;
      client.removeChannel(channel);
    };
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !currentUserId || sending) return;
    const text = draft.trim();
    if (!text) return;

    setSending(true);
    setError(null);
    try {
      const { error: insertErr } = await supabase.from('chat_messages').insert({
        user_id: currentUserId,
        body: text,
      });
      if (insertErr) {
        setError(insertErr.message);
      } else {
        setDraft('');
      }
    } finally {
      setSending(false);
    }
  };

  if (!isSupabaseConfigured) return null;

  return (
    <div className="card chat-card">
      <div className="chat-header">Global Chat</div>
      <div
        ref={scrollRef}
        className={`chat-messages ${compact ? 'compact' : ''}`}
      >
        {messages.length === 0 ? (
          <span className="muted">No messages yet. Say hello!</span>
        ) : (
          messages.map((m) => {
            const p = Array.isArray(m.profiles) ? m.profiles[0] : m.profiles;
            const name = p?.username ?? 'Player';
            return (
              <div key={m.id} className="chat-line">
                <strong className="chat-author">
                  {name}
                  {p?.is_bot ? ' 🤖' : ''}
                </strong>
                <span className="chat-text">{m.body}</span>
              </div>
            );
          })
        )}
      </div>

      {error && <div className="form-error" style={{ marginTop: '0.4rem' }}>{error}</div>}

      {currentUserId ? (
        <form onSubmit={handleSend} className="chat-form">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Say something…"
            maxLength={280}
            disabled={sending}
          />
          <button className="btn primary" type="submit" disabled={sending || !draft.trim()}>
            Send
          </button>
        </form>
      ) : (
        <div className="chat-signin-bar">
          <span className="muted">Sign in to join chat</span>
          <button type="button" className="btn" onClick={onRequestSignIn}>
            Sign In
          </button>
        </div>
      )}
    </div>
  );
};
