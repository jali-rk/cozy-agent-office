#!/usr/bin/env node
// Adds (or with --uninstall removes) the Cozy Agent Office hook in the settings of every Claude Code account
// on this machine. Other settings and other tools' hooks are kept, and a backup is written first.
// The hook is registered as "async", so Claude Code never waits for it.
// Not needed if you installed Cozy Agent Office as a Claude Code plugin: the plugin brings its own hooks.
'use strict';
const fs = require('fs');
const path = require('path');
const { configDirs, stableNode } = require('./common');

const EVENTS = [
  'SessionStart', 'SessionEnd', 'UserPromptSubmit', 'Stop', 'PreToolUse', 'PostToolUse',
  'PostToolUseFailure', 'PermissionRequest', 'Notification', 'SubagentStart', 'SubagentStop',
  'PreCompact', 'TaskCompleted', 'TeammateIdle',
];
const MARK = '--agent-office';
const HOOK = path.join(__dirname, 'hook.js');
const COMMAND = `"${stableNode()}" "${HOOK}" ${MARK}`;
const isOurs = (h) => typeof h.command === 'string' && (h.command.includes(MARK) || /agent-office[\\/]hook\.js/.test(h.command));
const pluginOn = (settings) => Object.entries(settings.enabledPlugins || {}).some(([k, v]) => v && /^(cozy-)?agent-office@/.test(k));

function run(uninstall, quiet) {
  const seen = new Set();
  const results = [];
  for (const dir of configDirs()) {
    const file = path.join(dir, 'settings.json');
    let real = file;
    try { real = fs.realpathSync(file); } catch { /* no settings file yet */ }
    if (seen.has(real)) { results.push(`${file} → same file as above`); continue; }
    seen.add(real);
    let settings = {};
    if (fs.existsSync(real)) {
      try { settings = JSON.parse(fs.readFileSync(real, 'utf8')); }
      catch { results.push(`${real} → could not read it (not valid JSON), left unchanged`); continue; }
      const backup = real + '.agent-office.backup';
      if (!fs.existsSync(backup)) fs.copyFileSync(real, backup);
    } else if (uninstall) continue;

    const usePlugin = !uninstall && pluginOn(settings);
    settings.hooks = settings.hooks || {};
    for (const ev of EVENTS) {
      const groups = (settings.hooks[ev] || [])
        .map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !isOurs(h)) }))
        .filter((g) => g.hooks.length > 0);
      if (!uninstall && !usePlugin) groups.push({ matcher: '', hooks: [{ type: 'command', command: COMMAND, async: true, timeout: 10 }] });
      if (groups.length) settings.hooks[ev] = groups; else delete settings.hooks[ev];
    }
    if (!Object.keys(settings.hooks).length) delete settings.hooks;

    const tmp = real + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(settings, null, 2) + '\n');
    fs.renameSync(tmp, real);
    results.push(uninstall ? `Removed from ${real}` : usePlugin ? `${real} → the Cozy Agent Office plugin is installed there, so no extra hook was added` : `Installed in ${real}`);
  }
  if (!quiet) for (const r of results) console.log(r);
  return results;
}

// Is the hook installed, and does the Node.js it points to still exist? (Used by `cli.js status`.)
function check() {
  const out = [];
  const seen = new Set();
  for (const dir of configDirs()) {
    const file = path.join(dir, 'settings.json');
    let real = file; try { real = fs.realpathSync(file); } catch {}
    if (seen.has(real)) continue;
    seen.add(real);
    let settings = {}; try { settings = JSON.parse(fs.readFileSync(real, 'utf8')); } catch {}
    const ours = Object.values(settings.hooks || {}).flatMap((g) => g.flatMap((x) => x.hooks || [])).filter(isOurs);
    const node = ours[0]?.command.match(/^"([^"]+)"/)?.[1];
    out.push({
      dir, plugin: pluginOn(settings), hooks: ours.length,
      nodeOk: !node || fs.existsSync(node), node, async: ours.every((h) => h.async === true),
    });
  }
  return out;
}

if (require.main === module) run(process.argv.includes('--uninstall'));
module.exports = { run, check, EVENTS };
