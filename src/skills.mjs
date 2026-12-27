// The guides in skills/, served to the agent as one read-only tool. The agent has no access to files,
// so it asks for a guide by name. Adding a guide means adding a .md file, nothing else.
import { readdirSync, readFileSync } from 'node:fs';

const DIR = new URL('../skills/', import.meta.url);

/** Map from name to { description, body }. A guide starts with a front matter that has a description. */
const skills = new Map(readdirSync(DIR).filter((f) => f.endsWith('.md')).sort().map((file) => {
  const m = /^---\r?\ndescription: (.+?)\r?\n---\r?\n([\s\S]+)$/.exec(readFileSync(new URL(file, DIR), 'utf8'));
  if (!m) throw new Error(`skills/${file} must start with a description.`);
  return [file.slice(0, -3), { description: m[1], body: m[2].trim() }];
}));

export const SKILL_TOOL = {
  name: 'read_assistant_skill',
  title: 'Read guide',
  description: `Returns a guide with the steps, the options and the advice for a kind of task. Guides:\n${
    [...skills].map(([name, s]) => `- ${name}: ${s.description}`).join('\n')}`,
  inputSchema: {
    type: 'object',
    properties: { skill: { type: 'string', enum: [...skills.keys()], description: 'The name of the guide.' } },
    required: ['skill'],
  },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};

/** Only names from the list are accepted, never a path. */
export function readSkill(name) {
  const skill = skills.get(name);
  return skill
    ? { content: [{ type: 'text', text: skill.body }] }
    : { content: [{ type: 'text', text: `Unknown guide. Available: ${[...skills.keys()].join(', ')}` }], isError: true };
}
