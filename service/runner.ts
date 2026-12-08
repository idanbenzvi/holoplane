// Agent runners. A command runner is spawned without a shell, gets the request as JSON on stdin, and answers with
// JSON lines on stdout. A webhook runner gets the request posted to it and posts its lines back to the callback.
// The Claude Code runner spawns `claude -p` with the prompt on stdin; the agent reports through Holoplane's MCP
// tools, and its stream-json output gives the steps, its session and its cost.
import { spawn } from 'node:child_process';
import type { InvestigationRequest } from '../src/lib/findings.ts';

export interface Run {
  stop: () => void;
  /** the investigation is done: a process gets a moment to exit by itself before it is stopped */
  done: () => void;
}

const GRACE_MS = 60000;

function spawnLines(
  file: string,
  args: string[],
  o: { cwd: string; input: string; timeoutMs: number; onLine: (text: string) => void; onEnd: (error: string | null) => void },
): Run {
  let ended = false;
  let stderr = '';
  let buffer = '';
  let grace: ReturnType<typeof setTimeout> | undefined;
  const end = (error: string | null) => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    clearTimeout(grace);
    o.onEnd(error);
  };
  const child = spawn(file, args, { cwd: o.cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  const timer = setTimeout(() => {
    child.kill('SIGTERM');
    end(`stopped after ${Math.round(o.timeoutMs / 60000)} minutes, the time limit in the settings`);
  }, o.timeoutMs);
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    buffer += chunk;
    for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (line) o.onLine(line);
    }
  });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-4000); });
  child.stdin.on('error', () => {}); // a runner may exit without reading its input
  child.on('error', (e) => end(`could not start ${file}: ${e.message}`));
  child.on('close', (code, signal) => {
    if (buffer.trim()) o.onLine(buffer.trim());
    const last = stderr.trim().split('\n').at(-1);
    end(code === 0 ? null : `${file} ${signal ? `was stopped (${signal})` : `exited with code ${code}`}${last ? `: ${last}` : ''}`);
  });
  child.stdin.end(o.input);
  return {
    stop: () => {
      child.kill('SIGTERM');
      end('stopped by a person');
    },
    done: () => {
      grace ??= setTimeout(() => child.kill('SIGTERM'), GRACE_MS);
    },
  };
}

export function runCommand(
  command: string[],
  request: InvestigationRequest,
  cwd: string,
  timeoutMs: number,
  onLine: (text: string) => void,
  onEnd: (error: string | null) => void,
): Run {
  return spawnLines(command[0], command.slice(1), { cwd, input: JSON.stringify(request), timeoutMs, onLine, onEnd });
}

/** Claude Code, headless. Each stdout line is a stream-json event, read by the caller. */
export function runClaude(
  command: string,
  args: string[],
  prompt: string,
  cwd: string,
  timeoutMs: number,
  onEvent: (line: string) => void,
  onEnd: (error: string | null) => void,
): Run {
  return spawnLines(command, args, { cwd, input: prompt, timeoutMs, onLine: onEvent, onEnd });
}

export function runWebhook(url: string, request: InvestigationRequest, timeoutMs: number, onEnd: (error: string | null) => void): Run {
  let ended = false;
  const end = (error: string | null) => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    onEnd(error);
  };
  const timer = setTimeout(() => end(`no answer after ${Math.round(timeoutMs / 60000)} minutes, the time limit in the settings`), timeoutMs);
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request), signal: AbortSignal.timeout(15000) })
    .then((r) => { if (!r.ok) end(`${url} answered ${r.status} ${r.statusText}`); })
    .catch((e: Error) => end(`could not reach ${url}: ${e.message}`));
  // the lines arrive at the callback or through MCP; the done line ends the investigation
  return { stop: () => end('stopped by a person'), done: () => end(null) };
}
