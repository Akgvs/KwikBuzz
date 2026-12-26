const SNAPSHOT_KEY = 'krikbuzz_offline_snapshot_v1';
const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

async function request(path, { method = 'GET', token = '', body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const url = path.startsWith('http') ? path : `${API_BASE}${path}`;
  const res = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  signup: (payload) => request('/api/auth/signup', { method: 'POST', body: payload }),
  login: (payload) => request('/api/auth/login', { method: 'POST', body: payload }),
  logout: (token) => request('/api/auth/logout', { method: 'POST', token }),
  me: (token) => request('/api/auth/me', { token }),
  getMatches: () => request('/api/matches'),
  getBalls: (matchId, since = 0) => request(`/api/matches/${matchId}/balls?since=${since}`),
  getLeaderboard: (matchId) => request(`/api/matches/${matchId}/leaderboard`),
  getPredictions: (matchId, token) => request(`/api/matches/${matchId}/predictions`, { token }),
  placePrediction: (matchId, token, payload) =>
    request(`/api/matches/${matchId}/predictions`, { method: 'POST', token, body: payload }),
  getChat: (matchId) => request(`/api/matches/${matchId}/chat`),
  sendChat: (matchId, token, text) =>
    request(`/api/matches/${matchId}/chat`, { method: 'POST', token, body: { text } }),
  askMatch: (matchId, question) =>
    request(`/api/matches/${matchId}/ask`, { method: 'POST', body: { question } }),
  getSummaries: (matchId) => request(`/api/matches/${matchId}/summaries`),
  simulateBall: (matchId, token, payload = {}) =>
    request(`/api/matches/${matchId}/simulate`, { method: 'POST', token, body: payload }),
};

export function saveOfflineSnapshot(snapshot) {
  try {
    localStorage.setItem(
      SNAPSHOT_KEY,
      JSON.stringify({ ...snapshot, savedAt: new Date().toISOString() })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function loadOfflineSnapshot() {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
