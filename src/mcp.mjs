// Small client of PrusaSlicer's built-in MCP server (Streamable HTTP). The service uses it for the
// connection state, the tool hints, Undo and the self-test. The agent has its own connection.

const PROTOCOL = '2025-06-18';

export class McpError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code; // 'unreachable' | 'unauthorized' | 'protocol'
  }
}

/** Only this computer: the API key must never leave it. */
export function assertLoopback(url) {
  const u = new URL(url);
  if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) {
    throw new McpError(`Adresse refusée, elle n'est pas locale : ${u.host}`, 'protocol');
  }
  return u.href;
}

export class McpClient {
  #id = 0;
  #session;

  constructor({ url, key }) {
    this.url = assertLoopback(url);
    this.key = key || null;
    this.serverInfo = null;
    this.tools = new Map();
  }

  async #post(body, timeout) {
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': PROTOCOL,
    };
    if (this.key) headers.authorization = `Bearer ${this.key}`;
    if (this.#session) headers['mcp-session-id'] = this.#session;
    let res;
    try {
      res = await fetch(this.url, {
        method: 'POST', headers, body: JSON.stringify(body), redirect: 'error',
        signal: AbortSignal.timeout(timeout),
      });
    } catch (e) {
      throw new McpError(`PrusaSlicer ne répond pas (${e.name}).`, 'unreachable');
    }
    if (res.status === 401 || res.status === 403) {
      await res.body?.cancel();
      throw new McpError('Clé API refusée par PrusaSlicer.', 'unauthorized');
    }
    this.#session = res.headers.get('mcp-session-id') ?? this.#session;
    return res;
  }

  async request(method, params = {}, timeout = 15000) {
    const id = ++this.#id;
    const res = await this.#post({ jsonrpc: '2.0', id, method, params }, timeout);
    const text = await res.text();
    const candidates = (res.headers.get('content-type') ?? '').includes('text/event-stream')
      ? text.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5))
      : [text];
    for (const c of candidates) {
      let msg;
      try { msg = JSON.parse(c); } catch { continue; }
      if (msg.id !== id) continue;
      if (msg.error) throw new McpError(msg.error.message ?? 'Erreur MCP', 'protocol');
      return msg.result;
    }
    throw new McpError(`Réponse MCP illisible (HTTP ${res.status}).`, 'protocol');
  }

  async connect() {
    const init = await this.request('initialize', {
      protocolVersion: PROTOCOL, capabilities: {},
      clientInfo: { name: 'prusaslicer-agent', version: '0.1.0' },
    }, 5000);
    this.serverInfo = init.serverInfo;
    const res = await this.#post({ jsonrpc: '2.0', method: 'notifications/initialized' }, 5000);
    await res.body?.cancel();
    const tools = new Map();
    let cursor;
    do {
      const page = await this.request('tools/list', cursor ? { cursor } : {});
      for (const t of page.tools) tools.set(t.name, t);
      cursor = page.nextCursor;
    } while (cursor);
    this.tools = tools;
    return this;
  }

  /** Calls a tool and returns its parsed JSON text, or throws with the tool's own message. */
  async call(name, args = {}, timeout = 60000) {
    const r = await this.request('tools/call', { name, arguments: args }, timeout);
    const text = (r.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    if (r.isError) throw new McpError(text || `${name} a échoué.`, 'protocol');
    try { return JSON.parse(text); } catch { return text; }
  }
}
