// Works out what kind of work a tool call is, so the office can send the character to the right place.
// Kinds: read (library), write (desk), run (server room), web (window), plan (plan board),
//        delegate (meeting table), talk (another agent's desk), ask, tool.
'use strict';
const path = require('path');

const base = (p) => (p ? path.basename(String(p)) : '');
const short = (s, n = 60) => {
  s = String(s ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
};
function hostOf(url) { try { return new URL(url).host; } catch { return short(url, 30); } }

// The first verb of Claude's own description of a command is the best signal of intent.
const DESC_RULES = [
  ['plan', /\b(plan|progress|todo|checklist|roadmap|notes?|status file|handoff)\b/i, /^(tick|log|record|update|mark|note|write|add|save)\b/i],
  ['run', null, /^(re-?run|run|restart|start|stop|build|test|install|deploy|launch|kill|type-?check|lint|compile|serve|wait|migrate|seed|execute|benchmark|bundle|reload|retry|boot|spin up|smoke)\b/i],
  ['web', null, /^(download|fetch|open|visit|browse|call the api|query the api|upload|push|publish|pull|clone|curl)\b/i],
  ['read', null, /^(read|find|search|look|list|show|check|inspect|count|compare|review|explore|see|view|summari[sz]e|locate|scan|examine|study|investigate|print|dump|peek|trace|grep|diff|confirm|verify|measure|identify|get|query|preview|sample|detect|test whether|figure out|understand)\b/i],
  ['write', null, /^(make|add|fix|update|change|generali[sz]e|use|write|create|rename|replace|remove|delete|refactor|implement|edit|patch|apply|switch|type|back ?up|move|copy|set|wire|hook|convert|clean|tidy|insert|append|prepend|rewrite|split|merge|extract|format|bump|commit|stage|save|generate|scaffold|restore|revert|tick|mark|record|log|install the hook|accept|allow|support|handle|let|enable|disable|prevent|ensure|make sure|limit|ignore|skip|drop|teach|treat|turn|wrap|guard|expose|pass|return|translate|locali[sz]e|rework|simplify|tweak|adjust|improve|polish|shorten|expand|prefer|queue|harden|rename|move|give|keep)\b/i],
];

// Fallback when there is no description: look at the command itself.
const CMD_RULES = [
  ['run', /^(curl|wget|http)\b[^|;&]*\b(localhost|127\.0\.0\.1|0\.0\.0\.0)\b/], // checking your own running app
  ['web', /^(curl|wget|gh|http|ssh|scp|rsync)\b|\bgit (push|pull|fetch|clone)\b/],
  ['write', /\bsed -i\b|\btee\b|(^|[^2])>\s*[\w./~]|\b(mv|cp|mkdir|rm|touch|ln|chmod|patch)\b|\bgit (add|commit|apply|checkout|restore|stash|mv|rm)\b|open\([^)]*['"]w['"]/],
  ['read', /^(cat|head|tail|less|more|sed -n|grep|rg|ag|find|ls|wc|tree|jq|awk|file|stat|du|df|diff|which|type|echo|pwd|env|printenv|ps|lsof|history)\b|\bgit (log|show|diff|status|blame|branch|remote)\b/],
  ['run', /^(npm|npx|pnpm|yarn|bun|node|deno|python3?|pytest|pip3?|uv|poetry|cargo|go|make|docker|docker-compose|kubectl|tsc|eslint|vitest|jest|playwright|psql|supabase|pkill|kill|open|bash|sh|zsh|swift|xcodebuild|ruby|bundle|java|mvn|gradle|dotnet|php|composer)\b/],
];

// Which engine-room station a command belongs to.
function runStation(text) {
  if (/\b(test|tests|e2e|spec|lint|type-?check|tsc\b|eslint|vitest|jest|pytest|playwright|smoke|assert|screenshot|capture)/i.test(text)) return 'test';
  if (/\b(build|compile|bundle|webpack|vite build|next build|make\b|cargo build|xcodebuild|package the)/i.test(text)) return 'build';
  if (/\b(install(?![\w-]*\.js)|pip3? |npm i\b|npm ci|add package|brew|upgrade|dependenc|uv sync|poetry add|yarn add|pnpm add)/i.test(text)) return 'packages';
  if (/\b(start|restart|serve|server|stop|kill|pkill|docker|compose|launch|reload|port\b|ports\b|dev\b|up\b|boot|daemon|monitor|wait|localhost|127\.0\.0\.1|probe|deploy|logs?\b|tail -f|journalctl|lsof -i|netstat|health|uptime|pm2|systemctl|nginx|preview server|kubectl)/i.test(text)) return 'servers';
  return 'scripts';
}

function classifyBash(input) {
  const desc = String(input.description || '').trim();
  const cmdRaw = String(input.command || '').trim();
  // Drop leading "cd x &&" / env assignments so the real program is first.
  const cmd = cmdRaw.replace(/^(cd\s+[^;&|]+(&&|;)\s*)+/, '').replace(/^([A-Z_][A-Z0-9_]*=\S*\s+)+/, '');
  const label = short(desc || cmdRaw, 60) || 'Running a command';
  const done = (kind) => (kind === 'run' ? { kind, label, station: runStation(desc + ' ' + cmd) } : { kind, label });
  if (desc) {
    for (const [kind, topic, verb] of DESC_RULES) {
      if (verb.test(desc) && (!topic || topic.test(desc))) return done(kind);
    }
  }
  for (const [kind, re] of CMD_RULES) if (re.test(cmd)) return done(kind);
  return done('run');
}

function classify(tool, input = {}) {
  const t = String(tool || '');
  const f = base(input.file_path || input.notebook_path || input.path);
  if (/^(Read|NotebookRead)$/.test(t)) return { kind: 'read', label: `Reading ${f || 'a file'}` };
  if (t === 'Grep') return { kind: 'read', label: `Searching for “${short(input.pattern, 28)}”` };
  if (t === 'Glob' || t === 'LS') return { kind: 'read', label: `Looking for files ${short(input.pattern || input.path || '', 28)}` };
  if (/^(Edit|MultiEdit)$/.test(t)) return { kind: 'write', label: `Editing ${f}` };
  if (t === 'Write') return { kind: 'write', label: `Writing ${f}` };
  if (t === 'NotebookEdit') return { kind: 'write', label: `Editing notebook ${f}` };
  if (t === 'Bash') return classifyBash(input);
  if (/^(BashOutput|KillShell|KillBash|Monitor|TaskOutput|TaskStop)$/.test(t)) return { kind: 'run', station: 'servers', label: short(input.description, 50) || 'Checking a running command' };
  if (t === 'WebFetch') return { kind: 'web', label: `Reading ${hostOf(input.url)}` };
  if (t === 'WebSearch') return { kind: 'web', label: `Searching the web: ${short(input.query, 40)}` };
  if (t === 'Agent' || t === 'Task') return { kind: 'delegate', label: `Briefing a helper: ${short(input.description, 40)}` };
  if (t === 'SendMessage') return { kind: 'talk', label: `Messaging ${short(input.to, 30)}` };
  if (t === 'ListAgents') return { kind: 'talk', label: 'Looking for other agents' };
  if (/^(TodoWrite|TaskCreate|TaskUpdate|TaskList|TaskGet|EnterPlanMode|ExitPlanMode|CronCreate|CronDelete|CronList|ScheduleWakeup)$/.test(t)) return { kind: 'plan', label: /^Cron|Schedule/.test(t) ? 'Scheduling a reminder' : 'Updating the plan' };
  if (t === 'AskUserQuestion') return { kind: 'ask', label: 'Asking you a question' };
  if (/^(Skill|ToolSearch)$/.test(t)) return { kind: 'read', label: t === 'Skill' ? `Reading skill ${short(input.skill, 30)}` : 'Looking up tools' };
  if (t.startsWith('mcp__')) {
    const [, server = '', name = ''] = t.split('__');
    const label = `Using ${short(server.replace(/^claude_ai_/, '').replace(/_/g, ' '), 20)}: ${short(name.replace(/_/g, ' '), 24)}`;
    if (/^(read|get|list|search|query|fetch|describe|download|find|view)/i.test(name)) return { kind: 'read', label };
    if (/^(create|update|publish|edit|write|upload|delete|copy|batch|post|send|reply|share)/i.test(name)) return { kind: 'write', label };
    return { kind: 'tool', label };
  }
  return { kind: 'tool', label: `Using ${t}` };
}

// Kinds that describe a longer phase of work (the character settles there).
const PHASE_KINDS = new Set(['read', 'write', 'run', 'web']);
const PHASE_LABEL = { read: 'Exploring and reading', write: 'Building', run: 'Testing and running', web: 'Researching online' };

/** Pick the phase from recent actions. Sticky: a single different action does not switch it. */
function inferPhase(recent, current, now = Date.now()) {
  const window = recent.filter((r) => PHASE_KINDS.has(r.kind) && now - r.ts < 120000).slice(-6);
  if (!window.length) return current || null;
  const score = {};
  window.forEach((r, i) => { score[r.kind] = (score[r.kind] || 0) + 1 + i / window.length; });
  const top = Object.keys(score).sort((a, b) => score[b] - score[a])[0];
  if (!current || top === current) return top;
  const last3 = window.slice(-3).map((r) => r.kind);
  const topInLast3 = last3.filter((k) => k === top).length;
  const curInLast3 = last3.filter((k) => k === current).length;
  return topInLast3 >= 2 || curInLast3 === 0 ? top : current;
}

module.exports = { classify, classifyBash, runStation, inferPhase, PHASE_LABEL, short, base };
