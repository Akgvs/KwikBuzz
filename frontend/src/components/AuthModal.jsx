import { useState } from 'react';
import { SignIn, SignUp } from '@clerk/react';
import { X } from 'lucide-react';
import { api } from '../lib/api.js';

export default function AuthModal({ isOpen, onClose, onAuthSuccess, hasClerk }) {
  const [mode, setMode] = useState('login'); // login | signup
  const [useClerkWidget, setUseClerkWidget] = useState(Boolean(hasClerk));
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!isOpen) return null;

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res =
        mode === 'signup'
          ? await api.signup({ email, password, name })
          : await api.login({ email, password });
      onAuthSuccess(res);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Sign in to Krikbuzz Live"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
    >
      <div className="relative w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close authentication modal"
          className="absolute right-4 top-4 rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>

        <h2 className="text-lg font-bold text-white">
          {mode === 'signup' ? 'Join Krikbuzz Live' : 'Sign in to Krikbuzz Live'}
        </h2>
        <p className="mt-1 text-xs text-slate-400">
          Predict overs, climb the leaderboard, and chat live with fans.
        </p>

        {hasClerk && (
          <div className="mt-3 flex gap-2 rounded-xl bg-slate-950 p-1 text-xs">
            <button
              type="button"
              onClick={() => setUseClerkWidget(true)}
              className={`flex-1 rounded-lg py-1.5 font-semibold transition ${
                useClerkWidget ? 'bg-emerald-500 text-slate-950' : 'text-slate-400'
              }`}
            >
              Clerk Sign-In
            </button>
            <button
              type="button"
              onClick={() => setUseClerkWidget(false)}
              className={`flex-1 rounded-lg py-1.5 font-semibold transition ${
                !useClerkWidget ? 'bg-emerald-500 text-slate-950' : 'text-slate-400'
              }`}
            >
              Email &amp; Password
            </button>
          </div>
        )}

        {hasClerk && useClerkWidget ? (
          <div className="mt-4 flex justify-center overflow-x-auto">
            {mode === 'signup' ? (
              <SignUp routing="hash" fallbackRedirectUrl="/" />
            ) : (
              <SignIn routing="hash" fallbackRedirectUrl="/" />
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-4 space-y-3">
            {mode === 'signup' && (
              <div>
                <label htmlFor="auth-name" className="block text-xs font-medium text-slate-300">
                  Name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Aarav"
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-slate-300">
                Email
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="fan@krikbuzz.live"
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="auth-pass" className="block text-xs font-medium text-slate-300">
                Password
              </label>
              <input
                id="auth-pass"
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min 6 characters"
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            {error && (
              <div role="alert" className="rounded-xl bg-rose-500/15 px-3 py-2 text-xs text-rose-300">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-emerald-500 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              {submitting ? 'Please wait…' : mode === 'signup' ? 'Create Fan Account' : 'Sign In'}
            </button>
          </form>
        )}

        <div className="mt-4 text-center text-xs text-slate-400">
          {mode === 'login' ? (
            <>
              New here?{' '}
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setError('');
                }}
                className="font-semibold text-emerald-400 hover:underline"
              >
                Create an account
              </button>
            </>
          ) : (
            <>
              Already have an account?{' '}
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                }}
                className="font-semibold text-emerald-400 hover:underline"
              >
                Sign in
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
