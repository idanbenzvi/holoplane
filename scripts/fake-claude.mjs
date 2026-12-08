// A stand-in for Claude Code, for testing the Claude Code runner's SDK engine without a model or anyone's account.
// It speaks the Agent SDK's protocol: stream-json on stdin and stdout, and control requests both ways. On the first
// user message it calls Holoplane's in-process tools the way Claude Code would, asking permission for each first,
// then asks to run a command it was not allowed, and reports according to the answer.
//
// FAKE_CLAUDE_LOG      a file to append what it was sent and what it decided (default: nowhere)
// FAKE_CLAUDE_VERSION  the Claude Code version it says it is (default: 2.1.337, the pinned SDK's own)
// FAKE_CLAUDE_NODE     the node it claims about (default: ledger-db)
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const LOG = process.env.FAKE_CLAUDE_LOG;
const log = (what, x) => LOG && appendFileSync(LOG, `${what} ${typeof x === 'string' ? x : JSON.stringify(x)}\n`);
log('argv', process.argv.slice(2));
const session = '00000000-0000-4000-8000-00000000fa1e';
const out = (m) => process.stdout.write(`${JSON.stringify({ session_id: session, ...m })}\n`);
let n = 0;
const waiting = new Map();
/** a control request to the host; resolves with its answer */
const ask = (request) => new Promise((resolve) => {
  const id = `fake-${++n}`;
  waiting.set(id, resolve);
  out({ type: 'control_request', request_id: id, request });
});
const SERVER = 'holoplane';
let rpc = 0;
const mcp = (method, params) => ask({ subtype: 'mcp_message', server_name: SERVER, message: { jsonrpc: '2.0', id: ++rpc, method, ...(params ? { params } : {}) } }).then((r) => r.mcp_response);
const assistant = (content) => out({ type: 'assistant', parent_tool_use_id: null, uuid: `a${++n}`, message: { id: `m${n}`, type: 'message', role: 'assistant', model: 'fake', content, stop_reason: null, usage: { input_tokens: 0, output_tokens: 0 } } });

/** use one of Holoplane's tools as Claude Code does: permission first, then the call */
async function use(tool, args) {
  const name = `mcp__${SERVER}__${tool}`;
  const verdict = await ask({ subtype: 'can_use_tool', tool_name: name, input: args, tool_use_id: `t${++n}`, mcp_server: { name: SERVER, source: 'sdk' } });
  log('verdict', { tool: name, behavior: verdict.behavior });
  if (verdict.behavior !== 'allow') return null;
  assistant([{ type: 'tool_use', id: `t${n}`, name, input: args }]);
  const r = await mcp('tools/call', { name: tool, arguments: args });
  log('called', { tool, error: r.result?.isError ?? false, text: r.result?.content?.[0]?.text?.slice(0, 120) });
  return r.result;
}

async function turn(prompt) {
  log('prompt', prompt.slice(0, 200));
  out({
    type: 'system', subtype: 'init', uuid: 'init', model: 'fake', cwd: process.cwd(), tools: ['Bash', 'Read'], permissionMode: 'default',
    claude_code_version: process.env.FAKE_CLAUDE_VERSION ?? '2.1.337', apiKeySource: 'none', slash_commands: [], output_style: 'default',
    mcp_servers: [{ name: SERVER, status: 'connected' }], skills: [], plugins: [],
  });
  await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake-claude', version: '0' } });
  await ask({ subtype: 'mcp_message', server_name: SERVER, message: { jsonrpc: '2.0', method: 'notifications/initialized' } });
  const list = await mcp('tools/list');
  log('tools', (list.result?.tools ?? []).map((t) => t.name));
  await use('get_state', {});

  const command = 'kubectl get pods -n billing';
  assistant([{ type: 'tool_use', id: 'bash-1', name: 'Bash', input: { command, description: 'List the billing pods' } }]);
  const verdict = await ask({
    subtype: 'can_use_tool', tool_name: 'Bash', input: { command, description: 'List the billing pods' }, tool_use_id: 'bash-1',
    title: `Claude wants to run ${command}`, display_name: 'Bash', decision_reason: 'No rule in allowedTools matches this command.',
  });
  log('verdict', { tool: 'Bash', behavior: verdict.behavior, message: verdict.message });

  const node = process.env.FAKE_CLAUDE_NODE ?? 'ledger-db';
  if (verdict.behavior === 'allow') {
    await use('report_claim', {
      node, role: 'cause', confidence: 'medium', summary: 'Pods restarted after the migration (stand-in).',
      evidence: [{ source: 'k8s', text: `${command}: 2 restarts`, query: command }],
    });
  }
  await use('finish', { summary: verdict.behavior === 'allow' ? 'Stand-in finished with the command allowed.' : 'Stand-in finished without the command: a person denied it.' });
  out({ type: 'result', subtype: 'success', is_error: false, uuid: 'end', result: 'done', num_turns: 3, duration_ms: 1, duration_api_ms: 0, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 }, permission_denials: [] });
}

const rl = createInterface({ input: process.stdin });
let started = false;
rl.on('line', (line) => {
  if (!line.trim()) return;
  const m = JSON.parse(line);
  if (m.type === 'control_request') {
    log('control', m.request.subtype);
    const response = m.request.subtype === 'initialize'
      ? { commands: [], agents: [], output_style: 'default', available_output_styles: ['default'], models: [], account: {} }
      : {};
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
  } else if (m.type === 'control_response') {
    const r = m.response;
    waiting.get(r.request_id)?.(r.subtype === 'success' ? r.response ?? {} : { behavior: 'deny', message: r.error });
    waiting.delete(r.request_id);
  } else if (m.type === 'user' && !started) {
    started = true;
    const c = m.message.content;
    turn(typeof c === 'string' ? c : c.map((b) => b.text ?? '').join('')).catch((e) => { log('error', e.message); process.exit(1); });
  }
});
rl.on('close', () => { log('stdin', 'closed'); process.exit(0); });
