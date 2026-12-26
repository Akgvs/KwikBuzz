import { useState } from 'react';
import { Send } from 'lucide-react';
import { api } from '../lib/api.js';

export default function ChatPanel({
  matchId,
  messages,
  user,
  token,
  getFreshToken,
  wsStatus,
  sendWsChat,
  chatError,
  onClearChatError,
  onRequireAuth,
}) {
  const [text, setText] = useState('');
  const [localError, setLocalError] = useState('');
  const [sending, setSending] = useState(false);

  const visibleError = localError || chatError;

  async function handleSend(e) {
    e.preventDefault();
    const clean = text.trim();
    if (!clean) return;

    setLocalError('');
    onClearChatError?.();

    const activeToken = (await getFreshToken?.().catch(() => '')) || token;
    if (!user && !activeToken) {
      onRequireAuth();
      return;
    }
    if (!activeToken) {
      setLocalError('Session is still syncing — please try again in a moment.');
      return;
    }

    // Primary: send directly via WebSocket when live
    if (wsStatus === 'live' && sendWsChat?.(clean, activeToken)) {
      setText('');
      return;
    }

    // Fallback: HTTP POST /api/matches/:id/chat
    setSending(true);
    try {
      await api.sendChat(matchId, activeToken, clean);
      setText('');
    } catch (err) {
      setLocalError(err.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex h-[460px] flex-col rounded-xl border border-slate-800 bg-slate-900 lg:h-[520px]">
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <span
            className={`h-2 w-2 rounded-full ${
              wsStatus === 'live' ? 'bg-emerald-400' : 'bg-amber-400'
            }`}
          />
          <h3 className="text-sm font-semibold text-white">Fan Chat</h3>
        </div>
        <span className="rounded-md bg-slate-950 px-2 py-0.5 text-[11px] text-slate-400">
          5 msgs / 10s · AI moderated
        </span>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto p-4" aria-live="polite">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <p className="text-xs font-medium text-slate-300">No messages yet</p>
            <p className="mt-1 text-xs text-slate-400">
              Start the conversation with other live fans.
            </p>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className="rounded-lg border border-slate-800/70 bg-slate-950/70 px-3 py-2 text-sm"
            >
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span className="font-semibold text-emerald-400">{m.userName}</span>
                <span className="tabular-nums">
                  {new Date(m.createdAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
              <p className="mt-0.5 text-slate-100">{m.text}</p>
            </div>
          ))
        )}
      </div>

      {visibleError && (
        <div
          role="alert"
          className="mx-3 mb-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
        >
          {visibleError}
        </div>
      )}

      <form onSubmit={handleSend} className="flex gap-2 border-t border-slate-800 p-3">
        <label htmlFor="chat-input" className="sr-only">
          Send a chat message
        </label>
        <input
          id="chat-input"
          type="text"
          maxLength={400}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={user ? 'Type a message…' : 'Sign in to join fan chat…'}
          className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={sending}
          aria-label="Send message"
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
