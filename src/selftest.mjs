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
    console.log(`FAILED ${name}: ${e.message}`);
  }
}
const expect = (ok, message) => { if (!ok) throw new Error(message); };

await check('connection', async () => {
  const end = Date.now() + Number(opt.wait) * 1000;
  for (;;) {
    try {
      mcp = await new McpClient({ url: opt.url ?? config.mcpUrl, key }).connect();
      return `${mcp.serverInfo.name} ${mcp.serverInfo.version}, ${mcp.tools.size} tools`;
    } catch (e) {
      if (e.code !== 'unreachable' || Date.now() >= end) throw e;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
});
if (mcp) {
  await check('tools and hints', () => {
    for (const [name, kind] of Object.entries(NEEDED)) {
      expect(mcp.tools.has(name), `${name} is gone`);
      const now = classify(mcp.tools.get(name));
      // Stricter than before is safe: the user is only asked more often.
      expect(['read', 'edit', 'destructive'].indexOf(now) >= ['read', 'edit', 'destructive'].indexOf(kind), `${name} became "${now}"`);
    }
  });
  await check('read', async () => {
    const s = await mcp.call('get_state');
    expect(Array.isArray(s.printer_groups), 'state without a printer');
    const o = await mcp.call('get_config', { keys: ['fill_density'] });
    expect(o.options?.[0]?.value !== undefined, 'unreadable setting');
  });
  if (opt.edit) {
    await check('edit, slice and undo', async () => {
      const count = async () => (await mcp.call('get_objects')).total_object_count;
      expect((await count()) === 0, 'the bed is not empty, nothing was changed');
      await mcp.call('add_shape', { shape: 'cube' });
      expect((await count()) === 1, 'the cube did not appear');
      const r = await mcp.call('slice', {}, 300000);
      await mcp.call('undo');
      expect((await count()) === 0, 'the cube is still there after the undo');
      expect(r.estimated_print_time_seconds > 0, 'no estimated time');
      return `${Math.round(r.estimated_print_time_seconds / 60)} min, ${r.filament_used_g?.toFixed(1)} g`;
    });
  }
}
process.exitCode = failed ? 1 : 0;
