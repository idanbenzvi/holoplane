// Agent runners. A command runner is spawned without a shell, gets the request as JSON on stdin, and answers with
// JSON lines on stdout. A webhook runner gets the request posted to it and posts its lines back to the callback.
import { spawn } from 'node:child_process';
import type { InvestigationRequest } from '../src/lib/findings.ts';

export interface Run {
  stop: () => void;
}

export function runCommand(
  command: string[],
  request: InvestigationRequest,
  cwd: string,
  timeoutMs: number,
  onLine: (text: string) => void,
  onEnd: (error: string | null) => void,
): Run {
  let ended = false;
  let stderr = '';
  let buffer = '';
  const end = (error: string | null) => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    onEnd(error);
  };
  const child = spawn(command[0], command.slice(1), { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  const timer = setTimeout(() => {
    child.kill('SIGTERM');
    end(`stopped after ${Math.round(timeoutMs / 60000)} minutes, the time limit in the settings`);
  }, timeoutMs);
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    buffer += chunk;
    for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (line) onLine(line);
    }
  });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-4000); });
  child.stdin.on('error', () => {}); // a runner may exit without reading its request
  child.on('error', (e) => end(`could not start ${command[0]}: ${e.message}`));
  child.on('close', (code, signal) => {
    if (buffer.trim()) onLine(buffer.trim());
    const last = stderr.trim().split('\n').at(-1);
    end(code === 0 ? null : `${command[0]} ${signal ? `was stopped (${signal})` : `exited with code ${code}`}${last ? `: ${last}` : ''}`);
  });
  child.stdin.end(JSON.stringify(request));
  return {
    stop: () => {
      child.kill('SIGTERM');
      end('stopped by a person');
    },
  };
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
  // the lines arrive at the callback; `end(null)` is never called here, the done line ends the investigation
  return { stop: () => end('stopped by a person') };
}
