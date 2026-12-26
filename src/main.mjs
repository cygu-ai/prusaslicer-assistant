// Starts the service, or finds the one that already runs.
//   --announce <file>  write the page address there once ready (used by the PrusaSlicer panel)
//   --open             open the chat in its own window (used with the official PrusaSlicer)
//   --register         tell the PrusaSlicer panel where this service is installed
// PRUSASLICER_MCP_URL and PRUSASLICER_MCP_KEY carry the connection from the panel, in memory only.
import { spawn } from 'node:child_process';
import { existsSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { readPrivate, stateDir, writePrivate } from './config.mjs';
import { Service } from './service.mjs';

const { values: opt } = parseArgs({
  options: { announce: { type: 'string' }, open: { type: 'boolean' }, register: { type: 'boolean' } },
});

if (opt.register) {
  writePrivate('install.json', { node: process.execPath, script: fileURLToPath(import.meta.url) });
  console.log(`Service enregistré dans ${join(stateDir(), 'install.json')}`);
  process.exit(0);
}

const link = process.env.PRUSASLICER_MCP_URL
  ? { url: process.env.PRUSASLICER_MCP_URL, key: process.env.PRUSASLICER_MCP_KEY || null } : null;
// The agent is a child process and must not inherit the key.
delete process.env.PRUSASLICER_MCP_URL;
delete process.env.PRUSASLICER_MCP_KEY;

async function running() {
  const s = readPrivate('service.json');
  if (!s || !Number.isInteger(s.port)) return null;
  const origin = `http://127.0.0.1:${s.port}`;
  const headers = { authorization: `Bearer ${s.token}` };
  try {
    const r = await fetch(`${origin}/health`, { headers, signal: AbortSignal.timeout(2000) });
    if (!r.ok || (await r.text()) !== 'ok') return null;
    if (link) {
      await fetch(`${origin}/link`, {
        method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(link), signal: AbortSignal.timeout(10000),
      });
    }
    return `${origin}/#token=${s.token}`;
  } catch { return null; }
}

function ready(url) {
  if (opt.announce) {
    writeFileSync(`${opt.announce}.tmp`, url, { mode: 0o600 });
    renameSync(`${opt.announce}.tmp`, opt.announce);
  }
  if (opt.open) openWindow(url);
  if (!opt.announce && !opt.open) console.log(url);
}

function openWindow(url) {
  const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]
    .map((d) => d && join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find((f) => f && existsSync(f));
  if (!edge) return console.log(url);
  spawn(edge, [`--app=${url}`, '--window-size=460,900'], { detached: true, stdio: 'ignore' }).unref();
}

const existing = await running();
if (existing) {
  ready(existing);
} else {
  const quit = async () => {
    if (readPrivate('service.json')?.pid === process.pid) rmSync(join(stateDir(), 'service.json'), { force: true });
    await service.close().catch(() => {});
    process.exit(0);
  };
  const service = new Service({ idleMs: 90000, onIdle: quit });
  await service.listen();
  if (link) await service.link(link).catch(() => {});
  writePrivate('service.json', { port: service.server.address().port, token: service.token, pid: process.pid });
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);
  ready(service.pageUrl);
}
