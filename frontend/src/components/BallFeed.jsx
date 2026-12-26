import { Sparkles } from 'lucide-react';

function outcomePill(ball) {
  if (ball.isWicket) return { label: 'W', cls: 'bg-rose-500 text-white' };
  if (ball.runsOffBat === 6) return { label: '6', cls: 'bg-emerald-500 text-slate-950' };
  if (ball.runsOffBat === 4) return { label: '4', cls: 'bg-sky-500 text-slate-950' };
  if (ball.extraType === 'wide') return { label: `${ball.totalRuns}wd`, cls: 'bg-amber-500/20 text-amber-300' };
  if (ball.extraType === 'noball') return { label: `${ball.totalRuns}nb`, cls: 'bg-amber-500/20 text-amber-300' };
  return { label: String(ball.totalRuns), cls: 'bg-slate-800 text-slate-200' };
}

export default function BallFeed({ balls, summaries }) {
  const reversed = [...balls].reverse();

  return (
    <div className="space-y-4">
      {summaries.length > 0 && (
        <div className="space-y-3" aria-label="Innings Summaries">
          {summaries.map((s) => (
            <div
              key={`${s.cycleNumber}-${s.innings}`}
              className="rounded-2xl border border-emerald-500/30 bg-emerald-950/20 p-4"
            >
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-400">
                <Sparkles className="h-4 w-4" />
                Innings {s.innings} AI Summary
              </div>
              <p className="mt-1.5 text-sm font-medium text-white">{s.summary}</p>
              <ul className="mt-2.5 space-y-1 text-xs text-slate-300">
                {s.highlights.map((h, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                    <span>{h}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {reversed.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-8 text-center">
          <p className="text-sm font-medium text-slate-300">Waiting for the next delivery</p>
          <p className="mt-1 text-xs text-slate-400">
            Live ball-by-ball commentary streams automatically every few seconds.
          </p>
        </div>
      ) : (
        <section className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Ball-by-Ball Feed
            </h2>
            <span className="font-mono text-xs tabular-nums text-slate-400">
              {reversed.length} deliveries
            </span>
          </div>
          <ul className="divide-y divide-slate-800/80" aria-label="Ball by ball commentary">
            {reversed.slice(0, 60).map((b) => {
              const pill = outcomePill(b);
              return (
                <li
                  key={b.seq}
                  className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-slate-800/30"
                >
                  <div className="flex flex-col items-center gap-1 pt-0.5">
                    <span
                      className={`inline-flex h-7 min-w-8 items-center justify-center rounded-md px-2 text-xs font-bold tabular-nums ${pill.cls}`}
                    >
                      {pill.label}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-slate-400">
                      {b.over - 1}.{b.ballInOver}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                      <span className="font-semibold text-slate-100">
                        {b.bowler} to {b.batter}
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-slate-400">
                        #{b.seq} · {b.score?.runs}/{b.score?.wickets}
                      </span>
                    </div>
                    <p className="mt-1 text-sm leading-relaxed text-slate-200">{b.commentary}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
