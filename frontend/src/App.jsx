import { useCallback, useEffect, useState } from 'react';
import { Show, UserButton } from '@clerk/react';
import { LogOut, Play, User as UserIcon } from 'lucide-react';
import { api, loadOfflineSnapshot, saveOfflineSnapshot } from './lib/api.js';
import { useMatchSocket } from './lib/useMatchSocket.js';
import Scoreboard from './components/Scoreboard.jsx';
import BallFeed from './components/BallFeed.jsx';
import PredictionsPanel from './components/PredictionsPanel.jsx';
import ChatPanel from './components/ChatPanel.jsx';
import AskPanel from './components/AskPanel.jsx';
import AuthModal from './components/AuthModal.jsx';

const MOBILE_TABS = [
  { id: 'feed', label: 'Live Feed' },
  { id: 'predict', label: 'Predict' },
  { id: 'chat', label: 'Chat' },
  { id: 'ask', label: 'Ask AI' },
];

const SIDE_TABS = [
  { id: 'predict', label: 'Predict' },
  { id: 'chat', label: 'Fan Chat' },
  { id: 'ask', label: 'Ask AI' },
];

export default function App({ hasClerk = false, clerkAuth = null }) {
  const [tab, setTab] = useState('feed');
  const [sideTab, setSideTab] = useState('predict');
  const [match, setMatch] = useState(null);
  const [balls, setBalls] = useState([]);
  const [predictions, setPredictions] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [ttlSeconds, setTtlSeconds] = useState(86400);
  const [chatMessages, setChatMessages] = useState([]);
  const [summaries, setSummaries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [isOfflineCached, setIsOfflineCached] = useState(false);

  const [token, setToken] = useState(() => localStorage.getItem('krikbuzz_token') || '');
  const [user, setUser] = useState(() => {
    try {
      const raw = localStorage.getItem('krikbuzz_user');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [chatError, setChatError] = useState('');
  const [alertsEnabled, setAlertsEnabled] = useState(false);

  const lastSeq = balls.length > 0 ? balls[balls.length - 1].seq : 0;

  const getFreshToken = useCallback(async () => {
    if (clerkAuth?.isSignedIn && clerkAuth?.getToken) {
      const fresh = await clerkAuth.getToken();
      if (fresh) {
        setToken(fresh);
        localStorage.setItem('krikbuzz_token', fresh);
        return fresh;
      }
    }
    return token;
  }, [clerkAuth?.isSignedIn, clerkAuth?.getToken, token]);

  // Sync Clerk Core 3 session token and refresh every 45s (Clerk JWTs expire in 60s)
  useEffect(() => {
    if (!clerkAuth?.isLoaded) return;
    if (!clerkAuth.isSignedIn) return;

    setAuthModalOpen(false);
    if (clerkAuth.clerkUser) {
      const c = clerkAuth.clerkUser;
      const fallbackName =
        c.fullName ||
        [c.firstName, c.lastName].filter(Boolean).join(' ') ||
        c.username ||
        'Cricket Fan';
      const fallbackEmail = c.primaryEmailAddress?.emailAddress || '';
      setUser((prev) =>
        prev ?? {
          id: c.id,
          clerkId: c.id,
          name: fallbackName,
          email: fallbackEmail,
          role: 'fan',
        }
      );
    }

    let cancelled = false;
    async function syncSession() {
      try {
        const clerkJwt = await clerkAuth.getToken();
        if (!clerkJwt || cancelled) return;
        setToken(clerkJwt);
        localStorage.setItem('krikbuzz_token', clerkJwt);
        const { user: syncedUser } = await api.me(clerkJwt);
        if (!cancelled) {
          setUser(syncedUser);
          localStorage.setItem('krikbuzz_user', JSON.stringify(syncedUser));
        }
      } catch (err) {
        if (!cancelled) {
          console.error('[auth] Clerk session sync error:', err?.message || err);
        }
      }
    }

    syncSession();
    const refreshId = setInterval(syncSession, 45_000);
    return () => {
      cancelled = true;
      clearInterval(refreshId);
    };
  }, [clerkAuth?.isLoaded, clerkAuth?.isSignedIn, clerkAuth?.userId]);

  // Initial data load with offline PWA snapshot fallback
  useEffect(() => {
    let cancelled = false;
    async function bootstrap() {
      setLoading(true);
      setError('');
      try {
        const [matchesRes, ballsRes, lbRes, chatRes, sumRes] = await Promise.all([
          api.getMatches(),
          api.getBalls('demo', 0),
          api.getLeaderboard('demo'),
          api.getChat('demo'),
          api.getSummaries('demo'),
        ]);
        if (cancelled) return;
        const demoMatch = matchesRes.matches[0] || null;
        setMatch(demoMatch);
        setBalls(ballsRes.balls || []);
        setLeaderboard(lbRes.leaderboard || []);
        setTtlSeconds(lbRes.ttlSeconds || 86400);
        setChatMessages(chatRes.messages || []);
        setSummaries(sumRes.summaries || []);
        setIsOfflineCached(false);
      } catch (err) {
        if (cancelled) return;
        const cached = loadOfflineSnapshot();
        if (cached?.match) {
          setMatch(cached.match);
          setBalls(cached.balls || []);
          setLeaderboard(cached.leaderboard || []);
          setSummaries(cached.summaries || []);
          setIsOfflineCached(true);
        } else {
          setError(err.message || 'Unable to connect to Krikbuzz Live');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  // Load user's predictions when signed in
  useEffect(() => {
    if (!token || !match?.id) return;
    api
      .getPredictions(match.id, token)
      .then((res) => setPredictions(res.predictions || []))
      .catch(() => {});
  }, [token, match?.id]);

  // Persist offline PWA snapshot whenever scorecard updates
  useEffect(() => {
    if (!match) return;
    saveOfflineSnapshot({
      match,
      balls: balls.slice(-40),
      leaderboard,
      summaries,
    });
  }, [match, balls, leaderboard, summaries]);

  const notifyWicket = useCallback(
    (ball) => {
      if (!alertsEnabled || !ball.isWicket || typeof Notification === 'undefined') return;
      if (Notification.permission !== 'granted') return;
      const title = `WICKET! ${ball.playerOut || ball.batter} is out`;
      const body = `${ball.bowler} strikes (${ball.wicketKind || 'out'}) · ${ball.score?.runs}/${ball.score?.wickets} (${ball.score?.overs})`;
      if (navigator.serviceWorker?.controller) {
        navigator.serviceWorker.ready
          .then((reg) => reg.showNotification(title, { body }))
          .catch(() => new Notification(title, { body }));
      } else {
        new Notification(title, { body });
      }
    },
    [alertsEnabled]
  );

  const { status: wsStatus, sendChat: sendWsChat } = useMatchSocket({
    matchId: 'demo',
    token,
    lastSeq,
    onBall: (ball) => {
      setIsOfflineCached(false);
      setBalls((prev) => {
        if (prev.some((b) => b.seq === ball.seq)) return prev;
        return [...prev, ball].slice(-250);
      });
      setMatch((prev) => {
        if (!prev) return prev;
        const inningsChanged = prev.currentInnings !== ball.innings;
        return {
          ...prev,
          currentInnings: ball.innings,
          currentOver: Math.min(prev.oversLimit, Math.floor((ball.score?.legalBalls || 0) / 6) + 1),
          runs: ball.score?.runs ?? prev.runs,
          wickets: ball.score?.wickets ?? prev.wickets,
          legalBalls: ball.score?.legalBalls ?? prev.legalBalls,
          overs: ball.score?.overs ?? prev.overs,
          runRate: ball.score?.runRate ?? prev.runRate,
          lastSeq: ball.seq,
          ...(inningsChanged
            ? {
                battingTeam: prev.bowlingTeam,
                bowlingTeam: prev.battingTeam,
              }
            : {}),
        };
      });
      notifyWicket(ball);
    },
    onCommentary: ({ seq, commentary }) => {
      setBalls((prev) =>
        prev.map((b) => (b.seq === seq ? { ...b, commentary } : b))
      );
    },
    onChat: (msg) => {
      setChatMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        return [...prev, msg].slice(-100);
      });
    },
    onLeaderboard: (payload) => {
      if (payload.leaderboard) setLeaderboard(payload.leaderboard);
      if (payload.ttlSeconds) setTtlSeconds(payload.ttlSeconds);
    },
    onInningsSummary: (summary) => {
      setSummaries((prev) => {
        const filtered = prev.filter(
          (s) => !(s.cycleNumber === summary.cycleNumber && s.innings === summary.innings)
        );
        return [...filtered, summary].sort((a, b) => a.innings - b.innings);
      });
    },
    onChatError: (err) => {
      setChatError(err.error || 'Message rejected');
    },
  });

  function handleAuthSuccess({ token: newToken, user: newUser }) {
    setToken(newToken);
    setUser(newUser);
    localStorage.setItem('krikbuzz_token', newToken);
    localStorage.setItem('krikbuzz_user', JSON.stringify(newUser));
  }

  async function handleLogout() {
    if (token) {
      await api.logout(token).catch(() => {});
    }
    setToken('');
    setUser(null);
    setPredictions([]);
    localStorage.removeItem('krikbuzz_token');
    localStorage.removeItem('krikbuzz_user');
    if (clerkAuth?.signOut) {
      await clerkAuth.signOut().catch(() => {});
    }
  }

  async function handleToggleAlerts() {
    if (typeof Notification === 'undefined') return;
    if (!alertsEnabled && Notification.permission === 'default') {
      const perm = await Notification.requestPermission();
      if (perm === 'granted') setAlertsEnabled(true);
      return;
    }
    if (Notification.permission === 'granted') {
      setAlertsEnabled((v) => !v);
    }
  }

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#090d16]/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500 text-xs font-extrabold tracking-tight text-slate-950">
              KB
            </span>
            <div className="flex min-w-0 items-center gap-2.5">
              <h1 className="truncate text-sm font-bold tracking-tight text-white sm:text-base">
                Krikbuzz Live
              </h1>
              {match && (
                <span className="hidden rounded-md border border-slate-800 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-300 sm:inline-flex">
                  {match.battingTeam} vs {match.bowlingTeam} · {match.format}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {user?.role === 'admin' && match && (
              <button
                type="button"
                onClick={() => api.simulateBall(match.id, token).catch(() => {})}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
              >
                <Play className="h-3.5 w-3.5" />
                Ball
              </button>
            )}

            {hasClerk ? (
              <>
                <Show when="signed-in">
                  <div className="flex items-center gap-2">
                    {user && (
                      <span className="hidden items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 sm:inline-flex">
                        <UserIcon className="h-3.5 w-3.5 text-emerald-400" />
                        <span className="max-w-[110px] truncate">{user.name}</span>
                      </span>
                    )}
                    <UserButton />
                  </div>
                </Show>
                <Show when="signed-out">
                  {user ? (
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200">
                        <UserIcon className="h-3.5 w-3.5 text-emerald-400" />
                        <span className="max-w-[110px] truncate">{user.name}</span>
                      </span>
                      <button
                        type="button"
                        onClick={handleLogout}
                        aria-label="Sign out"
                        title="Sign out"
                        className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-400 transition hover:border-slate-700 hover:text-white"
                      >
                        <LogOut className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setAuthModalOpen(true)}
                      className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
                    >
                      Sign In
                    </button>
                  )}
                </Show>
              </>
            ) : user ? (
              <div className="flex items-center gap-1.5">
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200">
                  <UserIcon className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="max-w-[110px] truncate">{user.name}</span>
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  aria-label="Sign out"
                  title="Sign out"
                  className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-400 transition hover:border-slate-700 hover:text-white"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-12 pt-5 sm:px-6">
        {loading ? (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12" aria-busy="true">
            <div className="space-y-4 lg:col-span-7">
              <div className="h-48 animate-pulse rounded-xl bg-slate-900" />
              <div className="h-72 animate-pulse rounded-xl bg-slate-900" />
            </div>
            <div className="space-y-4 lg:col-span-5">
              <div className="h-10 animate-pulse rounded-xl bg-slate-900" />
              <div className="h-80 animate-pulse rounded-xl bg-slate-900" />
            </div>
          </div>
        ) : error ? (
          <div role="alert" className="mx-auto max-w-md rounded-xl border border-rose-500/40 bg-rose-500/10 p-6 text-center">
            <p className="text-sm font-semibold text-rose-300">{error}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-3 rounded-lg bg-rose-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-400"
            >
              Retry
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Primary Workspace Column: Live Telemetry & Commentary */}
            <div className="space-y-4 lg:col-span-7">
              <Scoreboard
                match={match}
                recentBalls={balls}
                wsStatus={wsStatus}
                alertsEnabled={alertsEnabled}
                onToggleAlerts={handleToggleAlerts}
                isOfflineCached={isOfflineCached}
              />

              {/* Mobile-only 4-tab bar */}
              <nav
                role="tablist"
                aria-label="Match sections"
                className="grid grid-cols-4 gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1 lg:hidden"
              >
                {MOBILE_TABS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={tab === t.id}
                    onClick={() => setTab(t.id)}
                    className={`rounded-lg py-2 text-xs font-semibold transition ${
                      tab === t.id
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </nav>

              {/* Desktop always shows BallFeed; Mobile shows active tab */}
              <div className="hidden lg:block">
                <BallFeed balls={balls} summaries={summaries} />
              </div>

              <div className="lg:hidden">
                {tab === 'feed' && <BallFeed balls={balls} summaries={summaries} />}
                {tab === 'predict' && (
                  <PredictionsPanel
                    match={match}
                    balls={balls}
                    user={user}
                    token={token}
                    predictions={predictions}
                    leaderboard={leaderboard}
                    ttlSeconds={ttlSeconds}
                    onRequireAuth={() => setAuthModalOpen(true)}
                    onPredictionCreated={(p) => setPredictions((prev) => [...prev, p])}
                  />
                )}
                {tab === 'chat' && (
                  <ChatPanel
                    matchId={match?.id || 'demo'}
                    messages={chatMessages}
                    user={user}
                    token={token}
                    getFreshToken={getFreshToken}
                    wsStatus={wsStatus}
                    sendWsChat={sendWsChat}
                    chatError={chatError}
                    onClearChatError={() => setChatError('')}
                    onRequireAuth={() => setAuthModalOpen(true)}
                  />
                )}
                {tab === 'ask' && <AskPanel matchId={match?.id || 'demo'} />}
              </div>
            </div>

            {/* Desktop SaaS Interactive Rail: Predictions, Chat & Grounded AI */}
            <aside className="hidden space-y-4 lg:sticky lg:top-18 lg:col-span-5 lg:block lg:self-start">
              <nav
                role="tablist"
                aria-label="Interactive match tools"
                className="grid grid-cols-3 gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1"
              >
                {SIDE_TABS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={sideTab === t.id}
                    onClick={() => setSideTab(t.id)}
                    className={`rounded-lg py-2 text-xs font-semibold transition ${
                      sideTab === t.id
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </nav>

              {sideTab === 'predict' && (
                <PredictionsPanel
                  match={match}
                  balls={balls}
                  user={user}
                  token={token}
                  predictions={predictions}
                  leaderboard={leaderboard}
                  ttlSeconds={ttlSeconds}
                  onRequireAuth={() => setAuthModalOpen(true)}
                  onPredictionCreated={(p) => setPredictions((prev) => [...prev, p])}
                />
              )}
              {sideTab === 'chat' && (
                <ChatPanel
                  matchId={match?.id || 'demo'}
                  messages={chatMessages}
                  user={user}
                  token={token}
                  getFreshToken={getFreshToken}
                  wsStatus={wsStatus}
                  sendWsChat={sendWsChat}
                  chatError={chatError}
                  onClearChatError={() => setChatError('')}
                  onRequireAuth={() => setAuthModalOpen(true)}
                />
              )}
              {sideTab === 'ask' && <AskPanel matchId={match?.id || 'demo'} />}
            </aside>
          </div>
        )}
      </main>

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthSuccess={handleAuthSuccess}
        hasClerk={hasClerk}
      />
    </div>
  );
}
