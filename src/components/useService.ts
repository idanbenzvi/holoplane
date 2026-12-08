import { useEffect, useRef, useState } from 'react';
import { DEMO_NOW, isoAt, minuteAt } from '../lib/demo.ts';
import type { Investigation, Review } from '../lib/findings.ts';
import type { Editable, Settings } from '../lib/settings.ts';

const API = `${import.meta.env.BASE_URL}api`;

export interface ServiceState {
  /** down: no service answered, so the viewer runs alone with its own clock and no investigations */
  status: 'connecting' | 'up' | 'down';
  settings: Settings | null;
  configPath: string;
  settingsProblem: string | null;
  /** newest first */
  investigations: Investigation[];
}

async function send<T>(method: string, path: string, body: unknown): Promise<T> {
  const r = await fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error ?? `${r.status} ${r.statusText}`);
  return data as T;
}

const newestFirst = (a: Investigation, b: Investigation) => b.startedAt.localeCompare(a.startedAt);

/** The service's state, pushed as server-sent events, and its actions. */
export function useService() {
  const [state, setState] = useState<ServiceState>({ status: 'connecting', settings: null, configPath: '', settingsProblem: null, investigations: [] });
  // the service's clock when last heard, advanced locally in real time
  const clock = useRef({ minute: DEMO_NOW, at: performance.now() });

  useEffect(() => {
    const events = new EventSource(`${API}/events`);
    events.addEventListener('state', (e) => {
      const s = JSON.parse((e as MessageEvent).data);
      clock.current = { minute: minuteAt(s.now), at: performance.now() };
      setState({ status: 'up', settings: s.settings, configPath: s.configPath, settingsProblem: s.settingsProblem, investigations: s.investigations });
    });
    events.addEventListener('investigation', (e) => {
      const inv: Investigation = JSON.parse((e as MessageEvent).data);
      setState((s) => ({ ...s, investigations: [inv, ...s.investigations.filter((i) => i.id !== inv.id)].sort(newestFirst) }));
    });
    events.addEventListener('settings', (e) => setState((s) => ({ ...s, ...JSON.parse((e as MessageEvent).data) })));
    // a closed stream will not come back (no service here); an open one is reconnecting
    events.onerror = () => setState((s) => ({ ...s, status: events.readyState === EventSource.CLOSED ? 'down' : 'connecting' }));
    return () => events.close();
  }, []);

  return {
    ...state,
    clock,
    /** start an investigation about a moment; a question, the nodes it is about, or a PagerDuty incident's id */
    investigate: (minute: number, ask: { question?: string; nodes?: string[]; page?: string } = {}) =>
      send<Investigation>('POST', '/investigations', { at: isoAt(minute), ...ask }),
    review: (id: string, node: string, review: Review) => send<Investigation>('POST', `/investigations/${id}/reviews`, { node, review }),
    stop: (id: string) => send<Investigation>('POST', `/investigations/${id}/stop`, {}),
    /** a person's answer to the agent's request to use something its runner does not allow */
    answer: (id: string, ask: string, answer: 'allow' | 'deny') => send<Investigation>('POST', `/investigations/${id}/asks/${ask}`, { answer }),
    saveSettings: (investigations: Editable) => send<{ settings: Settings }>('PUT', '/settings', { investigations }),
  };
}
