#!/usr/bin/env node
// Cozy Agent Office hook: forwards one Claude Code hook event to the local Cozy Agent Office server.
// Safety rules, because this runs inside Claude Code:
//   - it is registered as an async hook, so Claude never waits for it;
//   - it never prints anything, never blocks, and always exits with code 0 within one second;
//   - any error at all is swallowed.
// If the office isn't running, it starts it in the background (at most once every 30 seconds).
// Set AGENT_OFFICE_AUTOSTART=0 to turn that off.
'use strict';
const done = () => process.exit(0);
process.on('uncaughtException', done);
process.on('unhandledRejection', done);
setTimeout(done, 1000).unref();

try { main(); } catch { done(); }

function main() {
  const http = require('http');
  const PORT = Number(process.env.AGENT_OFFICE_PORT || 4777);
  const MAX_STR = 400, MAX_ARR = 60;
  // Keep payloads small: long strings (file contents, diffs, command output) are cut.
  const trim = (v, depth = 0) => {
    if (typeof v === 'string') return v.length > MAX_STR ? v.slice(0, MAX_STR) + '…' : v;
    if (Array.isArray(v)) return v.slice(0, MAX_ARR).map((x) => trim(x, depth + 1));
    if (v && typeof v === 'object') {
      if (depth > 6) return '[…]';
      const out = {};
      for (const k of Object.keys(v)) out[k] = trim(v[k], depth + 1);
      return out;
    }
    return v;
  };

  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => { if (raw.length < 4e6) raw += c; });
  process.stdin.on('error', done);
  process.stdin.on('end', () => {
    let evt;
    try { evt = JSON.parse(raw); } catch { return done(); }
    const body = JSON.stringify({
      ...trim(evt),
      _ts: Date.now(),
      _env: {
        configDir: process.env.CLAUDE_CONFIG_DIR || '',
        entrypoint: process.env.CLAUDE_CODE_ENTRYPOINT || '',
        termProgram: process.env.TERM_PROGRAM || '',
        claudePid: process.ppid,
      },
    });
    const req = http.request(
      { host: '127.0.0.1', port: PORT, path: '/hook', method: 'POST', timeout: 700,
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } },
      (res) => { res.resume(); res.on('end', done); }
    );
    req.on('error', (e) => { if (e && e.code === 'ECONNREFUSED') startOffice(); done(); });
    req.on('timeout', () => { req.destroy(); done(); });
    req.end(body);
  });
}

// The office isn't running: start it in the background, detached from Claude Code.
function startOffice() {
  try {
    if (process.env.AGENT_OFFICE_AUTOSTART === '0') return;
    const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
    const home = process.env.AGENT_OFFICE_HOME || path.join(os.homedir(), '.agent-office');
    fs.mkdirSync(home, { recursive: true });
    const stamp = path.join(home, '.autostart');
    try { if (Date.now() - fs.statSync(stamp).mtimeMs < 30000) return; } catch {}
    fs.writeFileSync(stamp, String(Date.now()));
    const log = fs.openSync(path.join(home, 'office.log'), 'a');
    const env = {};
    for (const k of ['PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'AGENT_OFFICE_PORT', 'AGENT_OFFICE_HOME', 'AGENT_OFFICE_CONFIG_DIRS']) if (process.env[k]) env[k] = process.env[k];
    const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], { detached: true, stdio: ['ignore', log, log], windowsHide: true, env });
    child.unref();
  } catch { /* never mind: the office just isn't shown */ }
}
