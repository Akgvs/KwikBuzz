import { useState } from 'react';
import { Lock, Trophy } from 'lucide-react';
import { api } from '../lib/api.js';

const BUCKETS = ['0-5', '6-10', '11+'];

export default function PredictionsPanel({
  match,
  balls,
  user,
  token,
  predictions,
  leaderboard,
  ttlSeconds,
  onRequireAuth,
  onPredictionCreated,
}) {
  const [selectedBucket, setSelectedBucket] = useState('6-10');
  const [targetOver, setTargetOver] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!match) return null;

  // Determine whether the current over has already started
  const currentOverStarted = balls.some(
    (b) => b.innings === match.currentInnings && b.over === match.currentOver
  );
  const defaultOpenOver = Math.min(
    match.oversLimit,
    currentOverStarted ? match.currentOver + 1 : match.currentOver
  );
  const activeOver = targetOver ?? defaultOpenOver;
  const alreadyPredicted = predictions.find(
    (p) => p.innings === match.currentInnings && p.over === activeOver
  );

  async function handlePredict(e) {
    e.preventDefault();
    if (!user || !token) {
      onRequireAuth();
      return;
    }

    setError('');
    setSuccess('');
    setSubmitting(true);
    try {
      const res = await api.placePrediction(match.id, token, {
        innings: match.currentInnings,
        over: activeOver,
        bucket: selectedBucket,
      });
      onPredictionCreated(res.prediction);
      setSuccess(`Locked in "${selectedBucket}" for Innings ${match.currentInnings}, Over ${activeOver}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
          <h3 className="text-sm font-semibold text-white">Predict Next Over Runs</h3>
          <span className="rounded-md bg-slate-950 px-2 py-0.5 text-[11px] font-medium text-slate-400">
            10 pts exact · 3 pts adjacent
          </span>
        </div>

        <form onSubmit={handlePredict} className="mt-3 space-y-3">
          <div className="flex items-center justify-between gap-3 text-xs">
            <label htmlFor="pred-over" className="font-medium text-slate-300">
              Innings {match.currentInnings} · Target Over
            </label>
            <select
              id="pred-over"
              value={activeOver}
              onChange={(e) => setTargetOver(Number(e.target.value))}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-semibold tabular-nums text-white"
            >
              {[defaultOpenOver, Math.min(match.oversLimit, defaultOpenOver + 1), Math.min(match.oversLimit, defaultOpenOver + 2)]
                .filter((v, i, arr) => arr.indexOf(v) === i)
                .map((ov) => (
                  <option key={ov} value={ov}>
                    Over {ov}
                  </option>
                ))}
            </select>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {BUCKETS.map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => setSelectedBucket(b)}
                className={`rounded-lg border py-2.5 text-xs font-semibold tabular-nums transition ${
                  selectedBucket === b
                    ? 'border-emerald-400 bg-emerald-500 text-slate-950'
                    : 'border-slate-700 bg-slate-950 text-slate-200 hover:border-slate-600 hover:text-white'
                }`}
              >
                {b} runs
              </button>
            ))}
          </div>

          {alreadyPredicted ? (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              Your pick for Over {activeOver}: <strong>{alreadyPredicted.bucket}</strong>
              {alreadyPredicted.pointsAwarded != null &&
                ` (+${alreadyPredicted.pointsAwarded} pts)`}
            </div>
          ) : (
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-emerald-500 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              {user
                ? submitting
                  ? 'Submitting…'
                  : `Submit Pick for Over ${activeOver}`
                : 'Sign In to Predict'}
            </button>
          )}

          {error && (
            <div role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}
          {success && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              {success}
            </div>
          )}
        </form>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-white">Live Leaderboard</h3>
          </div>
          <span className="rounded-md bg-slate-950 px-2 py-0.5 text-[11px] tabular-nums text-slate-400">
            Redis TTL: {Math.round((ttlSeconds || 86400) / 60)}m
          </span>
        </div>

        {leaderboard.length === 0 ? (
          <p className="mt-3 text-xs text-slate-400">
            No scored predictions yet — complete an over to populate the rankings!
          </p>
        ) : (
          <ol className="mt-3 divide-y divide-slate-800/80">
            {leaderboard.map((entry) => (
              <li
                key={entry.userId}
                className="flex items-center justify-between py-2 text-sm"
              >
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-800 text-xs font-bold text-amber-300">
                    {entry.rank}
                  </span>
                  <span className="font-medium text-slate-100">{entry.name}</span>
                </div>
                <span className="font-mono text-xs font-bold tabular-nums text-emerald-400">
                  {entry.points} pts
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
