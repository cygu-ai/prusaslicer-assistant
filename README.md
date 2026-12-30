# AI assistant for PrusaSlicer 3

A chat panel on the right side of PrusaSlicer. The assistant sees the bed, the objects and the settings, and can change them with your approval. Unofficial project, not affiliated with Prusa Research.

**Website, with screenshots and downloads: [slicer-assistant.pages.dev](https://slicer-assistant.pages.dev)**

## How it works

```
Panel (C++, in PrusaSlicer) -> local service (Node) -> ACP agent (Claude)
                                       |
                                       v
                       official MCP server of PrusaSlicer
```

- PrusaSlicer 3 already has an MCP server for AI agents. The assistant builds on it.
- The panel only shows the page of the service. It takes two files, plus three small additions to the PrusaSlicer code.
- By default, the service asks for your approval before each change. The agent has no access to the terminal or to your files, and never receives the MCP key.

## What it knows

Four guides, based on the Prusa Knowledge Base, tell the assistant how to work. It reads the right one by itself when you ask it to:

- check a print before you start it: supports, adhesion, thin walls;
- choose settings for a material and a use;
- compare settings: time, filament, strength;
- fix a print defect: stringing, warping, visible layers and others.

They are in the `skills` folder. To add one, put a `.md` file there that starts with a `description`, then restart the assistant.

## Installation (Windows)

You need [Node.js](https://nodejs.org) 22 or later and a [Claude Console](https://platform.claude.com) account. The assistant is free, but Anthropic bills you for the use of the AI.

In the project folder:

```powershell
npm ci
node src/main.mjs --register
```

Then connect the assistant to Anthropic in one of these two ways:

- **Through a web page, with no key to copy.** In the project folder, run the command below and sign in to the Console on the page that opens. This sign-in is shared with Claude Code and can replace the one you already use there.

  ```powershell
  node node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js --cli auth login --console
  ```

- **With an API key** created in the Console. Save it in a Windows environment variable named `ANTHROPIC_API_KEY` (Start menu → *Edit environment variables for your account*), then restart PrusaSlicer. Claude Code and other tools that read this variable will use this key too. Never publish it, for example in an issue or a screenshot.

This project does not offer sign-in with a Claude.ai account: [Anthropic asks third-party developers to use the Console](https://code.claude.com/docs/en/legal-and-compliance) for their applications.

Then download PrusaSlicer with the panel from the *Releases* of this repository. The program is not signed, so Windows shows a warning the first time you start it. The **AI** button on the right, or Ctrl+Shift+A, opens the panel.

With the official PrusaSlicer, without the panel: turn on *Preferences → Services → Enable MCP server*, then run `node src/main.mjs --open`.

## New PrusaSlicer versions

Every night, GitHub looks for a new 3.x version (betas included, alphas excluded), adds the panel, compiles it, opens it, checks the panel and the tools, then publishes it. If this fails, an issue is created and the earlier versions stay available. GitHub pauses this search after 60 days without activity in the repository; you can turn it back on from the *Actions* tab.

To check the version that is open on your PC:

```powershell
node src/selftest.mjs
```

## License

AGPL-3.0, like PrusaSlicer. The published programs are built from [prusa3d/PrusaSlicer](https://github.com/prusa3d/PrusaSlicer) at the version shown, changed by `prusaslicer/apply.mjs`.
