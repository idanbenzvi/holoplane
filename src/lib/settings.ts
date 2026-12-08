// The service's settings, kept in holoplane.config.json. The settings dialog changes only what is safe to change
// from a browser: when investigations start, which configured runner they use, and their time limit. Runners and
// sources change in the file by hand, so no browser can make the server run a command or send a token elsewhere.
// Tokens are never in the file: it names the environment variable that holds each one.
import { z } from 'zod';
import { DASHBOARD_KEYS } from './sources.ts';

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
  z.object({
    /** Claude Code, run headless (`claude -p`) with its installed plugins and skills, reporting through Holoplane's tools */
    kind: z.literal('claude'),
    label: z.string().optional(),
    /** the Claude Code CLI, by name on the PATH or by path */
    command: z.string().min(1).default('claude'),
    /**
     * How Holoplane drives it. cli: `claude -p`, Holoplane's tools over HTTP, and anything not allowed is denied.
     * sdk: the Agent SDK, Holoplane's tools in-process, and anything not allowed is asked of a person in the viewer.
     * The SDK runs this same `command`; keep its version matched to the SDK's (package.json pins both).
     */
    engine: z.enum(['cli', 'sdk']).default('cli'),
    /** the investigation skill, as Claude Code names it: plugin-name:skill-name */
    skill: z.string().min(1).optional(),
    /** plugins for these runs only, besides the installed ones: folders or .zip files */
    pluginDirs: z.array(z.string().min(1)).default([]),
    /** what the agent may use without asking, in Claude Code's permission rule syntax. Anything else that would ask is denied. */
    allowedTools: z.array(z.string().min(1)).default([]),
    /** denied even where another rule allows it: an investigation looks, it changes nothing */
    disallowedTools: z.array(z.string().min(1)).default(['Edit', 'Write', 'NotebookEdit']),
    /** where Claude Code runs: its project settings, hooks and MCP servers load from here. Default: an empty folder in the data folder */
    cwd: z.string().min(1).optional(),
    model: z.string().min(1).optional(),
    maxBudgetUsd: z.number().positive().optional(),
    /** how Claude Code reaches this service for Holoplane's tools. Default: the address the viewer uses. */
    serviceUrl: z.url().optional(),
    /** more arguments for Claude Code, after Holoplane's own (cli only) */
    extraArgs: z.array(z.string()).default([]),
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
        grafana: Source.extend({
          /** how often the service reads Grafana: node signals, alerts, and each link's rate and lag */
          refreshSeconds: z.number().int().min(5).max(600).default(30),
          /** the dashboard each number opens, where yours differ from the defaults in src/lib/sources.ts */
          dashboards: z.partialRecord(z.enum(DASHBOARD_KEYS), z.object({ uid: z.string().min(1).optional(), title: z.string().min(1).optional() })).default({}),
        }).prefault({ tokenEnv: 'GRAFANA_TOKEN' }),
        coralogix: Source.prefault({ tokenEnv: 'CORALOGIX_API_KEY' }),
        /** open incidents; `url` is PagerDuty's web address, for links (https://your-org.pagerduty.com) */
        pagerduty: Source.extend({
          refreshSeconds: z.number().int().min(15).max(600).default(60),
          /** PagerDuty service name or id to the node it pages for, where the alerts' labels name nothing on the map */
          services: z.record(z.string(), z.string()).default({}),
        }).prefault({ tokenEnv: 'PAGERDUTY_TOKEN' }),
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
export const describeRunner = (r: Runner) =>
  r.kind === 'command' ? r.command.join(' ')
  : r.kind === 'webhook' ? `POST ${r.url}`
  : `${r.engine === 'sdk' ? `${r.command} through the Agent SDK, asks before what is not allowed` : `${r.command} -p`}${r.skill ? `, skill ${r.skill}` : ''}${r.pluginDirs.length ? `, plugins ${r.pluginDirs.join(' ')}` : ''}`;
