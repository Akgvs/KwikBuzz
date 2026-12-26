import { Bell, BellOff, Wifi, WifiOff, RefreshCw } from 'lucide-react';

function ballBadgeStyle(ball) {
  if (ball.isWicket) return 'bg-rose-500 text-white border-rose-400';
  if (ball.runsOffBat === 6) return 'bg-emerald-500 text-slate-950 border-emerald-300';
  if (ball.runsOffBat === 4) return 'bg-sky-500 text-slate-950 border-sky-300';
  if (ball.extraType) return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  return 'bg-slate-800 text-slate-200 border-slate-700';
}

function ballLabel(ball) {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return `${ball.totalRuns}wd`;
  if (ball.extraType === 'noball') return `${ball.totalRuns}nb`;
  return String(ball.totalRuns);
}

export default function Scoreboard({
  match,
  recentBalls,
  wsStatus,
  alertsEnabled,
  onToggleAlerts,
  isOfflineCached,
}) {
  if (!match) return null;

  const lastBall = recentBalls[recentBalls.length - 1];
  const runsNeeded =
    match.targetRuns != null ? Math.max(0, match.targetRuns - match.runs) : null;
  const ballsLeft = Math.max(0, match.oversLimit * 6 - match.legalBalls);
  const reqRate =
    runsNeeded != null && ballsLeft > 0 ? ((runsNeeded * 6) / ballsLeft).toFixed(2) : null;

  return (
    <section
      aria-label="Live Scoreboard"
      aria-live="polite"
      className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3 text-xs text-slate-400">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 font-semibold text-rose-400">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-500" />
            INNINGS {match.currentInnings}
          </span>
          <span className="truncate font-medium text-slate-200">{match.title}</span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleAlerts}
            aria-pressed={alertsEnabled}
            title="Toggle wicket notifications"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
              alertsEnabled
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-600 hover:text-white'
            }`}
          >
            {alertsEnabled ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{alertsEnabled ? 'Alerts On' : 'Alerts'}</span>
          </button>

          <span
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium ${
              wsStatus === 'live'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : wsStatus === 'offline'
                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                  : 'border-sky-500/30 bg-sky-500/10 text-sky-300'
            }`}
          >
            {wsStatus === 'live' ? (
              <Wifi className="h-3.5 w-3.5" />
            ) : wsStatus === 'offline' ? (
              <WifiOff className="h-3.5 w-3.5" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            )}
            <span className="capitalize">{wsStatus}</span>
          </span>
        </div>
      </div>

      {isOfflineCached && (
        <p className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-300">
          Offline mode — showing last cached scorecard snapshot.
        </p>
      )}

      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
            {match.battingTeam} vs {match.bowlingTeam}
          </div>
          <div className="mt-1 flex items-baseline gap-2.5 tabular-nums">
            <span className="font-display text-4xl font-bold tracking-tight text-white sm:text-5xl">
              {match.runs}/{match.wickets}
            </span>
            <span className="text-base font-semibold text-slate-300">({match.overs} ov)</span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 tabular-nums sm:flex sm:items-center sm:gap-3">
          <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-left sm:text-right">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">CRR</div>
            <div className="text-sm font-bold text-white">{match.runRate.toFixed(2)}</div>
          </div>
          {match.targetRuns != null && (
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-left sm:text-right">
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                Target{reqRate ? ' · RRR' : ''}
              </div>
              <div className="text-sm font-bold text-emerald-300">
                {match.targetRuns}
                {reqRate ? ` · ${reqRate}` : ''}
              </div>
            </div>
          )}
        </div>
      </div>

      {runsNeeded != null && (
        <div className="mt-3 text-xs font-medium text-emerald-300">
          {match.battingTeam} needs {runsNeeded} run{runsNeeded === 1 ? '' : 's'} from {ballsLeft} ball
          {ballsLeft === 1 ? '' : 's'}
        </div>
      )}

      {lastBall && (
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3 text-xs text-slate-300">
          <div>
            <span className="text-slate-400">At crease:</span>{' '}
            <span className="font-semibold text-white">{lastBall.batter}*</span> &amp;{' '}
            <span>{lastBall.nonStriker}</span>
          </div>
          <div>
            <span className="text-slate-400">Bowling:</span>{' '}
            <span className="font-semibold text-white">{lastBall.bowler}</span>
          </div>
        </div>
      )}

      <div className="mt-3 flex items-center gap-1.5 overflow-x-auto pb-0.5">
        <span className="mr-1 shrink-0 text-[11px] font-medium uppercase tracking-wide text-slate-400">
          Recent:
        </span>
        {recentBalls.length === 0 ? (
          <span className="text-xs text-slate-400">Waiting for first ball…</span>
        ) : (
          recentBalls.slice(-8).map((b) => (
            <span
              key={b.seq}
              className={`inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-md border px-2 text-xs font-bold tabular-nums ${ballBadgeStyle(b)}`}
            >
              {ballLabel(b)}
            </span>
          ))
        )}
      </div>
    </section>
  );
}
