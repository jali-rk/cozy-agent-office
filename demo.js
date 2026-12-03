#!/usr/bin/env node
// Demo: feeds made-up but realistic sessions into an Cozy Agent Office server so you can see how it behaves.
// Usage: node cli.js demo   (starts a separate demo server on port 4778 and this script)
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const PORT = Number(process.env.AGENT_OFFICE_PORT || 4778);
const HOME = '/Users/demo/projects';
const TDIR = path.join(process.env.AGENT_OFFICE_DEMO_HOME || path.join(require('./common').APP_HOME, 'demo'), 'transcripts');
fs.mkdirSync(TDIR, { recursive: true });

function post(evt) {
  const body = JSON.stringify({ ...evt, _ts: Date.now() });
  const req = http.request({ host: '127.0.0.1', port: PORT, path: '/hook', method: 'POST', headers: { 'content-type': 'application/json' } });
  req.on('error', () => {});
  req.end(body);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;

function mk(id, project, account, entry, title) {
  const transcript = path.join(TDIR, id + '.jsonl');
  fs.writeFileSync(transcript, JSON.stringify({ type: 'user', cwd: `${HOME}/${project}` }) + '\n' + JSON.stringify({ type: 'ai-title', aiTitle: title }) + '\n');
  const base = { session_id: id, cwd: `${HOME}/${project}`, transcript_path: transcript, _env: { configDir: account === 'b' ? '/x/.claude-b' : '/x/.claude', entrypoint: entry } };
  const ev = (name, extra = {}) => post({ ...base, hook_event_name: name, ...extra });
  const api = {
    ev,
    prompt: (p) => ev('UserPromptSubmit', { prompt: p }),
    say: (text) => fs.appendFileSync(transcript, JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } }) + '\n'),
    async tool(name, input, ms = 1500, agent) {
      const tid = 'toolu_' + ++n;
      const a = agent ? { agent_id: agent.id, agent_type: agent.type } : {};
      ev('PreToolUse', { tool_name: name, tool_input: input, tool_use_id: tid, ...a });
      await sleep(ms);
      ev('PostToolUse', { tool_name: name, tool_input: input, tool_use_id: tid, tool_response: {}, ...a });
      await sleep(350);
    },
    bash: (description, command, ms, agent) => api.tool('Bash', { description, command }, ms, agent),
  };
  return api;
}

async function bakery() {
  const s = mk('demo-bakery', 'bakery-website', 'b', 'claude-vscode', 'Bakery order form');
  s.ev('SessionStart', { source: 'startup' });
  await sleep(1500);
  for (;;) {
    s.prompt('Add an online order form to the bakery site and make the menu mobile friendly');
    await sleep(2500);
    s.say("I'll look at how the menu page is built first.");
    await s.bash('Read the menu page and its styles', 'cat src/pages/menu.tsx src/styles/menu.css', 2200);
    await s.bash('Find where prices are formatted', 'grep -rn "formatPrice" src', 1800);
    await s.bash('List the components folder', 'ls src/components', 1500);
    await s.tool('TodoWrite', { todos: [
      { content: 'Build the order form', status: 'in_progress' },
      { content: 'Fix the mobile menu layout', status: 'pending' },
      { content: 'Build and test', status: 'pending' }] }, 1500);
    s.say('Plan is ready. A helper will check the phone layout while I build the form.');
    await s.tool('Agent', { description: 'Fix the menu layout on phones', subagent_type: 'general-purpose' }, 900);
    const helper = { id: 'demo-helper-1', type: 'general-purpose' };
    s.ev('SubagentStart', { agent_id: helper.id, agent_type: helper.type });
    (async () => {
      await sleep(6500);
      await s.bash('Read the menu styles', 'cat src/styles/menu.css', 3000, helper);
      await s.tool('Edit', { file_path: `${HOME}/bakery-website/src/styles/menu.css` }, 4500, helper);
      await s.tool('Edit', { file_path: `${HOME}/bakery-website/src/pages/menu.tsx` }, 3500, helper);
      await s.bash('Screenshot the menu at phone size', 'npx playwright screenshot --viewport-size=390,844', 4000, helper);
      s.ev('SubagentStop', { agent_id: helper.id, agent_type: helper.type });
    })();
    await s.tool('Write', { file_path: `${HOME}/bakery-website/src/components/OrderForm.tsx` }, 4000);
    await s.bash('Add the order form to the menu page', "python3 - <<'EOF'\nopen('src/pages/menu.tsx','w')", 3000);
    await s.bash('Install the form validation library', 'npm install zod', 3500);
    await s.tool('Edit', { file_path: `${HOME}/bakery-website/src/components/OrderForm.tsx` }, 3000);
    s.say('Form done. Building the site to catch errors.');
    await s.bash('Build the site', 'npm run build', 4500);
    await s.bash('Run the form tests', 'npx vitest run order', 4000);
    await s.bash('Restart the preview server', 'pkill -f vite; npm run dev', 3000);
    await s.tool('TodoWrite', { todos: [
      { content: 'Build the order form', status: 'completed' },
      { content: 'Fix the mobile menu layout', status: 'completed' },
      { content: 'Build and test', status: 'completed' }] }, 1200);
    s.say('Done: the order form works and the menu fits on phones.');
    s.ev('Stop');
    await sleep(30000);
  }
}

async function papers() {
  const s = mk('demo-papers', 'quiz-app', 'a', 'cli', 'Import a past exam paper');
  s.ev('SessionStart', { source: 'startup' });
  await sleep(4000);
  for (;;) {
    s.prompt('Find the latest science exam paper and add its questions to the quiz pool');
    await sleep(2000);
    s.say('Searching for the official exam paper.');
    await s.tool('WebSearch', { query: 'science exam paper 2024 PDF' }, 3500);
    await s.tool('WebFetch', { url: 'https://example.org/exam-papers' }, 3000);
    await s.bash('Download the exam paper PDF', 'curl -o sci-2024.pdf https://…', 3000);
    await s.tool('TodoWrite', { todos: [
      { content: 'Download the paper', status: 'completed' },
      { content: 'Run OCR on the pages', status: 'in_progress' },
      { content: 'Add questions to the pool', status: 'pending' }] }, 1500);
    // needs permission
    s.ev('PreToolUse', { tool_name: 'Bash', tool_input: { description: 'Run OCR on the exam paper', command: 'python ingest.py --paper sci-2024' }, tool_use_id: 'perm1' });
    await sleep(300);
    s.ev('PermissionRequest', { tool_name: 'Bash', tool_input: { description: 'Run OCR on the exam paper', command: 'python ingest.py --paper sci-2024' } });
    await sleep(12000);
    s.ev('PostToolUse', { tool_name: 'Bash', tool_input: { description: 'Run OCR on the exam paper' }, tool_use_id: 'perm1' });
    await s.bash('Run OCR on the exam paper', 'python ingest.py --paper sci-2024', 5000);
    await s.bash('Load the questions into the database', 'python load_pool.py', 4000);
    // tell the coordinator in the other project
    s.say('Letting the bakery session know the shared server will restart.');
    await s.tool('SendMessage', { to: 'demo-bakery', message: 'Heads up: restarting the shared server in 5 min' }, 2500);
    // a long think
    await sleep(14000);
    await s.bash('Check the question count', 'sqlite3 pool.db "select count(*) from questions"', 2000);
    s.say('Added 40 questions from the exam paper.');
    s.ev('Stop');
    await sleep(22000);
  }
}

async function clinic() {
  const s = mk('demo-clinic', 'clinic-booking', 'b', 'claude-vscode', 'Booking status summary');
  s.ev('SessionStart', { source: 'resume' });
  s.prompt('Summarise what is left to build for the appointment booking');
  await sleep(1000);
  await s.bash('Read the build progress notes', 'cat BUILD_PROGRESS.md', 2000);
  s.ev('Stop');
}

async function fiton() {
  const s = mk('demo-fiton', 'fitting-room-3d', 'a', 'claude-vscode', 'Shirt model shoulder fix');
  s.ev('SessionStart', { source: 'startup' });
  await sleep(6000);
  for (;;) {
    s.prompt('Load the new shirt model and fix the shoulder clipping');
    await sleep(1500);
    await s.bash('Find the garment model files', 'ls assets/garments', 1800);
    await s.bash('Read the skinning code', 'sed -n 1,200p src/fit/skinning.ts', 2500);
    await s.tool('Edit', { file_path: `${HOME}/fitting-room-3d/src/fit/skinning.ts` }, 3500);
    await s.bash('Run the fitting tests', 'npm test -- skinning', 5000);
    s.ev('PostToolUseFailure', { tool_name: 'Bash', tool_input: { description: 'Run the fitting tests' } });
    s.say('One test fails at the shoulder joint; adjusting the weights.');
    await s.tool('Edit', { file_path: `${HOME}/fitting-room-3d/src/fit/skinning.ts` }, 3000);
    await s.bash('Re-run the fitting tests', 'npm test -- skinning', 4500);
    await s.bash('Build the viewer', 'npm run build', 4000);
    s.ev('Stop');
    await sleep(25000);
  }
}

async function clinic2() {
  // a second idle agent so the lounge has company
  const s = mk('demo-clinic-2', 'clinic-booking', 'b', 'claude-vscode', 'Appointment SMS reminders');
  s.ev('SessionStart', { source: 'resume' });
  s.prompt('What does the SMS reminder job do?');
  await sleep(800);
  await s.bash('Read the reminder job', 'cat jobs/sms.ts', 1500);
  s.say('The job texts each patient a reminder 24 hours before their appointment, and again 2 hours before if they have not confirmed.');
  await sleep(1500);
  s.ev('Stop');
}

async function idleOne(id, project, account, title, prompt, desc, cmd, reply) {
  // agents that did one small thing and are now free, so the break room has players
  const s = mk(id, project, account, 'claude-vscode', title);
  s.ev('SessionStart', { source: 'resume' });
  s.prompt(prompt);
  await sleep(800);
  await s.bash(desc, cmd, 1200);
  if (reply) s.say(reply);
  await sleep(1500);
  s.ev('Stop');
}

console.log(`Demo running against http://127.0.0.1:${PORT}`);
bakery(); papers(); clinic(); clinic2(); fiton();
idleOne('demo-logo', 'bakery-website', 'a', 'Logo colour options', 'Suggest three colour options for the café logo', 'Read the brand notes', 'cat brand.md', 'Here are three options: warm terracotta with cream, deep green with gold, and soft peach with charcoal. I would go with the green and gold.');
idleOne('demo-report', 'quiz-app', 'b', 'Weekly progress summary', 'Summarise this week of commits', 'List this week of commits', 'git log --since=7.days --oneline', 'This week: the quiz timer, a new results page and three bug fixes. Next up is the parents dashboard.');
