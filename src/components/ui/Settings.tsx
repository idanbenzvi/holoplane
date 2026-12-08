import { useEffect, useRef, useState } from 'react';
import { START, START_LABEL, describeRunner, type Editable, type Settings } from '../../lib/settings.ts';

interface Props {
  settings: Settings;
  configPath: string;
  problem: string | null;
  onSave: (next: Editable) => Promise<unknown>;
  onClose: () => void;
}

/** The service's settings. Only when and how investigations run can change here; the rest is read from the file. */
export function SettingsDialog({ settings, configPath, problem, onSave, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<Editable>(settings.investigations);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => dialog.current?.showModal(), []);
  const changed = JSON.stringify(draft) !== JSON.stringify(settings.investigations);
  const runner = settings.runners[draft.runner];
  const sources = settings.sources;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSave(draft);
      dialog.current?.close();
    } catch (x) {
      setError((x as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog ref={dialog} className="plate plate-frame settings" onClose={onClose} aria-labelledby="settings-title">
      <form className="plate-scroll" onSubmit={save}>
        <button type="button" className="close" onClick={() => dialog.current?.close()} aria-label="Close">×</button>
        <h1 id="settings-title">Service settings</h1>
        <small className="node-id">Saved to {configPath}</small>
        {problem && <p className="settings-error" role="alert">{problem}</p>}

        <h2>Investigations</h2>
        <div className="setting">
          <span id="start-label">Start an investigation</span>
          <div className="seg seg-small" role="group" aria-labelledby="start-label">
            {START.map((s) => (
              <button key={s} type="button" aria-pressed={draft.start === s} onClick={() => setDraft({ ...draft, start: s })}>
                {draft.start === s && <span className="seg-pill" />}
                <span>{START_LABEL[s]}</span>
              </button>
            ))}
          </div>
          <small>
            {draft.start === 'on-request'
              ? 'Only when someone presses Investigate.'
              : 'Also when a critical notification fires and no investigation from the last 30 minutes covers it. The rule decides when; the agent only explains.'}
          </small>
        </div>
        <label className="setting">
          <span>Agent runner</span>
          <select value={draft.runner} onChange={(e) => setDraft({ ...draft, runner: e.target.value })}>
            {Object.entries(settings.runners).map(([name, r]) => <option key={name} value={name}>{r.label ?? name}</option>)}
          </select>
          {runner && <code>{describeRunner(runner)}</code>}
        </label>
        <label className="setting setting-inline">
          <span>Time limit</span>
          <input type="number" min={1} max={120} required value={draft.timeoutMinutes} onChange={(e) => setDraft({ ...draft, timeoutMinutes: Math.round(+e.target.value) })} />
          <span>minutes, then the run is stopped</span>
        </label>

        <h2>Runners and sources</h2>
        <p className="quiet">
          These change only in the file, by hand. The dialog can't change them, so a browser can't make the service run a command or send a token somewhere else.
        </p>
        <dl className="readonly">
          {Object.entries(settings.runners).map(([name, r]) => (
            <div key={name}><dt>{r.label ?? name}</dt><dd><code>{describeRunner(r)}</code></dd></div>
          ))}
          <div><dt>Grafana</dt><dd>{sources.grafana.url || 'not set'}{sources.grafana.tokenEnv && <small>token from ${sources.grafana.tokenEnv}</small>}<small>read every {sources.grafana.refreshSeconds} s</small></dd></div>
          <div><dt>Coralogix</dt><dd>{sources.coralogix.url || 'not set'}{sources.coralogix.tokenEnv && <small>key from ${sources.coralogix.tokenEnv}</small>}</dd></div>
          <div><dt>Kafka UI</dt><dd>{sources.kafkaUi.url || 'not set'}</dd></div>
          <div><dt>Kubernetes</dt><dd>{sources.kubernetes.context ? `context ${sources.kubernetes.context}` : 'not set'}</dd></div>
        </dl>
        <p className="quiet">Sources are not connected yet: the demo uses simulated data.</p>

        {error && <p className="settings-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving || !changed || !!problem}>{saving ? 'Saving…' : 'Save settings'}</button>
        </div>
      </form>
    </dialog>
  );
}
