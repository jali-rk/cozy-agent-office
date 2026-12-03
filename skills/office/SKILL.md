---
name: office
description: Open, check or stop Cozy Agent Office, the pixel office that shows every Claude Code chat on this computer as a character. Use when the user asks to open, show, start, stop or check the agent office.
---

# Cozy Agent Office

Cozy Agent Office is a local web page (http://127.0.0.1:4777) that shows every Claude Code chat on this computer.
It is started automatically by its hooks, but it can also be controlled directly.

Run the matching command with Bash, then tell the user the result in one or two sentences:

- Open it (starts it if needed and opens the browser): `node "${CLAUDE_PLUGIN_ROOT}/cli.js" start`
- What it can see, and whether the hooks work: `node "${CLAUDE_PLUGIN_ROOT}/cli.js" status`
- A demo with made-up agents: `node "${CLAUDE_PLUGIN_ROOT}/cli.js" demo`
- Stop it: `node "${CLAUDE_PLUGIN_ROOT}/cli.js" stop`
- Start it when the user logs in: `node "${CLAUDE_PLUGIN_ROOT}/cli.js" autostart on` (or `off`)

Everything runs on this computer; nothing is sent anywhere. The user's music folder and logs are in `~/.agent-office`.
