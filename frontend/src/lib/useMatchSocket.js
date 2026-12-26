import { useEffect, useRef, useState } from 'react';

export function useMatchSocket({
  matchId,
  token,
  lastSeq,
  onBall,
  onCommentary,
  onChat,
  onLeaderboard,
  onInningsSummary,
  onChatError,
}) {
  const [status, setStatus] = useState('connecting'); // connecting | live | reconnecting | offline
  const wsRef = useRef(null);
  const lastSeqRef = useRef(lastSeq);
  const handlersRef = useRef({
    onBall,
    onCommentary,
    onChat,
    onLeaderboard,
    onInningsSummary,
    onChatError,
  });

  lastSeqRef.current = lastSeq;
  handlersRef.current = {
    onBall,
    onCommentary,
    onChat,
    onLeaderboard,
    onInningsSummary,
    onChatError,
  };

  useEffect(() => {
    if (!matchId) return undefined;

    let cancelled = false;
    let attempt = 0;
    let reconnectTimer = null;

    function connect() {
      if (cancelled) return;
      if (!navigator.onLine) {
        setStatus('offline');
        return;
      }

      setStatus(attempt === 0 ? 'connecting' : 'reconnecting');
      const explicitWs = (import.meta.env.VITE_WS_URL || '').replace(/\/+$/, '');
      const apiBase = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
      const wsOrigin = explicitWs
        ? explicitWs
        : apiBase
          ? apiBase.replace(/^http/i, 'ws')
          : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;

      const params = new URLSearchParams({
        matchId,
        since: String(lastSeqRef.current || 0),
      });
      if (token) params.set('token', token);

      const ws = new WebSocket(`${wsOrigin}/ws?${params.toString()}`);
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        setStatus('live');
      };

      ws.onmessage = (event) => {
        let data;
        try {
          data = JSON.parse(event.data);
        } catch {
          return;
        }

        const h = handlersRef.current;
        if (data.type === 'ball') h.onBall?.(data);
        else if (data.type === 'ball_commentary') h.onCommentary?.(data);
        else if (data.type === 'chat') h.onChat?.(data);
        else if (data.type === 'leaderboard_update') h.onLeaderboard?.(data);
        else if (data.type === 'innings_summary') h.onInningsSummary?.(data);
        else if (data.type === 'chat_error') h.onChatError?.(data);
      };

      ws.onclose = () => {
        if (cancelled) return;
        attempt += 1;
        setStatus(navigator.onLine ? 'reconnecting' : 'offline');
        const delay = Math.min(10_000, 1000 * 2 ** Math.min(attempt - 1, 3));
        reconnectTimer = setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws.close();
      };
    }

    const handleOnline = () => {
      if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
        connect();
      }
    };
    const handleOffline = () => setStatus('offline');

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    connect();

    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [matchId, token]);

  function sendChat(text, overrideToken = '') {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'chat_send',
          text,
          ...(overrideToken ? { token: overrideToken } : {}),
        })
      );
      return true;
    }
    return false;
  }

  return { status, sendChat };
}
