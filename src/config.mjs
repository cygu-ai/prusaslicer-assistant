// Settings kept in ~/.prusaslicer-agent. The MCP key is encrypted for the Windows account (DPAPI).
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { MODES } from './policy.mjs';
import { assertLoopback } from './mcp.mjs';

const DEFAULTS = { mcpUrl: 'http://127.0.0.1:16193/mcp', mcpKeyEncrypted: null, mode: 'ask', agent: null };

export const stateDir = () => process.env.PRUSASLICER_AGENT_HOME || join(homedir(), '.prusaslicer-agent');

export function writePrivate(name, data) {
  mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
  const file = join(stateDir(), name);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  renameSync(tmp, file);
}

export function readPrivate(name) {
  try { return JSON.parse(readFileSync(join(stateDir(), name), 'utf8')); } catch { return null; }
}

export function loadConfig() {
  const c = { ...DEFAULTS, ...readPrivate('config.json') };
  try { assertLoopback(c.mcpUrl); } catch { c.mcpUrl = DEFAULTS.mcpUrl; }
  // "Tout" is never restored: it has to be chosen again after each start.
  if (!MODES.includes(c.mode) || c.mode === 'all') c.mode = 'ask';
  return c;
}

export const saveConfig = (c) => writePrivate('config.json', c);

function powershell(script, input) {
  return new Promise((resolve, reject) => {
    const p = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 20000 },
      (err, out) => (err ? reject(new Error('Chiffrement Windows indisponible.')) : resolve(out.trim())));
    p.stdin.on('error', () => {});
    p.stdin.end(input); // through stdin: a command line can be read by other programs
  });
}

export function protect(secret) {
  if (process.platform !== 'win32') throw new Error('La clé ne peut être enregistrée que sous Windows.');
  return powershell('$s=[Console]::In.ReadToEnd(); ConvertTo-SecureString $s -AsPlainText -Force | ConvertFrom-SecureString', secret);
}

export function unprotect(blob) {
  return powershell('$s=ConvertTo-SecureString ([Console]::In.ReadToEnd().Trim()); [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))', blob);
}
