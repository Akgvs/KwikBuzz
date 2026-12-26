import { useState } from 'react';
import { Bot, Mic, MicOff, Send } from 'lucide-react';
import { api } from '../lib/api.js';

const SUGGESTIONS = [
  'Who is the top scorer?',
  'Who took the most wickets?',
  'What is the current run rate?',
  'What was the ball speed?',
];

export default function AskPanel({ matchId }) {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');

  const SpeechRecognition =
    typeof window !== 'undefined' &&
    (window.SpeechRecognition || window.webkitSpeechRecognition);

  async function submitQuestion(qText) {
    const clean = qText.trim();
    if (!clean) return;
    setError('');
    setLoading(true);
    try {
      const res = await api.askMatch(matchId, clean);
      setHistory((prev) => [
        { id: Date.now(), question: clean, answer: res.answer, mode: res.mode },
        ...prev,
      ]);
      setQuestion('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function handleVoiceAsk() {
    if (!SpeechRecognition) {
      setError('Voice input is not supported in this browser.');
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    setListening(true);
    setError('');

    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      setQuestion(transcript);
      if (transcript) submitQuestion(transcript);
    };
    recognition.onerror = () => {
      setListening(false);
      setError('Could not capture voice input. Try typing your question.');
    };
    recognition.onend = () => setListening(false);
    recognition.start();
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-white">Ask the Match</h3>
          </div>
          <span className="rounded-md bg-slate-950 px-2 py-0.5 text-[11px] font-medium text-emerald-400">
            Grounded AI
          </span>
        </div>
        <p className="mt-2.5 text-xs text-slate-400">
          Answers strictly from recorded ball-by-ball data. Refuses unverified facts.
        </p>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              disabled={loading}
              onClick={() => submitQuestion(s)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-300 transition hover:border-emerald-500/60 hover:text-white disabled:opacity-50"
            >
              {s}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitQuestion(question);
          }}
          className="mt-3 flex gap-2"
        >
          <label htmlFor="ask-input" className="sr-only">
            Ask a question about the match
          </label>
          <input
            id="ask-input"
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask about top scorer, wickets, run rate…"
            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={handleVoiceAsk}
            aria-label="Voice Ask"
            title="Voice Ask"
            className={`inline-flex items-center justify-center rounded-lg border px-3 py-2 transition ${
              listening
                ? 'border-rose-400 bg-rose-500/20 text-rose-300'
                : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500 hover:text-white'
            }`}
          >
            {listening ? <MicOff className="h-4 w-4 animate-pulse" /> : <Mic className="h-4 w-4" />}
          </button>
          <button
            type="submit"
            disabled={loading}
            aria-label="Ask AI"
            className="inline-flex items-center rounded-lg bg-emerald-500 px-3.5 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>

        {error && (
          <div role="alert" className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}
      </div>

      {loading && (
        <div className="animate-pulse rounded-xl border border-slate-800 bg-slate-900 p-4" aria-busy="true">
          <div className="h-3 w-28 rounded bg-slate-800" />
          <div className="mt-2.5 h-4 w-4/5 rounded bg-slate-800" />
        </div>
      )}

      {history.length > 0 && (
        <div className="space-y-2.5">
          {history.map((item) => (
            <div key={item.id} className="rounded-xl border border-slate-800 bg-slate-900 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-emerald-400">Q: {item.question}</div>
                {item.mode && (
                  <span className="rounded bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                    {item.mode}
                  </span>
                )}
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-100">{item.answer}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
