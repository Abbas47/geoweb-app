'use client';

import dynamic from 'next/dynamic';
import { type SubmitEvent, useCallback, useEffect, useRef, useState } from 'react';
import type { Feature } from '@/lib/run';
import type { MapState } from './MapView';

const MapView = dynamic(() => import('./MapView'), { ssr: false, loading: () => <div className="map-wait">Loading the map</div> });

const EXAMPLES = [
  'Hospitals within 2 km of Rajwada',
  'Nearest hospital to each school',
  'Buffer the lakes by 500 m',
  '5 nearest schools to here',
];

interface Message {
  id: number;
  question: string;
  answer?: string;
  error?: boolean;
  byModel?: boolean;
  features?: Feature[];
}

export default function App() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [shown, setShown] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const map = useRef<MapState>({ here: [75.8577, 22.7196], view: [75.76, 22.62, 75.98, 22.83], chosen: false });
  const end = useRef<HTMLDivElement>(null);
  const number = useRef(0);

  useEffect(() => {
    // The braces matter: new browsers return a promise here, and React would take it for a clean-up function.
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [messages]);

  const ask = useCallback(async (question: string) => {
    const id = ++number.current;
    setMessages((all) => [...all, { id, question }]);
    setText('');
    setBusy(true);
    let result: Partial<Message>;
    try {
      const reply = await fetch('/api/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: question, here: map.current.here, view: map.current.view }),
      });
      const body = await reply.json();
      result = reply.ok
        ? { answer: body.text, features: body.features, byModel: body.by === 'model' }
        : { answer: body.error ?? 'The server did not answer.', error: true };
    } catch {
      result = { answer: 'The server cannot be reached. Check that the app is running.', error: true };
    }
    setMessages((all) => all.map((m) => (m.id === id ? { ...m, ...result } : m)));
    if (!result.error) setShown(id);
    setBusy(false);
  }, []);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (text.trim() && !busy) void ask(text.trim());
  };
  const features = messages.find((m) => m.id === shown)?.features ?? [];

  return (
    <main>
      <section className="panel" aria-label="Questions">
        <header>
          <h1>Ask the map</h1>
          <p>Hospitals, schools, stations, lakes and landmarks of Indore. Click the map to choose what “here” means.</p>
        </header>
        <div className="log" role="log" aria-live="polite">
          {messages.length === 0 && (
            <ul className="examples" aria-label="Example questions">
              {EXAMPLES.map((example) => (
                <li key={example}>
                  <button type="button" onClick={() => void ask(example)} disabled={busy}>{example}</button>
                </li>
              ))}
            </ul>
          )}
          {messages.map((m) => (
            <article key={m.id} className={m.id === shown ? 'shown' : undefined}>
              <p className="question">{m.question}</p>
              <p className={m.error ? 'answer error' : 'answer'}>
                {m.answer ?? 'Searching'}
                {m.byModel && <span className="by">Understood by the language model</span>}
              </p>
              {m.features && m.id !== shown && (
                <button type="button" className="again" onClick={() => setShown(m.id)}>Show on the map</button>
              )}
            </article>
          ))}
          <div ref={end} />
        </div>
        <form onSubmit={submit}>
          <label htmlFor="question">Your question</label>
          <div className="row">
            <input id="question" value={text} onChange={(e) => setText(e.target.value)} maxLength={300}
              placeholder="Schools within 300 m of a lake" autoComplete="off" />
            <button type="submit" disabled={busy || !text.trim()}>Ask</button>
          </div>
        </form>
      </section>
      <MapView features={features} state={map} />
    </main>
  );
}
