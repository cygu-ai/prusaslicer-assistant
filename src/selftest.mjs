// Checks that a PrusaSlicer version still offers what the assistant needs.
//   node src/selftest.mjs            the PrusaSlicer that is open, read only
//   node src/selftest.mjs --edit     also adds a cube, slices it and undoes it (empty bed only)
//   --wait <seconds>  --url <address>      key: PRUSASLICER_MCP_KEY, else the saved one
import { parseArgs } from 'node:util';
import { loadConfig, unprotect } from './config.mjs';
import { McpClient } from './mcp.mjs';
import { classify } from './policy.mjs';

const { values: opt } = parseArgs({
  options: { edit: { type: 'boolean' }, wait: { type: 'string', default: '0' }, url: { type: 'string' } },
});
const config = loadConfig();
const key = process.env.PRUSASLICER_MCP_KEY
  || (config.mcpKeyEncrypted && !opt.url ? await unprotect(config.mcpKeyEncrypted) : null);
const NEEDED = {
  get_state: 'read', get_objects: 'read', search_options: 'read', get_config: 'read',
  set_config: 'edit', add_shape: 'edit', slice: 'edit', undo: 'edit', delete_objects: 'destructive',
};

let mcp;
let failed = 0;
async function check(name, run) {
  try {
    const note = await run();
    console.log(`ok     ${name}${note ? ` (${note})` : ''}`);
  } catch (e) {
    failed++;
    console.log(`ÉCHEC  ${name} : ${e.message}`);
  }
}
const expect = (ok, message) => { if (!ok) throw new Error(message); };

await check('connexion', async () => {
  const end = Date.now() + Number(opt.wait) * 1000;
  for (;;) {
    try {
      mcp = await new McpClient({ url: opt.url ?? config.mcpUrl, key }).connect();
      return `${mcp.serverInfo.name} ${mcp.serverInfo.version}, ${mcp.tools.size} outils`;
    } catch (e) {
      if (e.code !== 'unreachable' || Date.now() >= end) throw e;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
});
if (mcp) {
  await check('outils et indications', () => {
    for (const [name, kind] of Object.entries(NEEDED)) {
      expect(mcp.tools.has(name), `${name} a disparu`);
      const now = classify(mcp.tools.get(name));
      // Stricter than before is safe: the user is only asked more often.
      expect(['read', 'edit', 'destructive'].indexOf(now) >= ['read', 'edit', 'destructive'].indexOf(kind), `${name} est devenu "${now}"`);
    }
  });
  await check('lecture', async () => {
    const s = await mcp.call('get_state');
    expect(Array.isArray(s.printer_groups), 'état sans imprimante');
    const o = await mcp.call('get_config', { keys: ['fill_density'] });
    expect(o.options?.[0]?.value !== undefined, 'réglage illisible');
  });
  if (opt.edit) {
    await check('modification, découpe et annulation', async () => {
      const count = async () => (await mcp.call('get_objects')).total_object_count;
      expect((await count()) === 0, "le plateau n'est pas vide, rien n'a été modifié");
      await mcp.call('add_shape', { shape: 'cube' });
      expect((await count()) === 1, "le cube n'est pas apparu");
      const r = await mcp.call('slice', {}, 300000);
      await mcp.call('undo');
      expect((await count()) === 0, "le cube est resté après l'annulation");
      expect(r.estimated_print_time_seconds > 0, 'pas de temps estimé');
      return `${Math.round(r.estimated_print_time_seconds / 60)} min, ${r.filament_used_g?.toFixed(1)} g`;
    });
  }
}
process.exitCode = failed ? 1 : 0;
