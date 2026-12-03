#!/usr/bin/env node
// Cozy Agent Office command line: start / stop the office, run the demo, install or remove the Claude Code hooks.
// Works on macOS, Windows and Linux. Node built-ins only. Run `agent-office help` for the commands.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { spawn } = require('child_process');
const { APP_HOME, PORT, VERSION, configDirs, stableNode } = require('./common');
const installer = require('./install-hooks');

const DIR = __dirname;
const DEMO_PORT = PORT + 1;
const DEMO_HOME = path.join(APP_HOME, 'demo');
const url = (port) => `http://127.0.0.1:${port}`;
const plat = process.platform;

// ---------- helpers ----------
function get(port, p = '/api/health') {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: p, timeout: 1000 }, (res) => {
      let b = ''; res.on('data', (c) => (b += c));
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch { resolve(null); } });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitUp(port, ms = 6000) { for (let t = 0; t < ms; t += 200) { if (await get(port)) return true; await sleep(200); } return false; }
async function waitDown(port, ms = 4000) { for (let t = 0; t < ms; t += 200) { if (!(await get(port))) return true; await sleep(200); } return false; }
function spawnDetached(script, env, logFile) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const out = fs.openSync(logFile, 'a');
  const child = spawn(process.execPath, [path.join(DIR, script)], { cwd: DIR, env: { ...process.env, ...env }, detached: true, stdio: ['ignore', out, out], windowsHide: true });
  child.unref();
  return child.pid;
}
function openBrowser(u) {
  if (process.argv.includes('--no-open')) return;
  const [cmd, args] = plat === 'darwin' ? ['open', [u]] : plat === 'win32' ? ['cmd', ['/c', 'start', '""', u]] : ['xdg-open', [u]];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true }).on('error', () => {}).unref(); } catch {}
}
function kill(pid) { try { process.kill(pid, 'SIGTERM'); return true; } catch { return false; } }
function readPid(file) { try { return Number(fs.readFileSync(file, 'utf8').trim()) || 0; } catch { return 0; } }

// ---------- commands ----------
async function start() {
  const hooks = installer.check();
  if (!hooks.some((h) => h.hooks || h.plugin)) console.log('Note: the Claude Code hooks are not installed yet, so only open chats (without live details) will show.\n      Run: agent-office install');
  if (await get(PORT)) console.log(`Cozy Agent Office is already running: ${url(PORT)}`);
  else {
    spawnDetached('server.js', {}, path.join(APP_HOME, 'office.log'));
    if (!(await waitUp(PORT))) { console.log(`It did not start. See ${path.join(APP_HOME, 'office.log')}`); process.exitCode = 1; return; }
    console.log(`Cozy Agent Office started: ${url(PORT)}`);
  }
  openBrowser(url(PORT));
}

async function demo() {
  if (!(await get(DEMO_PORT))) {
    fs.rmSync(path.join(DEMO_HOME, 'transcripts'), { recursive: true, force: true });
    spawnDetached('server.js', { AGENT_OFFICE_PORT: String(DEMO_PORT), AGENT_OFFICE_NO_SEED: '1', AGENT_OFFICE_DATA: DEMO_HOME }, path.join(DEMO_HOME, 'server.log'));
    if (!(await waitUp(DEMO_PORT))) { console.log(`The demo did not start. See ${path.join(DEMO_HOME, 'server.log')}`); process.exitCode = 1; return; }
  }
  const dpid = readPid(path.join(DEMO_HOME, 'demo.pid'));
  if (!dpid || !alive(dpid)) {
    const pid = spawnDetached('demo.js', { AGENT_OFFICE_PORT: String(DEMO_PORT), AGENT_OFFICE_DEMO_HOME: DEMO_HOME }, path.join(DEMO_HOME, 'demo.log'));
    fs.writeFileSync(path.join(DEMO_HOME, 'demo.pid'), String(pid));
  }
  console.log(`Demo with made-up agents: ${url(DEMO_PORT)}\nStop it with: agent-office stop demo`);
  openBrowser(url(DEMO_PORT));
}
function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }

async function stopOne(port, label) {
  const h = await get(port);
  if (!h || h.app !== 'agent-office') return false;
  kill(h.pid);
  if (!(await waitDown(port))) console.log(`The ${label} did not stop; its process id is ${h.pid}.`);
  return true;
}
async function stop(which = 'all') {
  let n = 0;
  if (which === 'all' || which === 'demo') {
    const dpid = readPid(path.join(DEMO_HOME, 'demo.pid'));
    if (dpid && alive(dpid)) { kill(dpid); n++; }
    try { fs.unlinkSync(path.join(DEMO_HOME, 'demo.pid')); } catch {}
    if (await stopOne(DEMO_PORT, 'demo')) n++;
  }
  if ((which === 'all' || which === 'office') && await stopOne(PORT, 'office')) n++;
  console.log(n ? `Stopped ${which === 'all' ? 'everything' : 'the ' + which}.` : 'Nothing was running.');
  if (n && (which === 'all' || which === 'office') && autostartFile() && fs.existsSync(autostartFile())) console.log('(Autostart is on, so it will start again next time you log in.)');
}

async function status() {
  const h = await get(PORT), d = await get(DEMO_PORT);
  console.log(`Cozy Agent Office ${VERSION}`);
  console.log(`Accounts:   ${configDirs().map((x) => x.replace(os.homedir(), '~')).join(', ') || 'none found'}`);
  for (const c of installer.check()) {
    const where = c.dir.replace(os.homedir(), '~');
    let msg = c.plugin ? 'plugin installed' : c.hooks ? `hooks installed${c.async ? ' (background, Claude never waits)' : ' (old style: run install again)'}` : 'no hooks: only open chats show, without live details';
    if (c.hooks && !c.nodeOk) msg = `hooks point to a Node.js that no longer exists (${c.node}). Run: agent-office install`;
    console.log(`Hooks:      ${where}: ${msg}`);
  }
  console.log(`Autostart:  ${autostartFile() && fs.existsSync(autostartFile()) ? 'on (starts when you log in)' : 'off'}`);
  if (h) {
    const list = (await get(PORT, '/api/state')) || [];
    const by = (st) => list.filter((s) => s.status === st).length;
    console.log(`Office:     running at ${url(PORT)} · ${list.length} chats: ${by('working')} working, ${by('waiting')} need you, ${by('idle')} idle`);
    console.log(`Live data:  ${h.hookEvents} hook events${h.lastHookAt ? `, last ${Math.round((Date.now() - h.lastHookAt) / 1000)}s ago` : ''} · open-chat list ${h.openChatListReadable ? 'readable' : 'not found'}${h.errors ? ` · ${h.errors} errors (see ${path.join(APP_HOME, 'office.log')})` : ''}`);
    for (const s of list) {
      console.log(`            ${s.status === 'working' ? '●' : s.status === 'waiting' ? '!' : '○'} [${(s.account || 'a').toUpperCase()}] ${s.project} · ${s.title || s.id.slice(0, 8)}${s.phase && s.status === 'working' ? ' · ' + s.phase.label : ''}`);
    }
  } else console.log('Office:     not running (agent-office start)');
  console.log(`Demo:       ${d ? 'running at ' + url(DEMO_PORT) : 'not running'}`);
  console.log(`Music:      put your own audio files in ${path.join(APP_HOME, 'music')}`);
}

// ---------- autostart ----------
function autostartFile() {
  if (plat === 'darwin') return path.join(os.homedir(), 'Library', 'LaunchAgents', 'local.agent-office.plist');
  if (plat === 'win32') return path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'agent-office.vbs');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'agent-office.desktop');
}
function autostart(mode) {
  const file = autostartFile();
  const node = stableNode(), server = path.join(DIR, 'server.js'), log = path.join(APP_HOME, 'office.log');
  if (mode === 'off') {
    if (!fs.existsSync(file)) { console.log('Autostart is already off.'); return; }
    fs.rmSync(file);
    console.log('Autostart off.');
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.mkdirSync(APP_HOME, { recursive: true });
  const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  if (plat === 'darwin') {
    fs.writeFileSync(file, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>local.agent-office</string>
  <key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(server)}</string></array>
  <key>WorkingDirectory</key><string>${xml(DIR)}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict></plist>
`);
  } else if (plat === 'win32') {
    fs.writeFileSync(file, `CreateObject("WScript.Shell").Run """${node}"" ""${server}""", 0, False\r\n`);
  } else {
    fs.writeFileSync(file, `[Desktop Entry]\nType=Application\nName=Cozy Agent Office\nExec="${node}" "${server}"\nX-GNOME-Autostart-enabled=true\nNoDisplay=true\n`);
  }
  console.log(`Autostart on: the office starts each time you log in (${file}).`);
}

async function uninstall() {
  await stop('all');
  installer.run(true);
  if (fs.existsSync(autostartFile())) autostart('off');
  console.log(`\nCozy Agent Office is switched off and Claude Code no longer sends it anything.
Your data folder ${APP_HOME} (event log, music) is kept; delete it if you want it gone.`);
}

const HELP = `Cozy Agent Office ${VERSION}: see every Claude Code chat on this computer as a character in a pixel office.

  agent-office start              start the office (if needed) and open it in the browser
  agent-office demo               open a demo with made-up agents on port ${DEMO_PORT}
  agent-office stop [demo|office] stop everything, or just the demo or the office
  agent-office status             what is running, which accounts are watched, and every chat it can see
  agent-office install            add the Claude Code hooks to every account (not needed with the plugin)
  agent-office uninstall          stop, remove the hooks and autostart
  agent-office autostart on|off   start the office automatically when you log in

  Add --no-open to start or demo to skip opening the browser.
  (Without the npm package, run these as: node cli.js <command>)`;

(async () => {
  const [cmd, arg] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  switch (cmd) {
    case 'start': return start();
    case 'demo': return demo();
    case 'stop': return stop(arg || 'all');
    case 'status': return status();
    case 'install': installer.run(false); console.log('\nChats started from now on report to the office. A chat that was already open may need restarting before its live details appear.'); return;
    case 'uninstall': return uninstall();
    case 'autostart': if (arg === 'on' || arg === 'off') return autostart(arg); break;
    case 'version': case '-v': console.log(VERSION); return;
    case undefined: case 'help': case '-h': break;
    default: console.log(`Unknown command: ${cmd}\n`);
  }
  console.log(HELP);
})();
