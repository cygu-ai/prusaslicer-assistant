// Adds the assistant panel to a PrusaSlicer source tree: node apply.mjs <source folder>
// It looks for a few lines instead of applying a diff, so unrelated changes around them do no harm.
// Every anchor must be found exactly once; otherwise nothing is written and the build stops.
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DESKTOP = 'src/slic3r-app-desktop';
const CODE = `${DESKTOP}/src/Slic3r/App/Desktop`;

export const EDITS = [
  { file: `${DESKTOP}/CMakeLists.txt`, after: /^[ \t]*src\/Slic3r\/App\/Desktop\/MainFrame\.hpp[ \t]*$/gm,
    add: '    src/Slic3r/App/Desktop/AssistantPanel.cpp\n    src/Slic3r/App/Desktop/AssistantPanel.hpp' },
  { file: `${CODE}/MainFrame.cpp`, after: /^#include "MainFrame\.hpp"[ \t]*$/gm, add: '#include "AssistantPanel.hpp"' },
  { file: `${CODE}/MainFrame.cpp`, after: /^[ \t]+init_left_bar\(\w+\);[ \t]*$/gm, add: '    AssistantPanel::attach(this, m_left_bar);' },
];

// What the panel relies on. Checked first, to name the cause instead of a long compiler log.
export const NEEDS = [
  ['src/slic3r-shared/include/Slic3r/App/Mcp/McpServerStatus.hpp', /class McpServerStatusModel/],
  ['src/slic3r-shared/include/Slic3r/App/AppServices.hpp', /mcp_server_status_model\(\) const/],
  ['src/slic3r-shared/src/Slic3r/App/AppConfig.cpp', /"mcp_server_enabled"/],
  ['src/slic3r-shared-wx/include/Slic3r/App/WX/WebView/WebView.hpp', /bool web_view_create\(/],
];

export function apply(root) {
  const read = (f) => {
    try { return readFileSync(join(root, f), 'utf8'); } catch { throw new Error(`Missing file: ${f}`); }
  };
  for (const [file, pattern] of NEEDS) {
    if (!pattern.test(read(file))) throw new Error(`PrusaSlicer changed: ${pattern} is not in ${file}`);
  }
  const out = new Map();
  for (const { file, after, add } of EDITS) {
    const text = out.get(file) ?? read(file);
    if (text.includes(add.split('\n')[0].trim())) throw new Error(`Already applied: ${file}`);
    const found = [...text.matchAll(after)];
    if (found.length !== 1) throw new Error(`PrusaSlicer changed: ${after} found ${found.length} times in ${file}`);
    const at = found[0].index + found[0][0].replace(/\r$/, '').length;
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    out.set(file, text.slice(0, at) + eol + add.replaceAll('\n', eol) + text.slice(at));
  }
  for (const [file, text] of out) writeFileSync(join(root, file), text);
  for (const f of ['AssistantPanel.cpp', 'AssistantPanel.hpp']) {
    copyFileSync(new URL(`overlay/${f}`, import.meta.url), join(root, CODE, f));
  }
  return [...out.keys()];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) { console.error('Usage: node apply.mjs <PrusaSlicer source folder>'); process.exit(2); }
  try { console.log(`Panel added. Changed: ${apply(process.argv[2]).join(', ')}`); } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
