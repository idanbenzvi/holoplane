// The Claude Code runner's SDK engine: Claude Code driven through the Agent SDK. It runs the `claude` installed on
// the host (the SDK's own bundled copy is never installed: package.json stubs it out), hands it Holoplane's tools
// in-process, and asks a person in the viewer about anything the runner does not allow, through canUseTool. The
// messages are the same stream-json the CLI engine reads, so both share one reader (`readEvent`).
import { accessSync, constants, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { query, type CanUseTool, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { CONTRACT, SERVER, type ClaudeRunner } from './claude.ts';
import type { Run } from './runner.ts';

const GRACE_MS = 60000;

/**
 * The executable a runner's `command` names: a path as given, or the first match on the PATH. A JavaScript file
 * counts when it can be read, as the SDK runs those with node (a stand-in such as scripts/fake-claude.mjs).
 */
export function findExecutable(command: string, cwd: string, path = process.env.PATH ?? ''): string | null {
  const runnable = (f: string) => {
    try {
      accessSync(f, /\.[cm]?js$/.test(f) ? constants.R_OK : constants.X_OK);
      return true;
    } catch {
      return false;
    }
  };
  if (command.includes('/')) {
    const f = isAbsolute(command) ? command : resolve(cwd, command);
    return runnable(f) ? f : null;
  }
  for (const dir of path.split(delimiter).filter(Boolean)) {
    const f = join(dir, command);
    if (runnable(f)) return f;
  }
  return null;
}

/** The installed Agent SDK's version. Its patch number names the Claude Code release it was made with. */
export function sdkVersion(): string | null {
  try {
    // the package's exports hide package.json, so read it beside its entry point
    const entry = createRequire(import.meta.url).resolve('@anthropic-ai/claude-agent-sdk');
    return JSON.parse(readFileSync(join(dirname(entry), 'package.json'), 'utf8')).version ?? null;
  } catch {
    return null;
  }
}

/**
 * A note when Claude Code and the SDK are not the pair they were made as: SDK 0.3.337 goes with Claude Code
 * 2.1.337. They speak a protocol of their own, so upgrade them together. Null when they match or either is unknown.
 */
export function versionNote(claudeCode: string | undefined, sdk: string | null): string | null {
  const patch = (v: string | undefined | null) => v?.match(/^\d+\.\d+\.(\d+)/)?.[1];
  if (!patch(claudeCode) || !patch(sdk) || patch(claudeCode) === patch(sdk)) return null;
  return `Claude Code ${claudeCode} runs with Agent SDK ${sdk}, which was made for Claude Code 2.1.${patch(sdk)}. Upgrade them together.`;
}

export interface SdkRun {
  runner: ClaudeRunner;
  executable: string;
  prompt: string;
  cwd: string;
  timeoutMs: number;
  /** Holoplane's tools for this investigation */
  tools: McpServer;
  /** each message Claude Code sends, as the SDK types it */
  onMessage: (m: SDKMessage) => void;
  /** a request to use something the runner does not allow: resolves when a person answers, or the run ends */
  ask: CanUseTool;
  onEnd: (error: string | null) => void;
}

export function runSdk(o: SdkRun): Run {
  const r = o.runner;
  const abort = new AbortController();
  let ended = false;
  let stderr = '';
  let grace: ReturnType<typeof setTimeout> | undefined;
  const end = (error: string | null) => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    clearTimeout(grace);
    o.onEnd(error);
  };
  const timer = setTimeout(() => {
    end(`stopped after ${Math.round(o.timeoutMs / 60000)} minutes, the time limit in the settings`);
    abort.abort();
  }, o.timeoutMs);

  const q = query({
    prompt: o.prompt,
    options: {
      pathToClaudeCodeExecutable: o.executable,
      cwd: o.cwd,
      abortController: abort,
      // anything not allowed goes to canUseTool, which asks a person; the deny list still wins. Holoplane's own tools
      // are not listed here: canUseTool allows them by where they come from, which a listed name cannot check
      permissionMode: 'default',
      allowedTools: r.allowedTools,
      disallowedTools: r.disallowedTools,
      ...(r.skill ? { skills: 'all' as const } : {}),
      plugins: r.pluginDirs.map((path) => ({ type: 'local' as const, path })),
      mcpServers: { [SERVER]: { type: 'sdk', name: SERVER, instance: o.tools } },
      systemPrompt: { type: 'preset', preset: 'claude_code', append: CONTRACT },
      canUseTool: o.ask,
      ...(r.model ? { model: r.model } : {}),
      ...(r.maxBudgetUsd ? { maxBudgetUsd: r.maxBudgetUsd } : {}),
      stderr: (chunk) => { stderr = (stderr + chunk).slice(-4000); },
    },
  });

  void (async () => {
    try {
      for await (const m of q) o.onMessage(m);
      end(null);
    } catch (e) {
      const last = stderr.trim().split('\n').at(-1);
      end(abort.signal.aborted ? 'stopped' : `Claude Code failed: ${(e as Error).message}${last ? ` (${last})` : ''}`);
    }
  })();

  return {
    stop: () => {
      end('stopped by a person');
      abort.abort();
    },
    done: () => {
      grace ??= setTimeout(() => abort.abort(), GRACE_MS);
    },
  };
}
