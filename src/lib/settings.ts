// The service's settings, kept in holoplane.config.json. The settings dialog changes only what is safe to change
// from a browser: when investigations start, which configured runner they use, and their time limit. Runners and
// sources change in the file by hand, so no browser can make the server run a command or send a token elsewhere.
// Tokens are never in the file: it names the environment variable that holds each one.
import { z } from 'zod';

const Runner = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('command'),
    /** argv, run without a shell, from the project folder */
    command: z.array(z.string().min(1)).min(1),
    label: z.string().optional(),
  }),
  z.object({
    kind: z.literal('webhook'),
    /** receives the request as JSON; the agent posts its lines back to the request's callback */
    url: z.url(),
    /** how the agent reaches this service, for the callback */
    callbackBase: z.url(),
    label: z.string().optional(),
  }),
]);
export type Runner = z.infer<typeof Runner>;

const Source = z.object({ url: z.string().default(''), tokenEnv: z.string().default('') });

export const START = ['on-request', 'on-critical'] as const;

export const SettingsSchema = z
  .object({
    investigations: z
      .object({
        /** on request, or also when a critical notification fires */
        start: z.enum(START).default('on-request'),
        runner: z.string().default('demo'),
        timeoutMinutes: z.number().int().min(1).max(120).default(15),
      })
      .prefault({}),
    runners: z.record(z.string(), Runner).default({
      demo: { kind: 'command', command: ['node', 'scripts/demo-investigator.mjs'], label: 'Demo investigator (scripted)' },
    }),
    sources: z
      .object({
        grafana: Source.prefault({ tokenEnv: 'GRAFANA_TOKEN' }),
        coralogix: Source.prefault({ tokenEnv: 'CORALOGIX_API_KEY' }),
        kafkaUi: Source.prefault({}),
        kubernetes: z.object({ context: z.string().default('') }).prefault({}),
      })
      .prefault({}),
  })
  .superRefine((s, ctx) => {
    if (!s.runners[s.investigations.runner]) {
      ctx.addIssue({ code: 'custom', message: `no runner named ${s.investigations.runner}`, path: ['investigations', 'runner'] });
    }
  });
export type Settings = z.infer<typeof SettingsSchema>;
export type Editable = Settings['investigations'];

export function parseSettings(json: unknown): Settings {
  const r = SettingsSchema.safeParse(json);
  if (!r.success) throw new Error(`Invalid settings:\n${z.prettifyError(r.error)}`);
  return r.data;
}

/** Apply what the dialog sent. Anything outside `investigations` is ignored. */
export function edit(current: Settings, patch: unknown): Settings {
  const inv = (patch as { investigations?: unknown } | null)?.investigations;
  return parseSettings({ ...current, investigations: { ...current.investigations, ...(typeof inv === 'object' ? inv : {}) } });
}

export const START_LABEL: Record<Editable['start'], string> = {
  'on-request': 'On request',
  'on-critical': 'On a critical notification',
};
export const describeRunner = (r: Runner) => (r.kind === 'command' ? r.command.join(' ') : `POST ${r.url}`);
