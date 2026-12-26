// Decides which tool calls run at once and which need the user's consent.
// The decision comes from the hints each PrusaSlicer tool publishes, never from a list of names,
// so tools added by a later PrusaSlicer version are covered without a change here.

export const MCP_NAME = 'prusaslicer';
const PREFIX = `mcp__${MCP_NAME}__`;

export const MODES = ['ask', 'edits', 'all'];

/** The PrusaSlicer tool behind an agent tool name, or null for any other tool. */
export function prusaToolName(agentToolName) {
  return typeof agentToolName === 'string' && agentToolName.startsWith(PREFIX)
    ? agentToolName.slice(PREFIX.length)
    : null;
}

/** 'read', 'edit' or 'destructive'. Missing or unclear hints count as destructive. */
export function classify(tool) {
  const hints = tool?.annotations;
  if (!hints) return 'destructive';
  if (hints.readOnlyHint === true) return 'read';
  return hints.readOnlyHint === false && hints.destructiveHint === false ? 'edit' : 'destructive';
}

/** 'allow', 'ask' or 'deny'. `tools` is a Map from tool name to its MCP definition. */
export function decide(mode, agentToolName, tools) {
  const name = prusaToolName(agentToolName);
  if (name === null) return 'deny';
  const kind = classify(tools.get(name));
  if (kind === 'read') return 'allow';
  if (mode === 'all') return 'allow';
  if (mode === 'edits' && kind === 'edit') return 'allow';
  return 'ask';
}
