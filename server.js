#!/usr/bin/env node
// Cozy Agent Office server: receives Claude Code hook events, keeps a live model of every session,
// and streams it to the browser with Server-Sent Events. Node built-ins only.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { classify, inferPhase, PHASE_LABEL } = require('./classify');
const { APP_HOME, PORT, VERSION, configDirs, accountLabel } = require('./common');

const HOST = '127.0.0.1';
const PUBLIC = path.join(__dirname, 'public');
const DATA = process.env.AGENT_OFFICE_DATA || APP_HOME; // the demo uses its own folder
const EVENT_LOG = path.join(DATA, 'events.jsonl');
const MUSIC = path.join(APP_HOME, 'music');
const PID_FILE = path.join(DATA, 'server.pid');
const AUDIO = { '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.flac': 'audio/flac', '.webm': 'audio/webm' };
const LOG_MAX = 8 * 1024 * 1024;
const SEED_WINDOW_MS = 45 * 60 * 1000; // show sessions active in the last 45 min on startup
const STALE_MS = 90 * 60 * 1000;       // drop sessions (without a known process) quiet this long
const TIMELINE_MAX = 120;
const HOME = os.homedir();
let CONFIG_DIRS = configDirs();                       // every Claude Code account found on this machine
setInterval(() => { CONFIG_DIRS = configDirs(); }, 60000).unref();

fs.mkdirSync(DATA, { recursive: true });
try { fs.mkdirSync(MUSIC, { recursive: true }); } catch {}
const health = { startedAt: Date.now(), hookEvents: 0, lastHookAt: 0, registryOk: false, duplicates: 0, errors: 0 };

// A viewer must never fall over: log unexpected errors and keep going.
process.on('uncaughtException', (e) => { health.errors++; console.error('[agent-office] unexpected error:', e && e.stack || e); });
process.on('unhandledRejection', (e) => { health.errors++; console.error('[agent-office] unexpected rejection:', e); });

/** @type {Map<string, any>} */
const sessions = new Map();
let seq = 0;

// ---------- helpers ----------
const base = (p) => (p ? path.basename(String(p)) : '');
const short = (s, n = 60) => {
  s = String(s ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
};
function accountOf(configDir, transcriptPath) {
  const d = configDir || (transcriptPath && CONFIG_DIRS.find((c) => transcriptPath.startsWith(c + path.sep))) || '';
  return accountLabel(d);
}
// ---------- transcript reading (title, last prompt, context size) ----------
function readTail(file, bytes) {
  try {
    const fd = fs.openSync(file, 'r');
    const { size } = fs.fstatSync(fd);
    const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split('\n');
    if (start > 0) lines.shift();
    return lines;
  } catch { return []; }
}
function firstCwd(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(64 * 1024);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    const m = buf.slice(0, n).toString('utf8').match(/"cwd":"((?:[^"\\]|\\.)*)"/);
    return m ? JSON.parse('"' + m[1] + '"') : '';
  } catch { return ''; }
}
function scanTranscript(file) {
  const info = { startCwd: firstCwd(file) };
  for (const line of readTail(file, 400 * 1024).reverse()) {
    if (!line) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (!info.title && o.type === 'custom-title' && o.customTitle) info.title = o.customTitle;
    if (!info.title && o.type === 'ai-title' && o.aiTitle) info.title = o.aiTitle;
    if (!info.cwd && o.cwd) info.cwd = o.cwd;
    if (!info.tokens && o.type === 'assistant' && o.message?.usage) {
      const u = o.message.usage;
      info.tokens = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0);
    }
    if (!info.lastPrompt && o.type === 'last-prompt' && typeof o.lastPrompt === 'string') info.lastPrompt = o.lastPrompt;
    // who spoke last: an assistant text reply means the chat finished and is waiting for you
    if (!info.lastRole && !o.isSidechain && (o.type === 'user' || o.type === 'assistant')) {
      const c = o.message?.content;
      const text = o.type === 'assistant' && Array.isArray(c) ? c.filter((b) => b.type === 'text' && b.text?.trim()).map((b) => b.text).join(' ') : '';
      const toolResult = o.type === 'user' && Array.isArray(c) && c.some((b) => b.type === 'tool_result');
      if (o.type === 'assistant' && text) { info.lastRole = 'assistant'; info.lastReply = text; info.lastReplyAt = Date.parse(o.timestamp) || 0; }
      else if (o.type === 'user' && !toolResult) info.lastRole = 'user';
    }
    if (info.title && info.cwd && info.tokens && info.lastPrompt && info.lastRole) break;
  }
  return info;
}

// ---------- session model ----------
function newSession(id, init = {}) {
  return {
    id, title: '', cwd: '', project: '', account: 'a', entrypoint: '', pid: 0,
    transcriptPath: '', status: 'idle', activity: null, lastPrompt: '', tokens: 0,
    todos: [], files: {}, timeline: [], subagents: {}, pendingBriefs: [],
    counts: { read: 0, write: 0, run: 0, web: 0, delegate: 0, plan: 0, talk: 0, tool: 0, ask: 0 },
    phase: null, talk: null, visitor: null, say: null, thinkingAt: 0, _recent: [],
    startedAt: Date.now(), lastEventAt: Date.now(), turnStartedAt: 0, seeded: false, ended: false,
    ...init,
  };
}
function getSession(evt) {
  const id = evt.session_id;
  let s = sessions.get(id);
  if (!s) { s = newSession(id); sessions.set(id, s); }
  const env = evt._env || {};
  if (evt.cwd && !s.cwd) { s.cwd = evt.cwd; s.project = base(evt.cwd); }
  if (evt.transcript_path) s.transcriptPath = evt.transcript_path;
  if (env.configDir || evt.transcript_path) s.account = accountOf(env.configDir, evt.transcript_path);
  if (env.entrypoint) s.entrypoint = env.entrypoint;
  if (env.claudePid) s.pid = env.claudePid;
  s.hookAt = Date.now();   // live details are arriving for this chat
  s.seeded = false;
  s.ended = false;
  s.lastEventAt = evt._ts || Date.now();
  return s;
}
function addTimeline(s, entry) {
  s.timeline.push({ seq: ++seq, ts: Date.now(), ...entry });
  if (s.timeline.length > TIMELINE_MAX) s.timeline.splice(0, s.timeline.length - TIMELINE_MAX);
}
function touchFile(s, file, kind) {
  if (!file) return;
  const rel = s.cwd && file.startsWith(s.cwd + path.sep) ? file.slice(s.cwd.length + 1) : file.replace(HOME, '~');
  const f = s.files[rel] || (s.files[rel] = { reads: 0, edits: 0, last: 0 });
  if (kind === 'write') f.edits++; else f.reads++;
  f.last = Date.now();
  const keys = Object.keys(s.files);
  if (keys.length > 200) {
    keys.sort((a, b) => s.files[a].last - s.files[b].last).slice(0, keys.length - 200).forEach((k) => delete s.files[k]);
  }
}
function updateTodos(s, tool, input, response) {
  if (tool === 'TodoWrite' && Array.isArray(input.todos)) {
    s.todos = input.todos.map((t, i) => ({ id: String(i), text: t.content || t.activeForm || '', status: t.status || 'pending' }));
  } else if (tool === 'TaskCreate') {
    const id = String(response?.task?.id ?? response?.id ?? response?.taskId ?? s.todos.length + 1);
    s.todos.push({ id, text: input.subject || input.description || 'Task', status: 'pending' });
  } else if (tool === 'TaskUpdate') {
    const t = s.todos.find((x) => x.id === String(input.taskId ?? input.id));
    if (t) {
      if (input.status) t.status = input.status;
      if (input.subject) t.text = input.subject;
    }
    if (input.status === 'deleted') s.todos = s.todos.filter((x) => x !== t);
  }
}

// The same event can arrive twice if the hook is installed both as a plugin and in settings: keep one.
const recentKeys = new Map();
function duplicate(evt) {
  const key = [evt.session_id, evt.hook_event_name, evt.tool_use_id || '', evt.agent_id || '', String(evt.prompt || evt.message || '').slice(0, 80)].join('|');
  const now = Date.now(), seen = recentKeys.get(key);
  recentKeys.set(key, now);
  if (recentKeys.size > 2000) for (const [k, t] of recentKeys) if (now - t > 5000) recentKeys.delete(k);
  return seen && now - seen < 3000 && !['Notification'].includes(evt.hook_event_name) ? true : false;
}
function handle(evt) {
  if (!evt || typeof evt.session_id !== 'string' || typeof evt.hook_event_name !== 'string') return;
  if (duplicate(evt)) { health.duplicates++; return; }
  health.hookEvents++; health.lastHookAt = Date.now();
  logEvent(evt);
  const s = getSession(evt);
  const ev = evt.hook_event_name;
  const sub = evt.agent_id ? ensureSub(s, evt.agent_id, evt.agent_type) : null;
  const who = sub || s;

  switch (ev) {
    case 'SessionStart':
      s.status = 'idle'; s.activity = null;
      addTimeline(s, { kind: 'session', label: evt.source === 'resume' ? 'Session resumed' : 'Session started' });
      break;
    case 'UserPromptSubmit':
      s.status = 'working'; s.turnStartedAt = Date.now();
      s.doneAt = 0;   // you answered, so you've seen its last reply
      s.lastPrompt = String(evt.prompt || '');
      s.activity = { kind: 'think', label: 'Thinking about your request', since: Date.now() };
      s.phase = null; s._recent = [];
      addTimeline(s, { kind: 'prompt', label: short(evt.prompt, 140) });
      break;
    case 'PreToolUse': {
      const c = classify(evt.tool_name, evt.tool_input || {});
      who.activity = { ...c, tool: evt.tool_name, since: Date.now(), toolUseId: evt.tool_use_id };
      who.status = 'working';
      who._recent.push({ kind: c.kind, station: c.station, ts: Date.now() });
      if (who._recent.length > 12) who._recent.shift();
      const ph = inferPhase(who._recent, who.phase?.kind);
      if (ph && ph !== who.phase?.kind) who.phase = { kind: ph, label: PHASE_LABEL[ph], since: Date.now() };
      if (who.phase?.kind === 'run' && c.kind === 'run') who.phase.station = c.station;
      if (evt.tool_name === 'SendMessage') startTalk(s, sub, evt.tool_input || {});
      if (!sub) { s.status = 'working'; s.counts[c.kind] = (s.counts[c.kind] || 0) + 1; }
      if ((evt.tool_name === 'Agent' || evt.tool_name === 'Task') && !sub) {
        s.pendingBriefs.push({ description: evt.tool_input?.description || '', type: evt.tool_input?.subagent_type || '', name: evt.tool_input?.name || '' });
      }
      addTimeline(s, { kind: c.kind, label: c.label, agent: sub ? sub.id : undefined });
      break;
    }
    case 'PostToolUse':
    case 'PostToolUseFailure': {
      const input = evt.tool_input || {};
      const c = classify(evt.tool_name, input);
      const file = input.file_path || input.notebook_path;
      if (file && (c.kind === 'read' || c.kind === 'write')) touchFile(s, file, c.kind);
      if (ev === 'PostToolUse') updateTodos(s, evt.tool_name, input, evt.tool_response);
      if (ev === 'PostToolUseFailure') addTimeline(s, { kind: 'error', label: `Failed: ${c.label}`, agent: sub ? sub.id : undefined });
      if (who.activity && who.activity.toolUseId === evt.tool_use_id) {
        who.activity = { ...who.activity, done: true, endedAt: Date.now() };
      }
      if (!sub && s.status === 'waiting') s.status = 'working';
      break;
    }
    case 'PermissionRequest': {
      const c = classify(evt.tool_name, evt.tool_input || {});
      s.status = 'waiting';
      s.waitingFor = `Permission: ${c.label}`;
      addTimeline(s, { kind: 'waiting', label: `Asked permission: ${c.label}` });
      break;
    }
    case 'Notification': {
      const msg = String(evt.message || '');
      const type = evt.notification_type || '';
      if (type === 'permission_prompt' || /permission/i.test(msg)) {
        s.status = 'waiting'; s.waitingFor = short(msg, 80) || 'Needs your permission';
      } else if (type === 'idle_prompt' || /waiting for your input/i.test(msg)) {
        if (s.status !== 'working') s.status = 'idle';
      }
      if (msg) addTimeline(s, { kind: 'note', label: short(msg, 100) });
      break;
    }
    case 'Stop':
      if (sub) break;
      s.status = 'idle';
      s.activity = null;
      s.phase = null;
      s.lastTurnMs = s.turnStartedAt ? Date.now() - s.turnStartedAt : 0;
      s.doneAt = Date.now();   // finished: a new reply is waiting for you
      addTimeline(s, { kind: 'done', label: 'Finished and replied' });
      refreshTranscript(s);
      break;
    case 'SubagentStart': {
      const st = ensureSub(s, evt.agent_id, evt.agent_type);
      st.status = 'working';
      addTimeline(s, { kind: 'delegate', label: `Helper started: ${st.type}${st.description ? ' – ' + st.description : ''}`, agent: st.id });
      break;
    }
    case 'SubagentStop': {
      const st = s.subagents[evt.agent_id];
      if (st) {
        st.status = 'done'; st.endedAt = Date.now(); st.activity = null;
        addTimeline(s, { kind: 'done', label: `Helper finished: ${st.type}${st.description ? ' – ' + st.description : ''}`, agent: st.id });
      }
      break;
    }
    case 'PreCompact':
      s.activity = { kind: 'plan', label: 'Tidying its memory (compacting)', since: Date.now() };
      addTimeline(s, { kind: 'plan', label: 'Compacting memory' });
      break;
    case 'TaskCompleted':
      addTimeline(s, { kind: 'done', label: short(evt.task_subject || evt.subject || 'Task completed', 80) });
      break;
    case 'SessionEnd':
      s.ended = true; s.status = 'ended';
      addTimeline(s, { kind: 'session', label: 'Session closed' });
      setTimeout(() => { if (sessions.get(s.id)?.ended) { sessions.delete(s.id); broadcastRemove(s.id); } }, 15000);
      break;
  }
  if (s.status !== 'waiting') s.waitingFor = '';
  if (!s.titleCheckedAt || Date.now() - s.titleCheckedAt > 20000) refreshTranscript(s);
  markDirty(s.id);
}

function ensureSub(s, id, type) {
  let st = s.subagents[id];
  if (!st) {
    const brief = s.pendingBriefs.find((b) => !type || !b.type || b.type === type) || s.pendingBriefs[0];
    if (brief) s.pendingBriefs.splice(s.pendingBriefs.indexOf(brief), 1);
    st = s.subagents[id] = {
      id, type: type || brief?.type || 'helper', description: brief?.description || '', name: brief?.name || '',
      status: 'working', activity: null, startedAt: Date.now(), endedAt: 0, phase: null, _recent: [],
    };
  }
  return st;
}

// One agent messaging another: the sender walks over to the receiver's desk.
function startTalk(s, sub, input) {
  const to = String(input.to || '');
  const now = Date.now();
  let target = null;
  const m = to.match(/(\d+)\.sock/);
  if (m) target = [...sessions.values()].find((x) => x.pid === Number(m[1]));
  if (!target) target = sessions.get(to) || [...sessions.values()].find((x) => x.id !== s.id && (x.peerName === to || (x.title && x.title === to)));
  const who = sub || s;
  if (target && target.id !== s.id) {
    who.talk = { to: target.id, until: now + 12000 };
    target.visitor = { from: s.id, agent: sub ? sub.id : undefined, until: now + 12000 };
    addTimeline(target, { kind: 'talk', label: `Message from “${short(s.title || s.project, 40)}”` });
    markDirty(target.id);
  } else if (!sub && s.subagents[to]) {
    s.talk = { toAgent: to, until: now + 10000 };
  } else if (sub) {
    sub.talk = { toParent: true, until: now + 10000 };
  } else {
    s.talk = { phone: true, until: now + 8000 };
  }
}

// ---------- live narration: read what the agent writes between tool calls ----------
function tailTranscripts() {
  const now = Date.now();
  for (const s of sessions.values()) {
    if (!s.transcriptPath || s.ended) continue;
    if (s.status !== 'working' && now - s.lastEventAt > 90000) continue;
    let size;
    try { size = fs.statSync(s.transcriptPath).size; } catch { continue; }
    if (s._off === undefined || size < s._off) { s._off = size; s._partial = ''; continue; }
    if (size === s._off) continue;
    const len = Math.min(size - s._off, 4 * 1024 * 1024);
    let text = '';
    try {
      const fd = fs.openSync(s.transcriptPath, 'r');
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, s._off);
      fs.closeSync(fd);
      text = (s._partial || '') + buf.toString('utf8');
    } catch { continue; }
    s._off += len;
    const lines = text.split('\n');
    s._partial = lines.pop();
    let changed = false;
    for (const line of lines) {
      if (!line || line.length > 3e6) continue;
      let o; try { o = JSON.parse(line); } catch { continue; }
      if (o.isSidechain) continue;
      if (o.type === 'ai-title' && o.aiTitle && o.aiTitle !== s.title) { s.title = o.aiTitle; changed = true; }
      if (o.type !== 'assistant' || !Array.isArray(o.message?.content)) continue;
      const u = o.message.usage;
      if (u) s.tokens = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0);
      for (const b of o.message.content) {
        if (b.type === 'thinking' || b.type === 'redacted_thinking') { s.thinkingAt = now; changed = true; }
        if (b.type === 'text' && b.text && b.text.trim()) {
          const said = b.text.replace(/[#*`_>|]/g, '').replace(/\s+/g, ' ').trim();
          s.say = { text: short(said, 220), ts: now };
          addTimeline(s, { kind: 'say', label: short(said, 180) });
          changed = true;
        }
      }
    }
    if (changed) markDirty(s.id);
  }
}
setInterval(tailTranscripts, 1200);

function refreshTranscript(s) {
  s.titleCheckedAt = Date.now();
  if (!s.transcriptPath) return;
  const info = scanTranscript(s.transcriptPath);
  if (info.title) s.title = info.title;
  if (info.tokens) s.tokens = info.tokens;
  if (!s.lastPrompt && info.lastPrompt) s.lastPrompt = info.lastPrompt;
  const home = s.homeCwd || info.startCwd || info.cwd; // the folder the chat was opened in wins
  if (home && s.cwd !== home) { s.cwd = home; s.project = base(home); }
}

// ---------- open chats: Claude Code lists every running chat in <config>/sessions/<pid>.json ----------
// That list is the truth about which chats are open (any age, any VS Code window, terminal too).
const transcriptIndex = new Map(); // session id -> transcript path
function findTranscript(root, id) {
  if (transcriptIndex.has(id) && fs.existsSync(transcriptIndex.get(id))) return transcriptIndex.get(id);
  const projects = path.join(root, 'projects');
  let dirs = []; try { dirs = fs.readdirSync(projects); } catch { return ''; }
  for (const d of dirs) {
    const f = path.join(projects, d, id + '.jsonl');
    if (fs.existsSync(f)) { transcriptIndex.set(id, f); return f; }
  }
  return '';
}
function readRegistry() {
  const open = [];
  const roots = new Set(); // config dirs that keep such a list
  for (const root of CONFIG_DIRS) {
    const dir = path.join(root, 'sessions');
    let files; try { files = fs.readdirSync(dir); } catch { continue; }
    roots.add(root);
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      try {
        const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        if (typeof d.sessionId === 'string' && Number.isInteger(d.pid) && alive(d.pid)) open.push({ ...d, root });
      } catch { /* being rewritten; next scan */ }
    }
  }
  health.registryOk = roots.size > 0;
  return { open, roots };
}
function syncOpenChats() {
  const now = Date.now();
  const { open } = readRegistry();
  for (const r of open) {
    let s = sessions.get(r.sessionId);
    if (!s) {
      const file = findTranscript(r.root, r.sessionId);
      const info = file ? scanTranscript(file) : {};
      const home = r.cwd || info.startCwd || info.cwd;
      if (!home) continue;
      let mtime = now; try { mtime = fs.statSync(file).mtimeMs; } catch {}
      s = newSession(r.sessionId, {
        title: info.title || '', cwd: home, project: base(home), account: accountOf(r.root, file),
        entrypoint: r.entrypoint || '', transcriptPath: file, tokens: info.tokens || 0, lastPrompt: info.lastPrompt || '',
        lastEventAt: Math.min(mtime, r.updatedAt || mtime), startedAt: r.startedAt || mtime, seeded: true, titleCheckedAt: now,
        homeCwd: r.cwd || '',
      });
      // a reply from the last hour that came after your last message still counts as new after a restart
      if (info.lastRole === 'assistant' && info.lastReplyAt && now - info.lastReplyAt < 3600000 && r.status !== 'busy') {
        s.doneAt = info.lastReplyAt;
        s.say = { text: short(info.lastReply.replace(/[#*`_>|]/g, '').replace(/\s+/g, ' ').trim(), 220), ts: info.lastReplyAt };
      }
      sessions.set(s.id, s);
      markDirty(s.id);
    }
    if (r.cwd && s.homeCwd !== r.cwd) { s.homeCwd = r.cwd; s.cwd = r.cwd; s.project = base(r.cwd); markDirty(s.id); }
    if (s.pid !== r.pid || (r.name && s.peerName !== r.name)) { s.pid = r.pid; s.peerName = r.name || s.peerName; markDirty(s.id); }
    // No hook events from this chat (hooks not installed for its account, or a Claude Code change broke them):
    // fall back to the busy/idle state Claude Code itself keeps in the list of open chats.
    if (!s.hookAt || now - s.hookAt > 120000) {
      const busy = r.status === 'busy', idle = r.status === 'idle';
      if (busy && s.status !== 'working') {
        s.status = 'working'; s.activity = { kind: 'think', label: 'Working (no live details for this chat)', since: now };
        s.lastEventAt = now; markDirty(s.id);
      } else if (idle && s.status === 'working') {
        s.status = 'idle'; s.activity = null; s.phase = null; s.lastEventAt = Number(r.statusUpdatedAt) || now;
        s.doneAt = now; markDirty(s.id);
      }
      s.liveDetail = false;
    } else s.liveDetail = true;
  }
}

// ---------- startup seeding: open chats, plus recently active ones where no list of open chats exists ----------
function seed() {
  const now = Date.now();
  const { roots } = readRegistry();
  syncOpenChats();
  for (const root of CONFIG_DIRS) {
    if (roots.has(root)) continue; // this account lists its open chats, so a recent file alone does not mean open
    const projects = path.join(root, 'projects');
    let dirs = [];
    try { dirs = fs.readdirSync(projects); } catch { continue; }
    for (const d of dirs) {
      let files = [];
      try { files = fs.readdirSync(path.join(projects, d)); } catch { continue; }
      for (const f of files) {
        if (!f.endsWith('.jsonl')) continue;
        const file = path.join(projects, d, f);
        let st; try { st = fs.statSync(file); } catch { continue; }
        if (now - st.mtimeMs > SEED_WINDOW_MS) continue;
        const id = f.replace(/\.jsonl$/, '');
        if (sessions.has(id)) continue;
        const info = scanTranscript(file);
        const home = info.startCwd || info.cwd;
        if (!home) continue;
        sessions.set(id, newSession(id, {
          title: info.title || '', cwd: home, project: base(home), account: accountOf('', file),
          transcriptPath: file, tokens: info.tokens || 0, lastPrompt: info.lastPrompt || '',
          lastEventAt: st.mtimeMs, startedAt: st.mtimeMs, seeded: true, titleCheckedAt: now,
        }));
      }
    }
  }
}

// ---------- liveness ----------
function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
// your own music: audio files in ~/.agent-office/music (names only; nothing outside that folder is served)
function musicFiles() {
  try { return fs.readdirSync(MUSIC).filter((f) => AUDIO[path.extname(f).toLowerCase()] && !f.startsWith('.')).sort(); } catch { return []; }
}
function serveMusic(req, res, name) {
  const file = path.join(MUSIC, path.basename(name));
  if (!musicFiles().includes(path.basename(name))) { res.writeHead(404); return res.end(); }
  let size; try { size = fs.statSync(file).size; } catch { res.writeHead(404); return res.end(); }
  const type = AUDIO[path.extname(file).toLowerCase()];
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (m) {
    const start = m[1] ? Number(m[1]) : 0, end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || start > end) { res.writeHead(416, { 'content-range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { 'content-type': type, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${size}`, 'accept-ranges': 'bytes' });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { 'content-type': type, 'content-length': size, 'accept-ranges': 'bytes' });
  fs.createReadStream(file).pipe(res);
}
setInterval(() => {
  const now = Date.now();
  for (const s of sessions.values()) {
    const gone = s.pid ? !alive(s.pid) : now - s.lastEventAt > STALE_MS;
    if (gone && !s.ended) {
      s.ended = true; s.status = 'ended';
      markDirty(s.id);
      setTimeout(() => { if (sessions.get(s.id)?.ended) { sessions.delete(s.id); broadcastRemove(s.id); } }, 15000);
      continue;
    }
    // A helper that has been finished for a while leaves the office.
    for (const st of Object.values(s.subagents)) {
      if (st.status === 'done' && now - st.endedAt > 20000) { delete s.subagents[st.id]; markDirty(s.id); }
    }
    // A working session with no events for a long time is most likely stuck or idle.
    if (s.status === 'working' && now - s.lastEventAt > 10 * 60 * 1000) { s.status = 'idle'; s.activity = null; markDirty(s.id); }
  }
}, 5000);

// ---------- event log (for debugging and future replay) ----------
function logEvent(evt) {
  try {
    const st = fs.existsSync(EVENT_LOG) && fs.statSync(EVENT_LOG);
    if (st && st.size > LOG_MAX) fs.renameSync(EVENT_LOG, EVENT_LOG + '.1');
    fs.appendFileSync(EVENT_LOG, JSON.stringify(evt) + '\n');
  } catch { /* logging must never break the server */ }
}

// ---------- streaming to browsers (SSE) ----------
const clients = new Set();
const dirty = new Set();
let flushTimer = null;
function publicSession(s) {
  const out = {};
  for (const [k, v] of Object.entries(s)) if (k[0] !== '_' && k !== 'pendingBriefs' && k !== 'titleCheckedAt') out[k] = v;
  out.subagents = {};
  for (const [id, st] of Object.entries(s.subagents)) {
    const { _recent, ...rest } = st;
    out.subagents[id] = rest;
  }
  return out;
}
function send(res, type, data) { res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`); }
function markDirty(id) {
  dirty.add(id);
  if (!flushTimer) flushTimer = setTimeout(flush, 60);
}
function flush() {
  flushTimer = null;
  for (const id of dirty) {
    const s = sessions.get(id);
    if (!s) continue;
    for (const c of clients) send(c, 'session', publicSession(s));
  }
  dirty.clear();
}
function broadcastRemove(id) { for (const c of clients) send(c, 'remove', { id }); }
setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 20000);

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const okHost = (h) => /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(String(h || ''));

function route(req, res) {
  if (!okHost(req.headers.host)) { res.writeHead(403); return res.end('forbidden'); }
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'POST' && url.pathname === '/hook') {
    // Only the hook script may post here. Web pages always send an Origin header, and can't send JSON
    // to another site without asking first (which this server never allows).
    if (req.headers.origin || !String(req.headers['content-type'] || '').startsWith('application/json')) { res.writeHead(403); return res.end(); }
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 2e6) req.destroy(); });
    req.on('end', () => {
      res.end('ok');
      try { handle(JSON.parse(body)); } catch (e) { console.error('bad hook payload', e.message); }
    });
    return;
  }
  if (url.pathname === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write('retry: 2000\n\n');
    send(res, 'snapshot', { sessions: [...sessions.values()].map(publicSession), now: Date.now() });
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (url.pathname === '/api/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({
      app: 'agent-office', version: VERSION, pid: process.pid, port: PORT, uptimeSec: Math.round((Date.now() - health.startedAt) / 1000),
      configDirs: CONFIG_DIRS, hookEvents: health.hookEvents, lastHookAt: health.lastHookAt, openChatListReadable: health.registryOk,
      duplicatesIgnored: health.duplicates, errors: health.errors, sessions: sessions.size, musicFolder: MUSIC,
    }, null, 2));
  }
  if (url.pathname === '/api/music') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ folder: MUSIC, files: musicFiles() }));
  }
  if (url.pathname.startsWith('/music/')) return serveMusic(req, res, decodeURIComponent(url.pathname.slice(7)));
  if (url.pathname === '/api/state') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify([...sessions.values()].map(publicSession), null, 2));
  }
  const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const file = path.join(PUBLIC, rel);
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(buf);
  });
}
const server = http.createServer((req, res) => {
  try { route(req, res); } catch (e) { health.errors++; try { res.writeHead(400); res.end(); } catch {} }
});

if (!process.env.AGENT_OFFICE_NO_SEED) { seed(); setInterval(syncOpenChats, 5000); }
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`Port ${PORT} is busy. Is Cozy Agent Office already running? Open http://${HOST}:${PORT}`);
  else console.error(e);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  try { fs.writeFileSync(PID_FILE, String(process.pid)); } catch {}
  console.log(`Cozy Agent Office ${VERSION} running: http://${HOST}:${PORT}  (${sessions.size} open chat(s) found)`);
});
// Stop cleanly (exit code 0, so an autostart service does not restart it).
function shutdown() {
  try { if (fs.readFileSync(PID_FILE, 'utf8').trim() === String(process.pid)) fs.unlinkSync(PID_FILE); } catch {}
  for (const c of clients) { try { c.end(); } catch {} }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
