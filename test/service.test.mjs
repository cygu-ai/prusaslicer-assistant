import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

process.env.PRUSASLICER_AGENT_HOME = mkdtempSync(join(tmpdir(), 'psa-'));
const { Service } = await import('../src/service.mjs');
const { classify, decide } = await import('../src/policy.mjs');
const { assertLoopback } = await import('../src/mcp.mjs');
const { Gate } = await import('../src/gate.mjs');

const hint = (readOnlyHint, destructiveHint) => ({ annotations: { readOnlyHint, destructiveHint } });
const TOOLS = [
  { name: 'get_state', title: 'Get state', inputSchema: { type: 'object' }, ...hint(true, false) },
  { name: 'add_shape', title: 'Add shape', inputSchema: { type: 'object' }, ...hint(false, false) },
  { name: 'delete_objects', title: 'Delete', inputSchema: { type: 'object' }, ...hint(false, true) },
  { name: 'future_tool', inputSchema: { type: 'object' } },
];
const KEY = 'secret-key';
let fake, calls, service, sockets = [];

before(async () => {
  fake = createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return res.writeHead(401).end();
    let body = '';
    for await (const c of req) body += c;
    const m = JSON.parse(body);
    if (m.id === undefined) return res.writeHead(202).end();
    let result = {};
    if (m.method === 'initialize') result = { protocolVersion: '2025-06-18', serverInfo: { name: 'prusaslicer', version: '9.9' } };
    if (m.method === 'tools/list') result = { tools: TOOLS };
    if (m.method === 'tools/call') {
      calls.push(m.params.name);
      result = { content: [{ type: 'text', text: '{"can_undo":true}' }] };
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
});
beforeEach(async () => {
  await stop();
  calls = [];
  service = await new Service({
    config: { mcpUrl: `http://127.0.0.1:${fake.address().port}/mcp`, mode: 'ask' },
    agentCommand: { command: process.execPath, args: [fileURLToPath(new URL('./fake-agent.mjs', import.meta.url))] },
  }).listen();
  await service.link({ url: service.config.mcpUrl, key: KEY });
});
async function stop() {
  for (const s of sockets) s.terminate();
  sockets = [];
  await service?.close();
  service = null;
}
after(async () => {
  await stop();
  fake.closeAllConnections();
  fake.close();
  rmSync(process.env.PRUSASLICER_AGENT_HOME, { recursive: true, force: true });
});

function page(token = service.token, origin = service.origin) {
  const ws = new WebSocket(`ws://${service.host}/ws`, { origin });
  sockets.push(ws);
  const seen = [];
  const waiting = new Set();
  ws.on('error', () => {});
  ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token })));
  ws.on('message', (d) => { seen.push(JSON.parse(d)); for (const w of waiting) w(); });
  return {
    ws, seen,
    send: (m) => ws.send(JSON.stringify(m)),
    wait: (match) => new Promise((ok, ko) => {
      const timer = setTimeout(() => ko(new Error(`timeout: ${match}`)), 8000);
      const look = () => {
        const f = seen.find(match);
        if (f) { clearTimeout(timer); waiting.delete(look); ok(f); }
      };
      waiting.add(look);
      look();
    }),
  };
}
const lastTurnOver = (p) => p.wait((m) => m.type === 'state' && !m.busy && p.seen.some((x) => x.type === 'state' && x.busy) && p.seen.indexOf(m) > p.seen.findLastIndex((x) => x.busy));

test('hints decide, and missing hints count as destructive', () => {
  const tools = new Map(TOOLS.map((t) => [t.name, t]));
  assert.deepEqual(TOOLS.map(classify), ['read', 'edit', 'destructive', 'destructive']);
  const row = (mode) => TOOLS.map((t) => decide(mode, `mcp__prusaslicer__${t.name}`, tools));
  assert.deepEqual(row('ask'), ['allow', 'ask', 'ask', 'ask']);
  assert.deepEqual(row('edits'), ['allow', 'allow', 'ask', 'ask']);
  assert.deepEqual(row('all'), ['allow', 'allow', 'allow', 'allow']);
  assert.equal(decide('all', 'Bash', tools), 'deny');
  assert.equal(decide('all', 'mcp__other__get_state', tools), 'deny');
});

test('only local addresses are accepted', () => {
  assert.throws(() => assertLoopback('http://example.com/mcp'));
  assert.throws(() => assertLoopback('http://127.0.0.1.example.com/mcp'));
  assert.ok(assertLoopback('http://127.0.0.1:16193/mcp'));
});

test('strangers get nothing', async () => {
  assert.equal((await fetch(`${service.origin}/mcp`, { method: 'POST', body: '{}' })).status, 401);
  const auth = { authorization: `Bearer ${service.token}` };
  assert.equal((await fetch(`${service.origin}/mcp`, { method: 'POST', body: '{}', headers: auth })).status, 401);
  assert.equal((await fetch(`${service.origin}/health`, { headers: { ...auth, origin: 'http://evil.test' } })).status, 403);
  const bad = page('wrong');
  assert.equal(await new Promise((r) => bad.ws.on('close', r)), 4001);
  const foreign = page(service.token, 'http://evil.test');
  await new Promise((r) => foreign.ws.on('close', r));
  assert.equal(foreign.seen.length, 0);
});

test('a read runs at once, an edit waits for consent', async () => {
  const p = page();
  await p.wait((m) => m.type === 'state' && m.prusa.state === 'online');
  p.send({ type: 'prompt', text: 'get_state add_shape' });
  const { card } = await p.wait((m) => m.type === 'permission');
  assert.equal(card.tool, 'add_shape');
  assert.ok(calls.includes('get_state') && !calls.includes('add_shape'));
  p.send({ type: 'permission', id: card.id, allow: true });
  await lastTurnOver(p);
  assert.ok(calls.includes('add_shape'));
});

test('a refusal and a stop never reach PrusaSlicer', async () => {
  const p = page();
  p.send ??= null;
  await p.wait((m) => m.type === 'state');
  p.send({ type: 'prompt', text: 'delete_objects' });
  const first = await p.wait((m) => m.type === 'permission');
  p.send({ type: 'permission', id: first.card.id, allow: false });
  await lastTurnOver(p);
  p.send({ type: 'prompt', text: 'add_shape' });
  await p.wait((m) => m.type === 'permission' && m.card.id !== first.card.id);
  p.send({ type: 'stop' });
  await lastTurnOver(p);
  assert.ok(!calls.includes('delete_objects') && !calls.includes('add_shape'));
});

test('switching to Edits releases a waiting edit, not a deletion', async () => {
  const p = page();
  await p.wait((m) => m.type === 'state');
  p.send({ type: 'prompt', text: 'add_shape delete_objects' });
  await p.wait((m) => m.type === 'permission' && m.card.tool === 'add_shape');
  p.send({ type: 'mode', mode: 'edits' });
  await p.wait((m) => m.type === 'permission' && m.card.tool === 'delete_objects');
  assert.ok(calls.includes('add_shape') && !calls.includes('delete_objects'));
});

test('the conversation survives a page reload, the key is never sent to the page', async () => {
  const p = page();
  await p.wait((m) => m.type === 'state');
  p.send({ type: 'prompt', text: 'hello' });
  await lastTurnOver(p);
  p.ws.close();
  const again = page();
  const h = await again.wait((m) => m.type === 'history');
  assert.deepEqual(h.items.map((i) => i.role), ['user', 'assistant']);
  assert.ok(!JSON.stringify([p.seen, again.seen]).includes(KEY));
});

test('guides are read by name, without consent and without PrusaSlicer', async () => {
  const gate = new Gate(async () => ({ tools: new Map(TOOLS.map((t) => [t.name, t])) }));
  let asked = 0;
  gate.on('permission', ({ id }) => { asked++; gate.answer(id, false); });
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    await gate.handle(JSON.parse(body), req, res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const rpc = async (method, params) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}`, {
      method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    return JSON.parse((await res.text()).match(/\{.*\}/)[0]).result;
  };
  try {
    const { tools } = await rpc('tools/list');
    assert.equal(tools.length, TOOLS.length + 1);
    const tool = tools.at(-1);
    const names = tool.inputSchema.properties.skill.enum;
    assert.deepEqual(names, ['check-before-print', 'choose-settings', 'compare-settings', 'fix-print-defects']);
    gate.getMcp = async () => { throw new Error('offline'); };
    const read = (skill) => rpc('tools/call', { name: tool.name, arguments: { skill } });
    for (const n of names) {
      const r = await read(n);
      assert.ok(!r.isError && r.content[0].text.length > 500 && !r.content[0].text.startsWith('---'), n);
    }
    for (const bad of ['../README', 'check-before-print.md', '__proto__', undefined]) {
      assert.equal((await read(bad)).isError, true);
    }
    assert.equal(asked, 0);
  } finally { server.closeAllConnections(); server.close(); }
});

test('an agent that dies is reported and starts again', async () => {
  const p = page();
  await p.wait((m) => m.type === 'state');
  p.send({ type: 'prompt', text: 'crash' });
  await p.wait((m) => m.type === 'item' && m.item.error);
  await lastTurnOver(p);
  p.send({ type: 'prompt', text: 'hello' });
  await p.wait((m) => m.type === 'item' && m.item.role === 'assistant');
});
