// The local service: chat page, WebSocket for the page, MCP gate for the agent.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';
import { Agent, defaultAgentCommand } from './agent.mjs';
import { loadConfig, protect, saveConfig, stateDir, unprotect } from './config.mjs';
import { Gate } from './gate.mjs';
import { assertLoopback, McpClient } from './mcp.mjs';
import { MODES, prusaToolName } from './policy.mjs';
import { SKILL_TOOL } from './skills.mjs';

const WEB = new URL('./web/', import.meta.url);
const ASSETS = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };
const digest = (s) => createHash('sha256').update(String(s)).digest();
const same = (a, b) => timingSafeEqual(digest(a), digest(b));
const RESULT_LIMIT = 4000;

export class Service {
  token = randomBytes(32).toString('hex');
  #agentToken = randomBytes(32).toString('hex');
  #sockets = new Set(); #items = []; #nextItem = 0; #busy = false; #turn = 0;
  #mcp = null; #connecting = null; #key = null; #timer; #starting = null;
  #prusa = { state: 'offline', message: 'Connecting…' };
  #agentState = { state: 'idle' };

  constructor({ config = loadConfig(), agentCommand, idleMs = 0, onIdle } = {}) {
    this.config = config;
    this.agentCommand = agentCommand ?? config.agent ?? defaultAgentCommand();
    this.gate = new Gate(() => this.mcp());
    this.gate.mode = config.mode;
    this.gate.on('permission', (card) => this.#send({ type: 'permission', card }));
    this.gate.on('permission-done', (id) => this.#send({ type: 'permission-done', id }));
    this.idleMs = idleMs;
    this.onIdle = onIdle;
    this.lastClient = Date.now();
  }

  // ---- PrusaSlicer -------------------------------------------------------------------------

  async #loadKey() {
    if (this.#key || !this.config.mcpKeyEncrypted) return;
    try { this.#key = await unprotect(this.config.mcpKeyEncrypted); } catch { /* asked for again */ }
  }

  /** The connected client. PrusaSlicer may restart or be updated at any time, so it reconnects. */
  async mcp() {
    if (this.#mcp) return this.#mcp;
    this.#connecting ??= (async () => {
      await this.#loadKey();
      const c = await new McpClient({ url: this.config.mcpUrl, key: this.#key }).connect();
      this.#mcp = c;
      return c;
    })().finally(() => { this.#connecting = null; });
    return this.#connecting;
  }

  async refresh() {
    let next;
    try {
      const mcp = await this.mcp();
      const s = await mcp.call('get_state', {}, 8000);
      const group = s.printer_groups?.find((g) => g.is_selected) ?? s.printer_groups?.[0];
      next = {
        state: 'online', version: mcp.serverInfo?.version ?? '',
        printer: group?.printer_model ?? '', profile: group?.print_preset ?? '',
        dialog: s.open_modal_dialog && s.open_modal_dialog !== 'None' ? s.open_modal_dialog : null,
        canUndo: s.can_undo === true,
      };
    } catch (e) {
      this.#mcp = null;
      next = { state: e.code === 'unauthorized' ? 'unauthorized' : 'offline', message: e.message };
    }
    if (JSON.stringify(next) !== JSON.stringify(this.#prusa)) {
      this.#prusa = next;
      this.#sendState();
    }
    return next;
  }

  /** Connection given by the PrusaSlicer panel, kept in memory only. */
  async link({ url, key }) {
    this.config.mcpUrl = assertLoopback(url);
    this.#key = key || null;
    this.#mcp = null;
    await this.refresh();
  }

  // ---- Conversation ------------------------------------------------------------------------

  #add(item) {
    const full = { id: ++this.#nextItem, ...item };
    this.#items.push(full);
    this.#send({ type: 'item', item: full });
    return full;
  }

  #append(role, chunk) {
    const last = this.#items.at(-1);
    if (last?.role === role && last.open) {
      last.text += chunk;
      this.#send({ type: 'append', id: last.id, text: chunk });
    } else this.#add({ role, text: chunk, open: true });
  }

  #onUpdate(u) {
    if (u.sessionUpdate === 'agent_message_chunk' && u.content.type === 'text') this.#append('assistant', u.content.text);
    else if (u.sessionUpdate === 'agent_thought_chunk' && u.content.type === 'text') this.#append('thought', u.content.text);
    else if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') this.#onTool(u);
    else if (u.sessionUpdate === 'config_option_update') this.#sendState();
  }

  #onTool(u) {
    let item = this.#items.find((i) => i.callId === u.toolCallId);
    if (!item) {
      const name = prusaToolName(u._meta?.claudeCode?.toolName ?? u.name) ?? u.title ?? 'tool';
      const tool = name === SKILL_TOOL.name ? SKILL_TOOL : this.#mcp?.tools.get(name);
      item = this.#add({ role: 'tool', callId: u.toolCallId, name, title: tool?.title ?? name, status: 'pending', images: [] });
    }
    if (u.status) item.status = u.status;
    if (u.rawInput && Object.keys(u.rawInput).length) item.args = u.rawInput;
    if (u.content?.length) {
      const blocks = u.content.filter((c) => c.type === 'content').map((c) => c.content);
      item.result = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n').slice(0, RESULT_LIMIT);
      item.images = blocks.filter((b) => b.type === 'image' && /^image\/(png|jpeg|webp)$/.test(b.mimeType))
        .map((b) => `data:${b.mimeType};base64,${b.data}`);
    }
    this.#send({ type: 'item', item });
  }

  async #ensureAgent() {
    if (this.agent?.alive) return;
    if (this.agent && !this.#starting) { this.agent.stop(); this.agent = null; }
    this.#starting ??= (async () => {
      this.#agentState = { state: 'starting' };
      this.#sendState();
      const agent = new Agent({ command: this.agentCommand, cwd: join(stateDir(), 'workspace') });
      this.agent = agent;
      agent.on('update', (u) => { if (this.agent === agent) this.#onUpdate(u); });
      agent.on('exit', (why) => {
        if (this.agent !== agent) return;
        this.agent = null;
        this.gate.denyAll();
        this.#agentState = { state: 'error', message: why };
        this.#sendState();
      });
      try {
        await agent.start();
        await agent.newSession({ url: `${this.origin}/mcp`, token: this.#agentToken });
        for (const [id, value] of Object.entries(this.config.agentOptions ?? {})) {
          const o = agent.configOptions.find((c) => c.id === id);
          if (o && o.currentValue !== value && flat(o.options).some((x) => x.value === value)) {
            await agent.setConfig(id, value).catch(() => {});
          }
        }
        this.#agentState = { state: 'ready' };
      } catch (e) {
        this.agent = null;
        agent.stop();
        this.#agentState = { state: 'error', message: e.message };
        throw e;
      } finally { this.#sendState(); }
    })().finally(() => { this.#starting = null; });
    await this.#starting;
  }

  async prompt(text) {
    if (this.#busy || !text.trim()) return;
    this.#busy = true;
    const turn = ++this.#turn;
    this.#add({ role: 'user', text });
    this.#sendState();
    try {
      await this.#ensureAgent();
      if (turn !== this.#turn || !this.#busy) return;
      const r = await this.agent.prompt(text);
      if (turn === this.#turn && r.stopReason === 'cancelled') this.#add({ role: 'notice', text: 'Stopped.' });
    } catch (e) {
      if (turn === this.#turn) this.#add({ role: 'notice', error: true, text: explain(e) });
    } finally {
      if (turn === this.#turn) {
        this.#busy = false;
        for (const i of this.#items) i.open = false;
        this.#sendState();
        this.refresh();
      }
    }
  }

  async stopTurn() {
    if (!this.#busy) return;
    this.gate.denyAll();
    await this.agent?.cancel();
  }

  reset() {
    this.#turn++;
    this.#busy = false;
    this.gate.denyAll();
    const a = this.agent;
    this.agent = null;
    a?.stop();
    this.#items = [];
    this.#agentState = { state: 'idle' };
    this.#send({ type: 'clear' });
    this.#sendState();
  }

  // ---- Page --------------------------------------------------------------------------------

  #state() {
    return {
      type: 'state', prusa: this.#prusa, agent: this.#agentState, busy: this.#busy, mode: this.gate.mode,
      mcpUrl: this.config.mcpUrl, hasKey: Boolean(this.#key || this.config.mcpKeyEncrypted),
      options: (this.agent?.configOptions ?? []).filter((o) => o.id !== 'mode' && o.options)
        .map((o) => ({ id: o.id, name: o.name, category: o.category, value: o.currentValue, options: flat(o.options) })),
    };
  }

  #send(msg) {
    const data = JSON.stringify(msg);
    for (const s of this.#sockets) if (s.readyState === 1) s.send(data);
  }

  #sendState() { this.#send(this.#state()); }

  async #onMessage(m) {
    switch (m.type) {
      case 'prompt': return this.prompt(String(m.text).slice(0, 100000));
      case 'stop': return this.stopTurn();
      case 'new': return this.reset();
      case 'permission': this.gate.answer(String(m.id), m.allow === true); return;
      case 'mode':
        if (!MODES.includes(m.mode)) return;
        this.gate.setMode(m.mode);
        this.config.mode = m.mode;
        this.#save();
        return this.#sendState();
      case 'option':
        if (!this.agent?.alive || m.id === 'mode') return;
        await this.agent.setConfig(String(m.id), String(m.value));
        this.config.agentOptions = { ...this.config.agentOptions, [m.id]: m.value };
        this.#save();
        return this.#sendState();
      case 'undo':
        await (await this.mcp()).call('undo');
        return void this.refresh();
      case 'connect': {
        const url = assertLoopback(String(m.url));
        const key = String(m.key ?? '').trim();
        this.config.mcpUrl = url;
        if (key) { this.config.mcpKeyEncrypted = await protect(key); this.#key = key; }
        this.#save();
        this.#mcp = null;
        await this.refresh();
        return this.#sendState();
      }
    }
  }

  #save() { saveConfig(this.config); }

  async #onRequest(req, res) {
    const headers = { 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' };
    // A foreign Host means DNS rebinding, a foreign Origin means another web page.
    if (req.headers.host !== this.host || (req.headers.origin && req.headers.origin !== this.origin)) {
      return res.writeHead(403, headers).end();
    }
    const path = new URL(req.url, this.origin).pathname;
    if (req.method === 'GET' && ASSETS[path]) {
      const [file, type] = ASSETS[path];
      return res.writeHead(200, {
        ...headers, 'content-type': `${type}; charset=utf-8`,
        'content-security-policy': `default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; connect-src 'self' ws://${this.host}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      }).end(readFileSync(new URL(file, WEB)));
    }
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    if (path === '/health' && same(bearer, this.token)) {
      return res.writeHead(200, { ...headers, 'x-clients': String(this.#sockets.size) }).end('ok');
    }
    const wanted = { '/mcp': this.#agentToken, '/link': this.token }[path];
    if (!wanted) return res.writeHead(404, headers).end();
    if (!same(bearer, wanted)) return res.writeHead(401, headers).end();
    if (req.method !== 'POST') return res.writeHead(405, headers).end();
    let body;
    try { body = JSON.parse(await readBody(req)); } catch { return res.writeHead(400, headers).end(); }
    if (path === '/mcp') return this.gate.handle(body, req, res);
    try { await this.link(body); res.writeHead(204, headers).end(); } catch { res.writeHead(400, headers).end(); }
  }

  #onSocket(ws) {
    const late = setTimeout(() => ws.close(4001), 5000);
    ws.on('error', () => {});
    ws.once('message', (first) => {
      clearTimeout(late);
      let m;
      try { m = JSON.parse(first); } catch { m = {}; }
      if (m.type !== 'auth' || !same(m.token, this.token)) return ws.close(4001);
      this.#sockets.add(ws);
      ws.send(JSON.stringify({ type: 'history', items: this.#items, permissions: this.gate.pending() }));
      ws.send(JSON.stringify(this.#state()));
      this.refresh();
      ws.on('message', async (d) => {
        try { await this.#onMessage(JSON.parse(d)); } catch (e) {
          if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'error', message: explain(e) }));
        }
      });
    });
    ws.on('close', () => { this.#sockets.delete(ws); this.lastClient = Date.now(); });
  }

  async listen(port = 0) {
    this.server = createServer((q, s) => this.#onRequest(q, s).catch(() => s.destroy()));
    this.server.requestTimeout = 0;
    const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
    this.server.on('upgrade', (req, socket, head) => {
      if (req.url !== '/ws' || req.headers.host !== this.host || req.headers.origin !== this.origin) return socket.destroy();
      wss.handleUpgrade(req, socket, head, (ws) => this.#onSocket(ws));
    });
    await new Promise((ok, ko) => { this.server.once('error', ko); this.server.listen(port, '127.0.0.1', ok); });
    this.host = `127.0.0.1:${this.server.address().port}`;
    this.origin = `http://${this.host}`;
    this.#timer = setInterval(() => {
      if (this.#sockets.size) { this.lastClient = Date.now(); this.refresh(); }
      else if (this.idleMs && Date.now() - this.lastClient > this.idleMs) this.onIdle?.();
    }, 4000);
    return this;
  }

  /** The token is in the fragment, which browsers never send. */
  get pageUrl() { return `${this.origin}/#token=${this.token}`; }

  async close() {
    clearInterval(this.#timer);
    this.gate.denyAll();
    this.agent?.stop();
    for (const s of this.#sockets) s.terminate();
    this.server.closeAllConnections();
    await new Promise((r) => this.server.close(r));
  }
}

/** Options may come in named groups. */
const flat = (options = []) => options.flatMap((o) => o.options ?? [o]).map((o) => ({ value: o.value, name: o.name }));

function explain(e) {
  const m = e?.message ?? String(e);
  return /auth|login|logged/i.test(m)
    ? `Claude refused the connection. Sign in to the Anthropic Console through the web page or check your API key (ANTHROPIC_API_KEY), then restart the assistant. The steps are in the README, under Installation. (${m})` : m;
}

async function readBody(req, limit = 8 << 20) {
  const parts = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new Error('too large');
    parts.push(c);
  }
  return Buffer.concat(parts).toString('utf8');
}
