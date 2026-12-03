// Shared by the server, the hook installer and the command line: where things live.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME = os.homedir();
// Our own files (event log, music folder, pid file) live outside the code folder, so updates never touch them.
const APP_HOME = process.env.AGENT_OFFICE_HOME || path.join(HOME, '.agent-office');
const PORT = Number(process.env.AGENT_OFFICE_PORT || 4777);
const VERSION = (() => { try { return require('./package.json').version; } catch { return '0.0.0'; } })();

const looksLikeConfig = (d) => ['projects', 'sessions', 'settings.json'].some((x) => fs.existsSync(path.join(d, x)));

// Every Claude Code account on this machine: ~/.claude, any ~/.claude-<name> folder (a second account),
// CLAUDE_CONFIG_DIR, and anything listed in AGENT_OFFICE_CONFIG_DIRS (separated like PATH).
function configDirs() {
  const found = new Map();
  const add = (d) => {
    if (!d) return;
    try {
      const abs = path.resolve(d.replace(/^~(?=$|[\\/])/, HOME));
      if (!fs.statSync(abs).isDirectory()) return;
      const real = fs.realpathSync(abs);
      if (![...found.values()].includes(real)) found.set(abs, real);
    } catch { /* missing or unreadable: skip */ }
  };
  add(process.env.CLAUDE_CONFIG_DIR);
  for (const d of String(process.env.AGENT_OFFICE_CONFIG_DIRS || '').split(path.delimiter)) add(d.trim());
  add(path.join(HOME, '.claude'));
  try {
    for (const n of fs.readdirSync(HOME)) {
      if (/^\.claude[-_.][\w.-]+$/.test(n) && n !== '.claude.json') {
        const d = path.join(HOME, n);
        if (looksLikeConfig(d)) add(d);
      }
    }
  } catch { /* unreadable home: only the defaults */ }
  return [...found.keys()];
}

// A short label for an account folder: ~/.claude -> "a", ~/.claude-b -> "b", ~/.claude-work -> "work".
function accountLabel(dir) {
  if (!dir) return 'a';
  const b = path.basename(dir);
  if (b === '.claude') return 'a';
  const m = b.match(/^\.claude[-_.](.+)$/);
  return (m ? m[1] : b.replace(/^\./, '')).toLowerCase().slice(0, 12) || 'a';
}

// The Node.js to put in hook commands and autostart files. process.execPath is often a versioned path
// (e.g. Homebrew's Cellar/node/24.10.0) that disappears on upgrade; prefer a stable link on PATH that
// points to the same program, so an upgrade doesn't break the hooks.
function stableNode() {
  let real; try { real = fs.realpathSync(process.execPath); } catch { return process.execPath; }
  const names = process.platform === 'win32' ? ['node.exe'] : ['node'];
  const dirs = String(process.env.PATH || '').split(path.delimiter).concat(['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']);
  for (const d of dirs) for (const n of names) {
    const cand = path.join(d, n);
    try { if (fs.realpathSync(cand) === real) return cand; } catch {}
  }
  return process.execPath;
}

module.exports = { HOME, APP_HOME, PORT, VERSION, configDirs, accountLabel, stableNode };
