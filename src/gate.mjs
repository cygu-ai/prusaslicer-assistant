// MCP server given to the agent. It forwards to PrusaSlicer, and holds each change until the user
// agrees. Because it sits at the tool boundary, no agent and no agent mode can go around it.
import { EventEmitter } from 'node:events';
import { decide, MCP_NAME } from './policy.mjs';
import { readSkill, SKILL_TOOL } from './skills.mjs';

const text = (t, isError = true) => ({ content: [{ type: 'text', text: t }], isError });

/** Events: permission({id, tool, title, args}), permission-done(id). */
export class Gate extends EventEmitter {
  #pending = new Map(); #next = 0;
  mode = 'ask';

  /** @param getMcp async () => connected McpClient, throws when PrusaSlicer is not reachable. */
  constructor(getMcp) { super(); this.getMcp = getMcp; }

  setMode(mode) {
    this.mode = mode;
    for (const [id, p] of this.#pending) {
      if (decide(mode, p.agentName, p.tools) === 'allow') this.answer(id, true);
    }
  }

  pending() { return [...this.#pending.values()].map((p) => p.card); }

  answer(id, allow) {
    const p = this.#pending.get(id);
    if (!p) return false;
    this.#pending.delete(id);
    this.emit('permission-done', id);
    p.resolve(allow);
    return true;
  }

  denyAll() { for (const id of [...this.#pending.keys()]) this.answer(id, false); }

  #ask(name, args, tools, signal) {
    return new Promise((resolve) => {
      if (signal.aborted) return resolve(false);
      const id = `p${++this.#next}`;
      const card = { id, tool: name, title: tools.get(name)?.title ?? name, args };
      this.#pending.set(id, { resolve, card, tools, agentName: `mcp__${MCP_NAME}__${name}` });
      signal.addEventListener('abort', () => this.answer(id, false), { once: true });
      this.emit('permission', card);
    });
  }

  async #call({ name, arguments: args = {} }, signal) {
    if (name === SKILL_TOOL.name) return readSkill(args.skill); // ours, PrusaSlicer is not involved
    let mcp;
    try { mcp = await this.getMcp(); } catch (e) { return text(e.message); }
    if (!mcp.tools.has(name)) return text(`Unknown tool: ${name}`);
    const verdict = decide(this.mode, `mcp__${MCP_NAME}__${name}`, mcp.tools);
    if (verdict !== 'allow' && !(await this.#ask(name, args, mcp.tools, signal))) {
      return text('The user refused this action. Do not insist: ask them what they prefer.');
    }
    if (signal.aborted) return text('Cancelled.');
    try {
      return await mcp.request('tools/call', { name, arguments: args }, 600000);
    } catch (e) {
      return text(e.message);
    }
  }

  async #dispatch(msg, signal) {
    switch (msg.method) {
      case 'initialize':
        return {
          protocolVersion: msg.params?.protocolVersion ?? '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: MCP_NAME, version: '0.1.0' },
          instructions: 'Controls the running PrusaSlicer. Call get_state first.',
        };
      case 'ping': return {};
      case 'tools/list': return { tools: [...(await this.getMcp()).tools.values(), SKILL_TOOL] };
      case 'tools/call': return this.#call(msg.params ?? {}, signal);
      default: throw Object.assign(new Error('Method not found'), { rpc: -32601 });
    }
  }

  /** Handles one authenticated POST. A tool call answers as a stream, kept open while the user decides. */
  async handle(msg, req, res) {
    if (!msg || Array.isArray(msg) || typeof msg.method !== 'string') {
      res.writeHead(400).end();
      return;
    }
    if (msg.id === undefined) { res.writeHead(202).end(); return; }
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableFinished) abort.abort(); });
    const stream = msg.method === 'tools/call';
    let beat;
    if (stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write(': wait\n\n');
      beat = setInterval(() => res.write(': wait\n\n'), 10000);
    }
    let out;
    try {
      out = { jsonrpc: '2.0', id: msg.id, result: await this.#dispatch(msg, abort.signal) };
    } catch (e) {
      out = { jsonrpc: '2.0', id: msg.id, error: { code: e.rpc ?? -32603, message: e.message } };
    }
    clearInterval(beat);
    if (res.destroyed) return;
    if (stream) res.end(`event: message\ndata: ${JSON.stringify(out)}\n\n`);
    else res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out));
  }
}
