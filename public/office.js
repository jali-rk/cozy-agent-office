/* Cozy Agent Office front end: draws a pixel office where every Claude Code session is a character.
   All art is drawn in code. Positions are in world pixels; one tile = 16 px. */
'use strict';

const T = 16;
const SPEED = 92;              // walking speed, world px per second
const LINGER_MS = 3500;        // stay at a station this long after a tool finishes
const IDLE_TO_LOUNGE_MS = 10000;
const KIND = {
  read:     { icon: '📖', color: '#c08a4a', name: 'Reading' },
  write:    { icon: '✏️', color: '#6aa0d8', name: 'Writing' },
  run:      { icon: '⌨️', color: '#7fd49a', name: 'Commands' },
  web:      { icon: '🌐', color: '#9bd0f0', name: 'Web' },
  plan:     { icon: '📋', color: '#e8e2d0', name: 'Planning' },
  delegate: { icon: '🤝', color: '#d39be0', name: 'Helpers' },
  ask:      { icon: '❓', color: '#ffcc66', name: 'Questions' },
  tool:     { icon: '🔧', color: '#b0a8c8', name: 'Other tools' },
  think:    { icon: '💭', color: '#cccccc', name: 'Thinking' },
  talk:     { icon: '💬', color: '#f0a3c4', name: 'Talking to agents' },
};
const RUN_STATION = {
  test: { icon: '🧪', name: 'Test bench' }, build: { icon: '🏗️', name: 'Build machine' }, servers: { icon: '🖥️', name: 'Server racks' },
  packages: { icon: '📦', name: 'Package shelves' }, scripts: { icon: '🗄️', name: 'Scripts & data' },
};
const PHASE_ZONE = { read: 'library', write: 'desk', web: 'web' };
const VISIT_MS = { board: 5000, meeting: 7000 };
const runZone = (station) => 'run_' + (RUN_STATION[station] ? station : 'scripts');
const SUB_CAP = { Explore: '#4fbf7a', Plan: '#4f8fd9', 'general-purpose': '#e0913a', fork: '#b56fd9' };

const HAIR = ['#2b1d14', '#5a3a22', '#8a5a2b', '#c9a36b', '#e8d6a8', '#1c1c28', '#7b2f2f', '#d97a3a', '#4a4a5a', '#3d2b4f'];
const SKIN = ['#f5d0b0', '#e8b58e', '#c68c63', '#9c6644', '#6f4a33', '#ffdcc2'];
const SHIRT = ['#4f7bd9', '#d9534f', '#5cb85c', '#f0ad4e', '#8e6bd9', '#3fb6b0', '#e26aa8', '#6c7a89', '#c7a23a', '#2f8f5b'];
const PANTS = ['#2e3448', '#3b3b3b', '#4a3b2a', '#283a5c', '#3a2e48'];
const RUGS = ['#3b4a6b', '#4a3b5c', '#3b5c4f', '#5c4a3b', '#5c3b4a', '#3b5a5c', '#4f4f3b'];

// ---------- state ----------
const sessions = new Map();     // id -> session data from the server
const chars = new Map();        // key -> character
const lastSeq = new Map();      // session id -> last timeline seq seen
const effects = [];
const projectOrder = [];
const memberOrder = [];
let layout = null;
let layoutSig = '';
let selectedId = null;
let hoverKey = null;
let follow = false;
let labelMode = 'names';        // names | all | off
let sound = false;
let snapshotDone = false;
const cam = { x: 0, y: 0, zoom: 3, goal: null };   // goal: { x, y (world centre), zoom|null } to glide to
let spotId = null;              // agent highlighted from the side list
const TOP = 60;                 // height of the top bar over the canvas

const canvas = document.getElementById('office');
let ctx = canvas.getContext('2d');   // swapped to the object layer while furniture and people are drawn
const panel = document.getElementById('panel');
const tooltip = document.getElementById('tooltip');

// ---------- small helpers ----------
function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
const pick = (arr, h, salt = 0) => arr[(h >>> salt) % arr.length];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shortText = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
function ago(ts) {
  const d = Math.max(0, Date.now() - ts) / 1000;
  if (d < 10) return 'just now';
  if (d < 60) return `${Math.floor(d)}s ago`;
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  return `${Math.floor(d / 3600)}h ago`;
}
const clock = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
function lookFor(id) {
  const h = hash(id);
  return { hair: pick(HAIR, h), skin: pick(SKIN, h, 4), shirt: pick(SHIRT, h, 8), pants: pick(PANTS, h, 12), style: (h >>> 16) % 3 };
}
const titleOf = (s) => s.title || shortText(s.lastPrompt, 40) || 'New chat';
const whereOf = (s) => (s.entrypoint === 'cli' ? 'Terminal' : s.entrypoint ? 'VS Code' : '');

// ---------- layout ----------
// The building, top to bottom: the top wall (rows 0-2); the work floor with the library, meeting room,
// plan board, web window, engine room and one desk pod per project; a wall with two doorways; and the
// break room (coffee, lounge, game console, pool, table tennis) with the front door in its bottom wall.
function buildLayout() {
  const groups = new Map();
  for (const id of memberOrder) {
    const s = sessions.get(id);
    if (!s) continue;
    const p = s.project || 'other';
    if (!groups.has(p)) groups.set(p, []);
    groups.get(p).push(id);
  }
  const pods = [];
  for (const p of projectOrder) {
    const ids = groups.get(p);
    if (!ids) continue;
    for (let i = 0; i < ids.length; i += 4) pods.push({ project: p, ids: ids.slice(i, i + 4) });
  }
  if (!pods.length) pods.push({ project: '', ids: [] });

  const X0 = 13, Y0 = 7, PW = 8, PH = 8, COLS = 3;
  const rows = Math.ceil(pods.length / COLS);
  const W = X0 + COLS * PW + 1;
  const WY = Math.max(18, Y0 + rows * PH + 1); // the wall between the work floor and the break room
  const YB = WY + 1;                           // first floor row of the break room
  const H = WY + 11;
  const L = {
    W, H, WY, YB, blocked: new Uint8Array(W * H), items: [], stations: {}, desks: new Map(), podOf: new Map(), pods: [],
    door: { x: 11, y: H - 1 }, spawn: { x: 11, y: H - 2 }, signs: [], doorways: [11, 12, 27, 28],
    zones: {
      all: { x: 0, y: 0, w: W, h: H }, work: { x: 0, y: 0, w: W, h: WY + 1 }, break: { x: 0, y: WY, w: W, h: H - WY },
    },
    windows: [15, 17, 19],
  };
  const block = (x, y) => { if (x >= 0 && y >= 0 && x < W && y < H) L.blocked[y * W + x] = 1; };
  const station = (name, slots) => { L.stations[name] = slots.map((s) => ({ ...s, taken: null })); };
  const item = (type, x, y, base, extra = {}) => L.items.push({ type, x, y, base, ...extra });
  const sign = (text, x, y, icon = '') => L.signs.push({ text, x, y, icon });

  // outer walls, the break-room wall (with doorways) and the front door
  for (let x = 0; x < W; x++) { for (let y = 0; y <= 2; y++) block(x, y); if (x !== 11 && x !== 12) block(x, H - 1); }
  for (let y = 0; y < H; y++) { block(0, y); block(W - 1, y); }
  for (let x = 1; x < W - 1; x++) if (!L.doorways.includes(x)) block(x, WY);

  // ----- Library: wall shelves, a free-standing shelf and two reading tables -----
  for (let x = 1; x <= 7; x++) { block(x, 3); item('shelf', x, 3, 4 * T); }
  block(8, 3); item('plant', 8, 3, 4 * T);
  for (let x = 2; x <= 6; x++) { block(x, 6); item('shelfIsland', x, 6, 7 * T); }
  for (const tx of [2, 6]) {
    block(tx, 9); block(tx + 1, 9); item('readTable', tx, 9, 10 * T - 1);
    for (const x of [tx, tx + 1]) { item('chairBack', x, 8, 8 * T + 12); item('chairFront', x, 10, 10 * T + 15); }
  }
  station('library', [
    ...range(1, 7).map((x) => ({ x, y: 4, face: 'up' })),
    ...range(2, 6).map((x) => ({ x, y: 7, face: 'up' })),
    ...[2, 3, 6, 7].map((x) => ({ x, y: 8, face: 'down', seat: true })),
    ...[2, 3, 6, 7].map((x) => ({ x, y: 10, face: 'up', seat: true })),
  ]);
  sign('Library', 4.5, 1.15, '📚');
  // low walls: between the library and the meeting room, and along their right side (with doorways)
  for (let x = 1; x <= 8; x++) block(x, 11);
  L.vwalls = [];
  for (let y = 6; y < WY; y++) if (y !== 11 && y !== 14 && y !== 15) { block(10, y); L.vwalls.push(y); }

  // ----- Meeting room -----
  const MY = 13;
  for (let x = 2; x <= 5; x++) for (let y = MY; y <= MY + 1; y++) block(x, y);
  item('meeting', 2, MY, (MY + 2) * T);
  station('meeting', [
    { x: 1, y: MY, face: 'right', seat: true }, { x: 1, y: MY + 1, face: 'right', seat: true },
    { x: 6, y: MY, face: 'left', seat: true }, { x: 6, y: MY + 1, face: 'left', seat: true },
    ...range(2, 5).map((x) => ({ x, y: MY - 1, face: 'down', seat: true })),
    ...range(2, 5).map((x) => ({ x, y: MY + 2, face: 'up', seat: true })),
  ]);
  block(1, MY - 1); item('plant', 1, MY - 1, MY * T);
  block(8, MY - 1); item('screen', 8, MY - 1, MY * T);
  sign('Meeting room', 4.5, 11.45, '🤝');

  // ----- Plan board (on the wall), web window -----
  station('board', range(10, 14).map((x) => ({ x, y: 3, face: 'up' })));
  sign('Plan board', 12.5, 0.45, '📋');
  for (let x = 17; x <= 20; x++) block(x, 3);
  item('webDesk', 17, 3, 4 * T);
  for (let x = 17; x <= 20; x++) item('chairFront', x, 4, 4 * T + 15);
  // four computers to sit at; extra researchers stand nearby with a tablet
  station('web', [
    ...range(17, 20).map((x) => ({ x, y: 4, face: 'up', seat: true })),
    { x: 21, y: 4, face: 'left', pri: 1 }, { x: 21, y: 5, face: 'left', pri: 1 }, { x: 16, y: 5, face: 'right', pri: 1 }, { x: 19, y: 6, face: 'down', pri: 1 },
  ]);
  // the window beside it is for looking outside
  station('gaze', [{ x: 15, y: 4, face: 'up' }, { x: 16, y: 4, face: 'up' }, { x: 14, y: 4, face: 'up' }]);
  sign('Web', 18.5, 0.45, '🌐');
  item('clock', 9, 0, 0); for (const wx of L.windows) item('sky', wx, 0, 0);

  // ----- Engine room: one station per kind of command -----
  const engine = [
    ['test', 22, 24, 'testbench', 'Tests', '🧪'], ['build', 25, 27, 'builder', 'Build', '🏗️'], ['servers', 28, 31, 'rack', 'Servers', '🖥️'],
    ['packages', 32, 33, 'boxes', 'Packages', '📦'], ['scripts', 34, 36, 'database', 'Data', '🗄️'],
  ];
  for (const [name, a, b, type, label, icon] of engine) {
    for (let x = a; x <= b; x++) block(x, 3);
    if (type === 'rack' || type === 'boxes') for (let x = a; x <= b; x++) item(type, x, 3, 4 * T);
    else item(type, a, 3, 4 * T, { w: b - a + 1, station: name });
    station('run_' + name, range(a, b).map((x) => ({ x, y: 4, face: 'up' })));
    sign(label, (a + b + 1) / 2, 0.45, icon);
  }
  block(21, 3); item('plant', 21, 3, 4 * T);

  // ----- Desk pods, one colour per project -----
  pods.forEach((pod, i) => {
    const px = X0 + (i % COLS) * PW, py = Y0 + Math.floor(i / COLS) * PH;
    const rug = pick(RUGS, hash(pod.project));
    const spare = [];
    L.pods.push({ x: px, y: py, project: pod.project, rug });
    for (let k = 0; k < 4; k++) {
      const col = k % 2, row = Math.floor(k / 2);
      const deskX = px + 1 + col * 3;
      const deskY = row === 0 ? py + 3 : py + 5;
      const chairY = row === 0 ? py + 2 : py + 6;
      block(deskX, deskY); block(deskX + 1, deskY);
      const id = pod.ids[k];
      item('desk', deskX, deskY, (deskY + 1) * T - 1, { owner: id || null, row });
      item(row === 0 ? 'chairBack' : 'chairFront', deskX, chairY, row === 0 ? chairY * T + 12 : chairY * T + 15);
      const seat = { x: deskX, y: chairY, face: row === 0 ? 'down' : 'up', seat: true, near: { x: deskX - 1, y: chairY, face: 'right' } };
      if (id) { L.desks.set(id, seat); L.podOf.set(id, i); } else spare.push(seat);
    }
    L.stations['spare_' + i] = spare.map((x) => ({ ...x, taken: null }));
  });

  // ----- Break room -----
  // coffee bar and fridge
  for (let x = 1; x <= 4; x++) block(x, YB);
  item('coffeeBar', 1, YB, (YB + 1) * T);
  item('fridge', 4, YB, (YB + 1) * T);
  station('coffee', [{ x: 2, y: YB + 1, face: 'up' }, { x: 1, y: YB + 1, face: 'up' }, { x: 3, y: YB + 1, face: 'up' }, { x: 4, y: YB + 1, face: 'up' }]);
  sign('Coffee', 2.5, WY - 0.3, '☕');
  // lounge
  item('sofaTop', 2, YB + 3, (YB + 3) * T + 10);
  item('sofaBottom', 2, YB + 6, (YB + 6) * T + 16);
  for (let x = 3; x <= 4; x++) for (let y = YB + 4; y <= YB + 5; y++) block(x, y);
  item('coffeeTable', 3, YB + 4, (YB + 5) * T + 12);
  item('armchair', 7, YB + 4, (YB + 4) * T + 15);
  item('armchair', 7, YB + 5, (YB + 5) * T + 15);
  station('lounge', [
    ...range(2, 5).map((x) => ({ x, y: YB + 3, face: 'down', seat: true })),
    ...range(2, 5).map((x) => ({ x, y: YB + 6, face: 'up', seat: true })),
    { x: 7, y: YB + 4, face: 'left', seat: true }, { x: 7, y: YB + 5, face: 'left', seat: true },
  ]);
  sign('Lounge', 6.5, WY - 0.3, '🛋️');
  block(1, YB + 8); item('plant', 1, YB + 8, (YB + 9) * T);
  block(9, YB + 8); item('plant', 9, YB + 8, (YB + 9) * T);
  // game console corner: TV on the wall, console on a low stand, couch and two bean bags
  for (let x = 15; x <= 18; x++) block(x, YB);
  item('tv', 15, WY, WY * T + 1);
  item('tvStand', 15, YB, (YB + 1) * T);
  item('couch', 15, YB + 3, (YB + 3) * T + 15);
  item('beanbag', 14, YB + 2, (YB + 2) * T + 15, { color: '#d9534f' });
  item('beanbag', 19, YB + 2, (YB + 2) * T + 15, { color: '#3fb6b0' });
  station('gaming', [
    ...range(15, 18).map((x) => ({ x, y: YB + 3, face: 'up', seat: true })),
    { x: 14, y: YB + 2, face: 'up', seat: true }, { x: 19, y: YB + 2, face: 'up', seat: true },
  ]);
  sign('Games', 16.5, YB + 5.35, '🎮');
  // pool
  for (let x = 21; x <= 25; x++) for (let y = YB + 3; y <= YB + 4; y++) block(x, y);
  item('poolTable', 21, YB + 3, (YB + 5) * T - 2);
  item('cueRack', 21, WY, WY * T + 1);
  station('pool', [{ x: 20, y: YB + 3, face: 'right' }, { x: 26, y: YB + 4, face: 'left' }]);
  sign('Pool', 23.5, YB + 6.35, '🎱');
  // table tennis
  for (let x = 30; x <= 34; x++) for (let y = YB + 3; y <= YB + 4; y++) block(x, y);
  item('pingpong', 30, YB + 3, (YB + 5) * T - 2);
  item('ppBall', 30, YB + 3, (YB + 5) * T + 2);
  item('scoreboard', 31, WY, WY * T + 1);
  station('pingpong', [{ x: 29, y: YB + 4, face: 'right' }, { x: 35, y: YB + 3, face: 'left' }]);
  sign('Table tennis', 32.5, YB + 6.35, '🏓');
  block(36, YB); item('plant', 36, YB, (YB + 1) * T);
  block(36, YB + 8); item('plant', 36, YB + 8, (YB + 9) * T);
  sign('Break room', 23.5, WY - 0.3, '🎉');

  // ----- Washroom: a door in the right wall; agents pop in for a while -----
  const WCY = WY - 2;
  station('washroom', [{ x: W - 2, y: WCY, face: 'right' }]);
  item('wcDoor', W - 1, WCY, WCY * T + T);
  sign('WC', W - 1.9, WCY - 1.05, '🚻');

  // ----- Cozy touches: floor lamps, more plants, wall lamps -----
  block(8, YB + 3); item('floorLamp', 8, YB + 3, (YB + 4) * T);
  block(9, 8); item('floorLamp', 9, 8, 9 * T);
  block(1, 10); item('plant', 1, 10, 11 * T);
  block(9, WY - 1); item('plant', 9, WY - 1, WY * T);
  for (const p of L.pods) { block(p.x + 6, p.y + 1); item('plant', p.x + 6, p.y + 1, (p.y + 2) * T); }
  // soft wall lamps on the break-room wall (their light is added in the lighting pass)
  const sconces = [6, 13, 20, 29];
  for (const x of sconces) item('sconce', x, WY, WY * T + 1);
  // light sources for the warm lighting pass (world px)
  const warm = [255, 190, 115], white = [255, 236, 205], cool = [140, 195, 255];
  L.lights = [
    { x: 8 * T + 8, y: (YB + 3) * T - 6, r: 78, c: warm, k: 0.22 },
    { x: 9 * T + 8, y: 8 * T - 6, r: 64, c: warm, k: 0.2 },
    { x: 2 * T + 25, y: 9 * T - 5, r: 34, c: warm, k: 0.22 }, { x: 6 * T + 25, y: 9 * T - 5, r: 34, c: warm, k: 0.22 },
    { x: 4 * T, y: (MY + 1) * T, r: 72, c: white, k: 0.12 },
    { x: 2.5 * T, y: YB * T + 6, r: 48, c: warm, k: 0.18 },
    { x: 23.5 * T, y: (YB + 3.6) * T, r: 62, c: warm, k: 0.2 },
    { x: 32.5 * T, y: (YB + 3.6) * T, r: 72, c: white, k: 0.12 },
    { x: 16.5 * T, y: YB * T + 2, r: 64, c: cool, k: 0.22, tv: true },
    { x: 29.5 * T, y: 4 * T, r: 96, c: [140, 255, 190], k: 0.06 },
    ...sconces.map((x) => ({ x: x * T + 8, y: WY * T + 6, r: 44, c: warm, k: 0.2 })),
    ...L.pods.map((p) => ({ x: (p.x + 3.5) * T, y: (p.y + 4) * T, r: 84, c: white, k: 0.08 })),
  ];
  // ambient light washing down from the walls onto the floor
  L.washes = [{ x0: T, x1: (W - 1) * T, y: 3 * T - 2, h: 44, k: 0.07 }, { x0: T, x1: (W - 1) * T, y: YB * T, h: 40, k: 0.08 }];
  L.catSpots = [[6, YB + 5], [5, YB + 7], [16, YB + 2], [13, YB + 4], [15, 5], [5, 8], [27, YB + 6], [20, YB + 7], [7, YB + 7],
    ...L.pods.map((p) => [p.x + 3, p.y + 4])];

  L.pool = newPool();
  L.ping = { since: 0 };
  L.static = renderStatic(L);
  return L;
}
function range(a, b) { const r = []; for (let i = a; i <= b; i++) r.push(i); return r; }
const isBlocked = (x, y) => !layout || x < 0 || y < 0 || x >= layout.W || y >= layout.H || layout.blocked[y * layout.W + x] === 1;

function ensureLayout() {
  const sig = memberOrder.filter((id) => sessions.has(id)).map((id) => id + ':' + sessions.get(id).project).join('|');
  if (sig === layoutSig && layout) return;
  layoutSig = sig;
  const first = !layout;
  const prev = layout;
  layout = buildLayout();
  if (prev?.pool) layout.pool = prev.pool;
  for (const c of chars.values()) { c.slot = null; c.place = null; c.path = []; }
  // the office grew or shrank: show all of it again, unless you have moved the view yourself
  if (first || ((prev.W !== layout.W || prev.H !== layout.H) && !cam.userMoved)) homeView();
}

// ---------- static background ----------
function renderStatic(L) {
  const c = document.createElement('canvas');
  c.width = L.W * T; c.height = L.H * T;
  const g = c.getContext('2d');
  const R = (x, y, w, h, col) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
  const { W, H, WY, YB } = L;
  const tiles = (x0, y0, x1, y1, fn) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) fn(x, y, hash(x + ',' + y)); };

  // work floor: warm wooden planks with staggered joints
  tiles(1, 3, W - 2, WY - 1, (x, y, h) => {
    // long horizontal planks: soft seams between rows, a joint only every few tiles
    R(x * T, y * T, T, 8, (y * 2) % 3 === 0 ? '#986a43' : (y * 2) % 3 === 1 ? '#94673f' : '#9b6d45');
    R(x * T, y * T + 8, T, 8, (y * 2 + 1) % 3 === 0 ? '#986a43' : (y * 2 + 1) % 3 === 1 ? '#94673f' : '#9b6d45');
    R(x * T, y * T + 7, T, 1, '#86593a'); R(x * T, y * T + 15, T, 1, '#86593a');
    if ((x + y * 3) % 4 === 0) R(x * T + 5, y * T, 1, 7, '#885b3b');
    if ((x + y * 3 + 2) % 5 === 0) R(x * T + 10, y * T + 8, 1, 7, '#885b3b');
    if (h % 9 === 0) R(x * T + (h % 11) + 2, y * T + 3, 3, 1, '#a3744b');
  });
  // library carpet (deep green, small diamond pattern)
  tiles(1, 4, 10, 10, (x, y) => {
    R(x * T, y * T, T, T, '#3a6a55');
    if ((x + y) % 2 === 0) R(x * T + 6, y * T + 6, 4, 4, '#447a62'); else R(x * T + 7, y * T + 7, 2, 2, '#33604c');
  });
  R(1 * T, 4 * T, 9 * T, 1, '#2a4d3d');
  // meeting-room carpet and rug
  tiles(1, 12, 9, Math.min(WY - 1, 17), (x, y) => { R(x * T, y * T, T, T, '#3b4a6a'); if ((x + y) % 2) R(x * T, y * T, T, T, '#3f4f71'); });
  R(1 * T + 2, 12 * T + 2, 6 * T - 4, 4 * T - 4, '#22283a'); R(1 * T + 3, 12 * T + 3, 6 * T - 6, 4 * T - 6, '#56698e'); R(1 * T + 6, 12 * T + 6, 6 * T - 12, 4 * T - 12, '#5f74a0');
  // engine-room tiles and a safety stripe along its edge
  tiles(22, 3, 36, 5, (x, y) => {
    R(x * T, y * T, T, T, (x + y) % 2 ? '#4a4f5c' : '#454a56'); R(x * T, y * T, T, 1, '#3a3e48'); R(x * T, y * T, 1, T, '#3a3e48');
  });
  for (let x = 22 * T; x < 37 * T; x += 8) { R(x, 6 * T - 3, 4, 3, '#e0b23a'); R(x + 4, 6 * T - 3, 4, 3, '#2a2a30'); }
  for (const x of [25, 28, 32, 34]) R(x * T - 1, 3 * T, 2, 3 * T, '#3a3e48');
  // project rugs
  for (const p of L.pods) {
    R(p.x * T + 2, p.y * T + 17, 7 * T - 4, 6 * T - 10, '#1d1626');
    R(p.x * T + 3, p.y * T + 18, 7 * T - 6, 6 * T - 12, shade(p.rug, -14));
    R(p.x * T + 5, p.y * T + 20, 7 * T - 10, 6 * T - 16, p.rug);
    R(p.x * T + 8, p.y * T + 23, 7 * T - 16, 6 * T - 22, shade(p.rug, 8));
  }

  // break room: light tiles, lounge carpet, game console rug, sports mat
  tiles(1, YB, W - 2, H - 2, (x, y) => {
    R(x * T, y * T, T, T, (x + y) % 2 ? '#cdb48c' : '#c1a780');
    R(x * T, y * T, T, 1, '#a88f6b'); R(x * T, y * T, 1, T, '#a88f6b');
  });
  R(1 * T + 2, (YB + 2) * T + 2, 9 * T - 4, 7 * T - 4, '#1d1626');
  R(1 * T + 3, (YB + 2) * T + 3, 9 * T - 6, 7 * T - 6, '#6a3343'); R(1 * T + 5, (YB + 2) * T + 5, 9 * T - 10, 7 * T - 10, '#82404f');
  for (let y = YB + 2; y <= YB + 8; y++) for (let x = 1; x <= 9; x++) if ((x + y) % 3 === 0) R(x * T + 6, y * T + 6, 3, 3, '#924a5b');
  R(14 * T, (YB + 1) * T + 2, 6 * T, 4 * T - 2, '#3c3260'); R(14 * T + 2, (YB + 1) * T + 4, 6 * T - 4, 4 * T - 6, '#463a70');
  R(28 * T, (YB + 1) * T, 9 * T, 7 * T, '#2c5571'); R(28 * T + 3, (YB + 1) * T + 3, 9 * T - 6, 7 * T - 6, '#31607e');
  R(28 * T + 5, (YB + 1) * T + 5, 9 * T - 10, 1, '#d8e4ec'); R(28 * T + 5, (YB + 8) * T - 6, 9 * T - 10, 1, '#d8e4ec');
  R(28 * T + 5, (YB + 1) * T + 5, 1, 7 * T - 10, '#d8e4ec'); R(37 * T - 6, (YB + 1) * T + 5, 1, 7 * T - 10, '#d8e4ec');

  // ----- walls -----
  // top wall: dark ceiling edge, striped wallpaper, a rail and a baseboard
  R(0, 0, W * T, 3 * T, '#34304e');
  for (let x = 0; x < W * T; x += 8) R(x, 6, 4, 3 * T - 10, '#39345a');
  R(0, 0, W * T, 6, '#120d18'); R(0, 6, W * T, 1, '#57507a');
  R(0, 29, W * T, 2, '#4f4872');
  R(0, 3 * T - 6, W * T, 4, '#231f35'); R(0, 3 * T - 6, W * T, 1, '#57507a'); R(0, 3 * T - 2, W * T, 2, '#120d18');
  // engine-room wall: painted green band
  R(22 * T, 7, 15 * T, 3 * T - 12, '#2f3a40'); R(22 * T, 10, 15 * T, 3, '#3c7d5a');
  // side and bottom walls
  R(0, 0, T, H * T, '#1a1626'); R(T - 3, 3 * T, 1, H * T, '#3a3454'); R(T - 2, 3 * T, 2, H * T, '#120d18');
  R((W - 1) * T, 0, T, H * T, '#1a1626'); R((W - 1) * T + 2, 3 * T, 1, H * T, '#3a3454'); R((W - 1) * T, 3 * T, 2, H * T, '#120d18');
  R(0, (H - 1) * T, W * T, T, '#1a1626'); R(T, (H - 1) * T, (W - 2) * T, 2, '#120d18');
  R(0, 0, W * T, 1, '#120d18'); R(0, 0, 1, H * T, '#120d18'); R(W * T - 1, 0, 1, H * T, '#120d18'); R(0, H * T - 1, W * T, 1, '#120d18');
  // front door with a mat
  R(11 * T, (H - 1) * T, 2 * T, T, '#3a2a1c'); R(11 * T + 2, (H - 1) * T + 2, 2 * T - 4, T - 2, '#8a6a3a');
  R(11 * T + 15, (H - 1) * T + 2, 2, T - 2, '#6a4f2a'); R(11 * T + 4, (H - 1) * T + 8, 3, 2, '#d8b45a'); R(13 * T - 7, (H - 1) * T + 8, 3, 2, '#d8b45a');
  R(11 * T, (H - 2) * T + 5, 2 * T, T - 7, '#4a3b5c'); R(11 * T + 2, (H - 2) * T + 7, 2 * T - 4, T - 11, '#56456b');
  // low wall between the library and the meeting room
  lowWall(g, 1 * T, 11 * T + 1, 8 * T, 14);
  // along the right side of the library and meeting room
  for (const y of L.vwalls) {
    R(10 * T + 4, y * T, 8, T, '#5c5482'); R(10 * T + 3, y * T, 1, T, '#120d18'); R(10 * T + 12, y * T, 1, T, '#120d18');
    if (!L.vwalls.includes(y - 1)) R(10 * T + 3, y * T, 10, 1, '#120d18');
    if (!L.vwalls.includes(y + 1)) { R(10 * T + 4, y * T + 10, 8, 6, '#34304e'); R(10 * T + 3, y * T + 16 - 1, 10, 1, '#120d18'); }
  }
  // break-room wall (one tile deep) with doorways
  for (let x = 1; x < W - 1; x++) {
    if (L.doorways.includes(x)) {
      R(x * T, WY * T, T, T, (x + WY) % 2 ? '#cdb48c' : '#c1a780');
      continue;
    }
    R(x * T, WY * T, T, 1, '#120d18'); R(x * T, WY * T + 1, T, 3, '#5c5482');
    R(x * T, WY * T + 4, T, T - 6, (x % 2) ? '#39345a' : '#34304e');
    R(x * T, WY * T + T - 2, T, 2, '#120d18');
  }
  for (const [a, b] of [[11, 12], [27, 28]]) { R(a * T - 2, WY * T, 2, T, '#120d18'); R((b + 1) * T, WY * T, 2, T, '#120d18'); }

  // pictures on the break-room wall
  const frame = (x, y, w, h, paint) => { R(x - 1, y - 1, w + 2, h + 2, '#120d18'); R(x, y, w, h, '#7a5432'); paint(x + 1, y + 1, w - 2, h - 2); };
  const fyy = WY * T + 4;
  frame(24 * T + 4, fyy, 22, 9, (x, y, w, h) => { R(x, y, w, h, '#8fc8f0'); R(x, y + 4, w, 3, '#4f9a5a'); R(x + 3, y + 2, 7, 3, '#5aa866'); R(x + 14, y + 1, 3, 3, '#ffe58a'); });
  frame(34 * T + 2, fyy, 12, 9, (x, y, w, h) => { R(x, y, w, h, '#f0d8a8'); R(x + 3, y + 3, 4, 4, '#3a2a1c'); R(x + 3, y + 2, 1, 1, '#3a2a1c'); R(x + 6, y + 2, 1, 1, '#3a2a1c'); R(x + 7, y + 5, 2, 1, '#3a2a1c'); });

  // window frames above the web bar (the sky in them is drawn live)
  for (const wx of L.windows) {
    const x = wx * T + 2;
    R(x - 2, 8, 2 * T, 36, '#120d18'); R(x - 1, 9, 2 * T - 2, 34, '#e4e0d4'); R(x + 1, 11, 2 * T - 6, 30, '#000');
    R(x - 2, 42, 2 * T, 3, '#bdb8aa');
  }
  // whiteboard
  R(10 * T - 1, 12, 5 * T + 2, 33, '#120d18'); R(10 * T, 13, 5 * T, 31, '#aab0ba'); R(10 * T + 2, 15, 5 * T - 4, 27, '#f8f6f0');
  const lines = [['#d9534f', 20, 30], ['#4f7bd9', 20, 46], ['#2f8f5b', 20, 24], ['#333', 26, 52]];
  lines.forEach(([col, y, w], i) => R(10 * T + 8, y + i * 5, w, 2, col));
  R(12 * T + 4, 18, 22, 16, '#fff6b0'); R(13 * T + 10, 20, 14, 12, '#b0e6ff');
  R(10 * T, 44, 5 * T, 3, '#7a808a');
  // posters in the library and break room
  R(9 * T + 1, 31, 12, 12, '#2c6aa0'); R(9 * T + 3, 33, 8, 5, '#f0d060'); R(9 * T + 3, 39, 8, 2, '#e8e4dc');
  // meeting stools
  for (const s of L.stations.meeting) { R(s.x * T + 3, s.y * T + 6, 10, 7, '#2f3442'); R(s.x * T + 4, s.y * T + 6, 8, 2, '#4a5268'); }
  return c;
}
function lowWall(g, x, y, w, h) {
  g.fillStyle = '#120d18'; g.fillRect(x, y, w, h + 1);
  g.fillStyle = '#5c5482'; g.fillRect(x + 1, y + 1, w - 2, 4);
  g.fillStyle = '#34304e'; g.fillRect(x + 1, y + 5, w - 2, h - 6);
  g.fillStyle = '#231f35'; g.fillRect(x + 1, y + h - 2, w - 2, 1);
}
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.max(0, (n >> 16) + amt)), gg = Math.min(255, Math.max(0, ((n >> 8) & 255) + amt)), b = Math.min(255, Math.max(0, (n & 255) + amt));
  return '#' + ((r << 16) | (gg << 8) | b).toString(16).padStart(6, '0');
}

// ---------- furniture (drawn y-sorted with the characters) ----------
function stationBusy(name) {
  const list = layout?.stations[name];
  if (!list) return false;
  return list.some((sl) => { const c = sl.taken && chars.get(sl.taken); return c && !c.path.length; });
}
function drawItem(it, now) {
  const t = now;
  const R = (x, y, w, h, col) => { ctx.fillStyle = col; ctx.fillRect(x, y, w, h); };
  const X = it.x * T, Y = it.y * T;
  switch (it.type) {
    case 'shelf': {
      R(X, 22, T, Y + T - 22, '#4e321f'); R(X + 1, 24, T - 2, Y + T - 26, '#3a2516');
      for (let s = 0; s < 4; s++) {
        const sy = 26 + s * 10;
        R(X + 1, sy + 8, T - 2, 2, '#5b3a24');
        for (let b = 0; b < 4; b++) { const h = hash(it.x + '/' + s + '/' + b); R(X + 2 + b * 3, sy + 1 + (h % 3), 3, 7 - (h % 3), pick(['#b5523b', '#3f6fb5', '#4f9a5a', '#c9a03a', '#7a4fa0', '#d0d0d0'], h)); }
      }
      break;
    }
    case 'webDesk': {
      R(X, Y - 4, 4 * T, 10, '#8a5e3a'); R(X, Y - 4, 4 * T, 2, '#a3714a'); R(X, Y + 6, 4 * T, 8, '#6a4528');
      const seats = layout.stations.web.filter((sl) => sl.seat);
      for (let k = 0; k < 4; k++) {
        const mx = X + k * T + 2;
        const who = seats[k]?.taken && chars.get(seats[k].taken);
        const on = who && !who.path.length;
        R(mx, Y - 16, 12, 11, '#26262e');
        if (on) {
          R(mx + 1, Y - 15, 10, 9, '#f4f6fa'); R(mx + 1, Y - 15, 10, 2, '#4f7bd9');
          const scroll = ((now / 600) | 0) + k;
          for (let l = 0; l < 3; l++) R(mx + 2, Y - 12 + l * 2, 3 + ((hash('w' + k + (scroll + l)) % 6)), 1, (scroll + l) % 4 ? '#9aa4b8' : '#3f86c9');
        } else { R(mx + 1, Y - 15, 10, 9, '#1a2430'); R(mx + 2, Y - 14, 3, 1, 'rgba(255,255,255,.08)'); }
        R(mx + 5, Y - 5, 2, 2, '#26262e'); R(mx + 2, Y - 2, 8, 2, '#d8d4c8');
      }
      break;
    }
    case 'rack': {
      R(X + 1, 20, 14, Y + T - 20, '#23262e'); R(X + 2, 22, 12, Y + T - 24, '#2d313b');
      for (let r = 0; r < 6; r++) {
        const ry = 25 + r * 6;
        R(X + 3, ry, 10, 4, '#1b1d23');
        const blink = ((now / (180 + (hash(it.x + ':' + r) % 400))) | 0) % 3;
        R(X + 4, ry + 1, 1, 2, blink ? '#5cff8a' : '#1f5c33');
        R(X + 6, ry + 1, 1, 2, blink === 2 ? '#ffcc4a' : '#5c4a1f');
      }
      break;
    }
    case 'testbench': {
      const busy = stationBusy('run_test');
      R(X, Y - 4, it.w * T, 10, '#5a6270'); R(X, Y - 4, it.w * T, 2, '#78808e'); R(X, Y + 6, it.w * T, 8, '#454b56');
      for (let m = 0; m < 2; m++) {
        const mx = X + 4 + m * 22;
        R(mx, Y - 20, 16, 13, '#1e2128'); R(mx + 1, Y - 19, 14, 11, busy ? '#0f2a1a' : '#14181f');
        if (busy) for (let l = 0; l < 4; l++) {
          const ok = (hash('t' + m + l + ((t / 500) | 0)) % 7) !== 0;
          R(mx + 2, Y - 18 + l * 3, 2, 2, ok ? '#5cff8a' : '#ff5c5c'); R(mx + 5, Y - 18 + l * 3, 4 + (l * 3) % 6, 1, '#3a6a4a');
        }
        R(mx + 7, Y - 7, 2, 3, '#1e2128');
      }
      R(X + 2, Y - 2, 6, 3, '#c9a03a'); R(X + 38, Y - 3, 4, 4, '#b5523b');
      break;
    }
    case 'builder': {
      const busy = stationBusy('run_build');
      R(X + 2, Y - 22, it.w * T - 4, 28, '#7a5a2a'); R(X + 4, Y - 20, it.w * T - 8, 24, '#9a7438');
      R(X + 6, Y - 16, 14, 10, '#2a2d36'); R(X + 7, Y - 15, 12, 8, busy ? '#ffcc4a' : '#3a3d46');
      R(X + 24, Y - 14, 18, 4, '#333'); const prog = busy ? ((t / 40) | 0) % 18 : 0; R(X + 24, Y - 14, prog, 4, '#5cff8a');
      const gear = busy ? ((t / 120) | 0) % 2 : 0;
      R(X + 28, Y - 6, 8, 8, '#5a5a66'); R(X + 30 + gear, Y - 4 + gear, 4, 4, '#2a2a33');
      R(X + 34, Y - 30, 6, 10, '#5a5a66');
      if (busy) for (let k = 0; k < 3; k++) { const a = ((t / 300 + k) % 3); R(X + 35 - a * 2, Y - 34 - a * 6, 4 + a, 4 + a, `rgba(220,220,230,${0.5 - a * 0.15})`); }
      R(X, Y + 6, it.w * T, 8, '#4e4a44');
      break;
    }
    case 'boxes': {
      R(X, 22, T, Y + T - 22, '#4a4f5c'); R(X + 1, 24, T - 2, Y + T - 26, '#3a3e48');
      for (let r = 0; r < 4; r++) {
        const ry = 26 + r * 10;
        R(X + 1, ry + 8, T - 2, 2, '#5a606e');
        const h = hash('box' + it.x + r);
        R(X + 2, ry + 2, 6, 6, '#c8955a'); R(X + 2, ry + 4, 6, 1, '#a87840');
        if (h % 2) { R(X + 9, ry + 3, 5, 5, '#d8a56a'); R(X + 11, ry + 3, 1, 5, '#a87840'); }
      }
      break;
    }
    case 'database': {
      const busy = stationBusy('run_scripts');
      for (let k = 0; k < 3; k++) {
        const cx = X + 4 + k * 15;
        for (let d = 0; d < 3; d++) {
          const cy = Y - 22 + d * 9;
          R(cx, cy, 11, 8, '#3f6fb5'); R(cx, cy, 11, 2, '#6a98e0'); R(cx, cy + 7, 11, 1, '#2a4a80');
          const on = busy && ((((t / 160) | 0) + k * 3 + d) % 4 === 0);
          R(cx + 8, cy + 3, 2, 2, on ? '#ffe066' : '#24406e');
        }
      }
      R(X, Y + 6, it.w * T, 8, '#3a3e48');
      break;
    }
    case 'meeting': {
      R(X - 2, Y - 4, 4 * T + 4, 2 * T + 4, '#6a4325'); R(X, Y - 3, 4 * T, 2 * T, '#8b5a33');
      R(X + 6, Y + 6, 10, 7, '#f4f0e0'); R(X + 36, Y + 10, 12, 8, '#f4f0e0'); R(X + 28, Y + 4, 4, 4, '#fff');
      R(X - 2, Y + 2 * T, 4 * T + 4, 3, '#4e311b');
      break;
    }
    case 'sofaTop': {
      R(X, Y - 6, 4 * T, 9, '#8f3a42'); R(X, Y + 3, 4 * T, 9, '#b04a54'); R(X - 3, Y - 4, 4, 16, '#7d323a'); R(X + 4 * T - 1, Y - 4, 4, 16, '#7d323a');
      break;
    }
    case 'sofaBottom': {
      R(X, Y + 2, 4 * T, 8, '#b04a54'); R(X, Y + 9, 4 * T, 8, '#8f3a42'); R(X - 3, Y + 2, 4, 15, '#7d323a'); R(X + 4 * T - 1, Y + 2, 4, 15, '#7d323a');
      break;
    }
    case 'armchair': { R(X + 10, Y - 2, 6, 16, '#8f3a42'); R(X + 2, Y + 4, 10, 10, '#b04a54'); break; }
    case 'coffeeTable': {
      R(X + 2, Y + 2, 2 * T - 4, 2 * T - 6, '#5a3c24'); R(X + 3, Y + 3, 2 * T - 6, 2 * T - 9, '#704b2e');
      R(X + 8, Y + 8, 4, 4, '#fff'); R(X + 18, Y + 14, 4, 4, '#fff'); R(X + 9, Y + 9, 2, 2, '#6b3e1e');
      break;
    }
    case 'coffeeBar': {
      const busy = stationBusy('coffee');
      const W3 = 3 * T;
      // cabinet and worktop
      R(X, Y - 2, W3, 18, '#6a4428'); R(X + 1, Y + 1, W3 - 2, 13, '#7d5232');
      R(X + 4, Y + 3, 18, 10, '#704a2c'); R(X + 26, Y + 3, 18, 10, '#704a2c');
      R(X + 12, Y + 7, 2, 2, '#c9a36b'); R(X + 34, Y + 7, 2, 2, '#c9a36b');
      R(X - 1, Y - 4, W3 + 2, 4, '#d8d2c4'); R(X - 1, Y, W3 + 2, 1, '#a8a294');
      // espresso machine (middle)
      const mx = X + 16;
      R(mx, Y - 22, 18, 18, '#b8bcc4'); R(mx, Y - 22, 18, 2, '#dfe2e8'); R(mx + 1, Y - 20, 16, 1, '#9a9ea8');
      R(mx + 3, Y - 18, 5, 3, '#1d1d22'); R(mx + 4, Y - 17, 1, 1, busy ? '#5cff8a' : '#2a6a3a');
      R(mx + 10, Y - 18, 5, 3, '#1d1d22'); R(mx + 11, Y - 17, 1, 1, ((now / 700) | 0) % 2 ? '#ff5050' : '#6a2020');
      R(mx + 4, Y - 13, 10, 2, '#2a2a30'); R(mx + 7, Y - 11, 4, 2, '#5a5a66');            // portafilter
      R(mx + 6, Y - 9, 6, 5, '#f4f2ec'); R(mx + 7, Y - 9, 4, 1, busy ? '#6b3e1e' : '#e0ddd4'); // cup under the spout
      if (busy && ((now / 220) | 0) % 3) R(mx + 8, Y - 11, 1, 2, '#6b3e1e');                  // pouring
      if (busy) for (let k = 0; k < 3; k++) {
        const a = (now / 400 + k / 3) % 1;
        R(mx + 13 + Math.sin(a * 6 + k) * 2, Y - 26 - a * 14, 3, 3, `rgba(235,235,240,${0.55 * (1 - a)})`);
      }
      // grinder (left) and cups + jar (right)
      R(X + 3, Y - 18, 8, 6, '#2a2a30'); R(X + 4, Y - 24, 6, 6, '#c9a36b'); R(X + 4, Y - 24, 6, 2, '#8a5a2b'); R(X + 2, Y - 12, 10, 8, '#3a3a44');
      for (let k = 0; k < 3; k++) { R(X + 37, Y - 8 - k * 3, 6, 3, k % 2 ? '#e8e4dc' : '#f4f2ec'); R(X + 37, Y - 8 - k * 3, 6, 1, '#c8c4bc'); }
      R(X + 44, Y - 11, 3, 7, '#d9cfa8'); R(X + 44, Y - 12, 3, 1, '#8a5a2b');
      break;
    }
    case 'shelfIsland': {
      R(X, Y - 15, T, 2, '#6a4528'); R(X, Y - 13, T, T + 12, '#4e321f'); R(X + 1, Y - 12, T - 2, T + 9, '#3a2516');
      for (let s = 0; s < 3; s++) {
        const sy = Y - 12 + s * 9;
        R(X + 1, sy + 7, T - 2, 2, '#5b3a24');
        for (let b = 0; b < 4; b++) { const h = hash('i' + it.x + '/' + s + '/' + b); R(X + 2 + b * 3, sy + (h % 3), 3, 7 - (h % 3), pick(['#b5523b', '#3f6fb5', '#4f9a5a', '#c9a03a', '#7a4fa0', '#d0d0d0'], h)); }
      }
      R(X, Y + T - 1, T, 1, 'rgba(0,0,0,.35)');
      break;
    }
    case 'readTable': {
      R(X + 1, Y + 10, 2 * T - 2, 3, 'rgba(0,0,0,.22)');
      R(X, Y - 3, 2 * T, 10, '#7a5230'); R(X, Y - 3, 2 * T, 2, '#946540'); R(X, Y + 7, 2 * T, 4, '#5e3e22');
      R(X + 4, Y - 1, 8, 5, '#f3ead2'); R(X + 8, Y - 1, 1, 5, '#c8bfa4');
      R(X + 22, Y - 9, 7, 3, '#2f8f4a'); R(X + 25, Y - 6, 1, 4, '#c9a03a'); R(X + 23, Y - 2, 5, 1, '#c9a03a');
      if (stationBusy('library')) R(X + 20, Y - 6, 11, 5, 'rgba(255,230,140,.18)');
      break;
    }
    case 'screen': {
      R(X + 7, Y - 2, 2, 14, '#2a2a33'); R(X + 3, Y + 12, 10, 2, '#2a2a33');
      R(X - 1, Y - 16, 18, 14, '#1d1d24');
      const on = stationBusy('meeting');
      R(X, Y - 15, 16, 12, on ? '#2c6aa0' : '#14181f');
      if (on) { R(X + 2, Y - 13, 8, 2, '#f0f0f0'); R(X + 2, Y - 10, 12, 1, '#9cc8ee'); R(X + 2, Y - 8, 9, 1, '#9cc8ee'); R(X + 11, Y - 13, 3, 3, '#f0d060'); }
      break;
    }
    case 'clock': {
      const d = new Date();
      const cx = 9 * T + 8, cy = 22;
      R(cx - 7, cy - 7, 14, 14, '#2a2638'); R(cx - 6, cy - 6, 12, 12, '#f2efe6');
      R(cx - 1, cy - 6, 2, 1, '#555'); R(cx - 1, cy + 5, 2, 1, '#555'); R(cx - 6, cy - 1, 1, 2, '#555'); R(cx + 5, cy - 1, 1, 2, '#555');
      const hand = (ang, len, col) => { for (let k = 0; k <= len; k += 0.5) R(Math.round(cx + Math.sin(ang) * k) - 0.5, Math.round(cy - Math.cos(ang) * k) - 0.5, 1, 1, col); };
      hand(((d.getHours() % 12) + d.getMinutes() / 60) / 12 * Math.PI * 2, 3, '#222');
      hand((d.getMinutes() + d.getSeconds() / 60) / 60 * Math.PI * 2, 5, '#444');
      R(cx - 0.5, cy - 0.5, 1, 1, '#d9534f');
      break;
    }
    case 'sky': {
      const x = it.x * T + 3, y = 11, w = 2 * T - 6, h = 30;
      const sk = skyNow();
      const gr = ctx.createLinearGradient(0, y, 0, y + h);
      gr.addColorStop(0, sk.top); gr.addColorStop(1, sk.bottom);
      ctx.fillStyle = gr; ctx.fillRect(x, y, w, h);
      if (sk.stars) for (let k = 0; k < 6; k++) { const hh = hash('s' + it.x + k); if (((now / 900 + k) | 0) % 5) R(x + (hh % (w - 1)), y + ((hh >> 5) % (h - 10)), 1, 1, '#fff'); }
      if (sk.moon && it.x === 17) { R(x + 14, y + 5, 5, 5, '#f4f1d0'); R(x + 16, y + 5, 3, 3, sk.top); }
      if (sk.sun && it.x === 19) { R(x + 4, y + 4 + sk.sunLow * 12, 6, 6, '#ffe58a'); }
      if (sk.clouds) for (let k = 0; k < 2; k++) {
        const cxp = x + (((now / 400 + k * 23 + it.x * 9) % (w + 16)) - 10);
        ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
        R(cxp, y + 6 + k * 9, 9, 3, 'rgba(255,255,255,.85)'); R(cxp + 2, y + 4 + k * 9, 5, 2, 'rgba(255,255,255,.85)');
        ctx.restore();
      }
      R(x + w / 2 - 1, y, 2, h, '#d8d4c8'); R(x, y + 14, w, 2, '#d8d4c8');
      R(x + 2, y + 2, 2, 6, 'rgba(255,255,255,.25)');
      break;
    }
    case 'fridge': {
      R(X + 1, Y + 14, 14, 2, 'rgba(0,0,0,.25)');
      R(X + 1, Y - 18, 14, T + 16, '#dcdde4'); R(X + 1, Y - 18, 14, 2, '#f2f3f7'); R(X + 1, Y - 3, 14, 1, '#b8b9c2');
      R(X + 12, Y - 14, 1, 8, '#9a9ba4'); R(X + 12, Y + 1, 1, 8, '#9a9ba4');
      R(X + 4, Y - 12, 3, 3, '#d9534f'); R(X + 7, Y - 8, 3, 2, '#4f7bd9'); R(X + 3, Y - 7, 5, 4, '#fff6b0');
      break;
    }
    case 'tv': {
      const players = playersAt('gaming');
      R(X + 2, Y - 3, 4 * T - 4, 18, '#0d0d12'); R(X + 3, Y - 2, 4 * T - 6, 16, '#15151c');
      const sx = X + 4, sy = Y - 1, sw = 4 * T - 8, sh = 14;
      if (players.length) {
        R(sx, sy, sw, 5, '#5b8fd8'); R(sx, sy + 5, sw, sh - 5, '#3f8f4a');
        // road in perspective with moving stripes
        for (let r = 0; r < sh - 5; r++) {
          const half = 3 + r * 2.2, cxr = sx + sw / 2;
          R(cxr - half, sy + 5 + r, half * 2, 1, '#55555f');
          if (((r + ((now / 70) | 0)) % 4) < 2) R(cxr - 0.5, sy + 5 + r, 1, 1, '#f0f0f0');
        }
        players.slice(0, 2).forEach((p, k) => {
          const off = Math.sin(now / (520 + k * 170) + k * 2) * 7 + (k ? 5 : -5);
          R(sx + sw / 2 + off - 2, sy + sh - 4 - k, 5, 3, p.look.shirt); R(sx + sw / 2 + off - 2, sy + sh - 2 - k, 5, 1, '#111');
        });
        R(sx + 1, sy + 1, 7, 2, 'rgba(0,0,0,.45)'); R(sx + 2, sy + 1, (now / 300 | 0) % 6, 1, '#ffe066');
      } else {
        R(sx, sy, sw, sh, '#101520'); R(sx + sw / 2 - 2, sy + sh / 2 - 1, 4, 2, ((now / 1400) | 0) % 2 ? '#2b5fb8' : '#1c3c74');
        R(sx + 2, sy + 1, 10, 1, 'rgba(255,255,255,.08)');
      }
      break;
    }
    case 'tvStand': {
      R(X + 1, Y + 14, 4 * T - 2, 2, 'rgba(0,0,0,.25)');
      R(X, Y + 1, 4 * T, 13, '#2a2a36'); R(X, Y + 1, 4 * T, 2, '#3c3c4c'); R(X + 2, Y + 5, 4 * T - 4, 1, '#22222c');
      R(X + 8, Y - 10, 6, 13, '#f2f2f5'); R(X + 10, Y - 10, 2, 13, '#1d1d24'); R(X + 7, Y - 9, 1, 11, '#e2e2ea');
      R(X + 10, Y + 1, 2, 1, playersAt('gaming').length ? '#4fa0ff' : '#28406a');
      R(X + 26, Y - 2, 22, 3, '#1d1d24');
      if (!playersAt('gaming').length) { R(X + 40, Y - 5, 6, 3, '#e8e8ee'); R(X + 30, Y - 5, 6, 3, '#e8e8ee'); }
      break;
    }
    case 'couch': {
      // seen from behind: only the low backrest is in front of the players
      R(X - 3, Y + 16, 4 * T + 6, 2, 'rgba(0,0,0,.25)');
      R(X - 3, Y + 9, 4 * T + 6, 7, '#2f6f8f'); R(X - 3, Y + 9, 4 * T + 6, 2, '#4a93b5');
      for (let k = 1; k < 4; k++) R(X + k * T - 1, Y + 11, 1, 5, '#285e7a');
      R(X - 5, Y + 4, 4, 12, '#255a74'); R(X + 4 * T + 1, Y + 4, 4, 12, '#255a74');
      break;
    }
    case 'beanbag': {
      R(X + 1, Y + 15, 14, 2, 'rgba(0,0,0,.25)');
      R(X + 1, Y + 11, 14, 5, it.color); R(X + 2, Y + 10, 12, 2, shade(it.color, 22)); R(X + 1, Y + 15, 14, 1, shade(it.color, -30));
      break;
    }
    case 'poolTable': {
      const P = layout.pool;
      R(X + 3, Y + 2 * T + 1, 5 * T - 4, 4, 'rgba(0,0,0,.28)');
      R(X + 3, Y + 2 * T - 4, 4, 7, '#3a2010'); R(X + 5 * T - 7, Y + 2 * T - 4, 4, 7, '#3a2010');
      R(X, Y - 6, 5 * T, 2 * T + 4, '#5a3418'); R(X, Y - 6, 5 * T, 2, '#7a4a24'); R(X, Y + 2 * T - 4, 5 * T, 4, '#43260f');
      R(X + 4, Y - 2, 5 * T - 8, 2 * T - 6, '#1f7a4a'); R(X + 4, Y - 2, 5 * T - 8, 1, '#176038');
      R(X + 18, Y - 1, 1, 2 * T - 8, 'rgba(255,255,255,.12)');
      for (const [px, py] of POCKETS) R(X + 4 + px - 2, Y - 2 + py - 2, 4, 4, '#0e0e10');
      for (const b of P.balls) {
        if (b.in) continue;
        const bx = X + 4 + b.x, by = Y - 2 + b.y;
        R(bx - 1.5, by - 1.5, 3, 3, b.c); R(bx - 1.5, by - 1.5, 1, 1, 'rgba(255,255,255,.7)');
      }
      // the cue while someone is aiming
      if (P.aim && !P.aim.done) {
        const b = P.balls[0];
        const bx = X + 4 + b.x, by = Y - 2 + b.y;
        const pull = 4 + Math.sin(now / 90) * 2;
        for (let k = 0; k < 22; k++) R(bx - P.aim.dx * (pull + k) - 0.5, by - P.aim.dy * (pull + k) - 0.5, 1, 1, k < 2 ? '#f2f2f2' : '#d2a868');
      }
      break;
    }
    case 'cueRack': {
      R(X + 2, Y + 2, 14, 12, '#5a3418'); R(X + 3, Y + 3, 12, 10, '#43260f');
      for (let k = 0; k < 3; k++) R(X + 5 + k * 4, Y - 2, 1, 15, '#d2a868');
      break;
    }
    case 'pingpong': {
      R(X + 3, Y + 2 * T + 1, 5 * T - 4, 4, 'rgba(0,0,0,.25)');
      R(X + 3, Y + 2 * T - 4, 3, 6, '#22262e'); R(X + 5 * T - 6, Y + 2 * T - 4, 3, 6, '#22262e');
      R(X, Y - 4, 5 * T, 2 * T, '#2f6db5'); R(X, Y + 2 * T - 4, 5 * T, 3, '#244f86');
      R(X, Y - 4, 5 * T, 1, '#f0f0f0'); R(X, Y + 2 * T - 5, 5 * T, 1, '#f0f0f0'); R(X, Y - 4, 1, 2 * T, '#f0f0f0'); R(X + 5 * T - 1, Y - 4, 1, 2 * T, '#f0f0f0');
      R(X, Y + T - 4, 5 * T, 1, 'rgba(255,255,255,.55)');
      R(X + 5 * T / 2 - 1, Y - 8, 2, 2 * T + 3, '#e8e8e8'); R(X + 5 * T / 2 - 1, Y - 6, 2, 2 * T, 'rgba(40,40,40,.35)');
      if (!pingActive()) { R(X + 14, Y + 6, 4, 2, '#c0392b'); R(X + 5 * T - 18, Y + 12, 4, 2, '#2c3e50'); }
      break;
    }
    case 'ppBall': {
      const b = pingBall(Date.now());
      if (!b) break;
      if (b.overTable) R(b.x - 1, b.ground, 2, 1, 'rgba(0,0,0,.35)');
      R(b.x - 1, b.y - 1, 2, 2, '#ffffff'); R(b.x - 1, b.y - 1, 1, 1, '#ffe9a8');
      break;
    }
    case 'scoreboard': {
      const s = pingScore(Date.now());
      R(X - 2, Y + 1, 2 * T + 4, 12, '#1d1d24'); R(X - 1, Y + 2, 2 * T + 2, 10, '#101016');
      pixelText(`${s[0]}:${s[1]}`, X + T, Y + 5, '#ffcf4a');
      break;
    }
    case 'wcDoor': {
      const occ = (layout.stations.washroom || []).some((sl) => { const c = sl.taken && chars.get(sl.taken); return c && !c.path.length && c.alpha < 0.6; });
      R(X - 3, Y - 15, 7, T + 14, '#120d18'); R(X - 2, Y - 14, 5, T + 12, '#a07a4c'); R(X - 2, Y - 14, 1, T + 12, '#c49a64');
      R(X - 1, Y - 9, 3, 1, '#7a5a34'); R(X - 1, Y + 3, 3, 1, '#7a5a34'); R(X - 2, Y - 2, 1, 2, '#ecd070');
      R(X - 2, Y - 20, 4, 4, '#120d18'); R(X - 1, Y - 19, 2, 2, occ ? '#ff5050' : '#5cff8a');
      break;
    }
    case 'floorLamp': {
      R(X + 4, Y + 13, 8, 2, '#2a2530'); R(X + 7, Y - 10, 2, 24, '#4a4250');
      R(X + 2, Y - 19, 12, 10, '#f3d9a0'); R(X + 3, Y - 19, 10, 1, '#fff2cc'); R(X + 2, Y - 10, 12, 1, '#c9a86a');
      R(X + 5, Y - 9, 6, 1, 'rgba(255,220,150,.6)');
      break;
    }
    case 'sconce': {
      R(X + 5, Y + 3, 6, 4, '#7a6040'); R(X + 4, Y + 2, 8, 2, '#f6dfa8'); R(X + 5, Y + 7, 6, 1, '#f3d9a0');
      ctx.globalAlpha = 0.35; R(X + 3, Y - 1, 10, 3, '#ffe6b0'); R(X + 4, Y + 8, 8, 3, '#ffe6b0'); ctx.globalAlpha = 1;
      break;
    }
    case 'plant': {
      R(X + 4, Y + 6, 8, 8, '#a0522d'); R(X + 5, Y + 6, 6, 2, '#7a3d1f');
      R(X + 2, Y - 4, 5, 10, '#2f8f4a'); R(X + 9, Y - 6, 5, 12, '#3aa85a'); R(X + 6, Y - 9, 4, 14, '#47b968');
      break;
    }
    case 'desk': {
      R(X, Y - 3, 2 * T, 10, '#9a6a40'); R(X, Y - 3, 2 * T, 2, '#b07c4c'); R(X, Y + 7, 2 * T, 7, '#74492a');
      R(X + 1, Y + 14, 2, 2, '#4e311b'); R(X + 2 * T - 3, Y + 14, 2, 2, '#4e311b');
      const s = it.owner && sessions.get(it.owner);
      const on = s && (s.status === 'working' || s.status === 'waiting');
      const mx = X + T + 2;
      R(mx, Y - 14, 12, 10, '#26262e');
      R(mx + 1, Y - 13, 10, 8, s?.status === 'waiting' ? (((now / 300) | 0) % 2 ? '#ff6b6b' : '#7a2a2a') : on ? '#6fd3ff' : '#1a2430');
      if (on && s.status === 'working') {
        for (let l = 0; l < 3; l++) R(mx + 2, Y - 12 + l * 2, 3 + ((hash(it.owner + l) + ((now / 250) | 0) * (l + 1)) % 6), 1, '#0e3a52');
      }
      R(mx + 5, Y - 4, 2, 2, '#26262e');
      R(X + 3, Y - 1, 9, 3, '#e8e4dc');
      // a few personal things: a mug (steaming while its owner works), a little plant or a photo
      const hh = hash(it.x + ':' + it.y);
      if (hh % 3 !== 1) {
        R(X + 13, Y - 4, 3, 4, ['#f4f2ec', '#d9534f', '#4f7bd9', '#f0ad4e'][hh % 4]); R(X + 16, Y - 3, 1, 2, '#c8c4bc');
        if (on && ((now / 500 + hh) | 0) % 3) R(X + 14, Y - 7 - (((now / 300) | 0) % 2), 1, 2, 'rgba(255,255,255,.55)');
      }
      if (hh % 2 === 0) { R(X + 4, Y - 6, 4, 3, '#a0522d'); R(X + 3, Y - 10, 2, 4, '#3aa85a'); R(X + 6, Y - 11, 2, 5, '#47b968'); R(X + 5, Y - 9, 1, 3, '#2f8f4a'); }
      else if (hh % 5 === 1) { R(X + 4, Y - 9, 5, 6, '#3a3040'); R(X + 5, Y - 8, 3, 4, '#f0c890'); }
      break;
    }
    case 'chairBack': { R(X + 3, Y - 2, 10, 9, '#3d3d55'); R(X + 4, Y - 1, 8, 7, '#4a4a66'); R(X + 3, Y + 7, 10, 4, '#33334a'); break; }
    case 'chairFront': { R(X + 3, Y + 9, 10, 6, '#3d3d55'); R(X + 4, Y + 10, 8, 4, '#4a4a66'); break; }
  }
}

// tiny 3x5 pixel digits for the scoreboard
const DIGITS = { 0: '111101101101111', 1: '010110010010111', 2: '111001111100111', 3: '111001111001111', 4: '101101111001001',
  5: '111100111001111', 6: '111100111101111', 7: '111001010010010', 8: '111101111101111', 9: '111101111001111', ':': '000010000010000' };
function pixelText(str, cx, y, col) {
  const w = str.length * 4 - 1;
  let x = Math.round(cx - w / 2);
  ctx.fillStyle = col;
  for (const ch of str) {
    const g = DIGITS[ch] || DIGITS[0];
    for (let i = 0; i < 15; i++) if (g[i] === '1') ctx.fillRect(x + (i % 3), y + Math.floor(i / 3), 1, 1);
    x += 4;
  }
}

// ---------- break-room games ----------
// Pool: a small ball simulation on the felt (72 x 26 world px). Table tennis: rallies timed from when both
// players arrived. The TV shows a racing game while anyone sits on the game console couch.
const POCKETS = [[1, 1], [71, 1], [1, 25], [71, 25], [36, 0.5], [36, 25.5]];
const BALL_COLORS = ['#f2c12e', '#2f6fd8', '#d9453b', '#111111', '#7a4fa0', '#f08a2e', '#2f9a5a'];
function newPool() {
  const spots = [[48, 13], [50.7, 11.5], [50.7, 14.5], [53.4, 13], [53.4, 10], [53.4, 16], [56.1, 11.5]];
  return {
    balls: [{ x: 16, y: 13, vx: 0, vy: 0, c: '#f4f2ec' }, ...spots.map(([x, y], i) => ({ x, y, vx: 0, vy: 0, c: BALL_COLORS[i] }))],
    turn: 0, nextShot: 0, aim: null, hitAt: 0, rerackAt: 0,
  };
}
function playersAt(name) {
  const list = layout?.stations[name] || [];
  return list.map((s) => s.taken && chars.get(s.taken)).filter((c) => c && !c.path.length && c.place === name && c.x !== null);
}
function freeSlots(name) { return (layout?.stations[name] || []).filter((s) => !s.taken).length; }

function poolStep(P, players, dt, now) {
  const live = P.balls.filter((b) => !b.in);
  const moving = live.some((b) => Math.hypot(b.vx, b.vy) > 1.5);
  if (moving) {
    const steps = 3, h = dt / steps;
    for (let s = 0; s < steps; s++) {
      for (const b of live) {
        b.x += b.vx * h; b.y += b.vy * h;
        if (b.x < 1.5) { b.x = 1.5; b.vx = -b.vx * 0.8; } if (b.x > 70.5) { b.x = 70.5; b.vx = -b.vx * 0.8; }
        if (b.y < 1.5) { b.y = 1.5; b.vy = -b.vy * 0.8; } if (b.y > 24.5) { b.y = 24.5; b.vy = -b.vy * 0.8; }
      }
      for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
        const a = live[i], b = live[j];
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
        if (d > 0 && d < 3) {
          const nx = dx / d, ny = dy / d, push = (3 - d) / 2;
          a.x -= nx * push; a.y -= ny * push; b.x += nx * push; b.y += ny * push;
          const rel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
          if (rel > 0) { a.vx -= rel * nx; a.vy -= rel * ny; b.vx += rel * nx; b.vy += rel * ny; }
        }
      }
      for (const b of live) {
        if (b.in) continue;
        for (const [px, py] of POCKETS) {
          if (Math.hypot(b.x - px, b.y - py) < 3.2) {
            if (b === P.balls[0]) { b.x = 16; b.y = 13; b.vx = b.vy = 0; } else { b.in = true; b.vx = b.vy = 0; }
          }
        }
      }
    }
    const f = Math.exp(-1.5 * dt);
    for (const b of live) { b.vx *= f; b.vy *= f; if (Math.hypot(b.vx, b.vy) < 1.5) b.vx = b.vy = 0; }
  } else {
    if (live.length <= 2 && !P.rerackAt) P.rerackAt = now + 1500;
    if (P.rerackAt && now > P.rerackAt) { Object.assign(P, newPool()); P.nextShot = now + 1200; return; }
    if (P.aim && P.aim.done && now - P.hitAt > 600) P.aim = null;
    if (!P.aim && now > P.nextShot && live.length > 1) {
      const cue = P.balls[0];
      const targets = live.filter((b) => b !== cue);
      const tgt = targets[Math.floor(Math.random() * targets.length)];
      const ang = Math.atan2(tgt.y - cue.y, tgt.x - cue.x) + (Math.random() - 0.5) * 0.16;
      P.aim = { dx: Math.cos(ang), dy: Math.sin(ang), until: now + 1300, done: false, shooter: players[P.turn % players.length].key };
    }
    if (P.aim && !P.aim.done && now > P.aim.until) {
      const sp = 85 + Math.random() * 50;
      P.balls[0].vx = P.aim.dx * sp; P.balls[0].vy = P.aim.dy * sp;
      P.aim.done = true; P.hitAt = now; P.turn++; P.nextShot = now + 1600;
    }
  }
  for (const c of players) c.act = P.aim && !P.aim.done && P.aim.shooter === c.key ? 'aim' : (P.aim?.done && P.aim.shooter === c.key && now - P.hitAt < 300 ? 'hit' : 'wait');
}

// table tennis
const PING_MS = 800, PING_POINT = 6;
function pingActive() { return playersAt('pingpong').length === 2; }
function pingGeom() {
  const YB = layout.YB;
  return { xL: 29 * T + 14, xR: 35 * T + 2, yL: (YB + 4) * T + 3, yR: (YB + 3) * T + 3, tx0: 30 * T, tx1: 35 * T };
}
function pingBall(now) {
  if (!layout || !pingActive() || !layout.ping.since) return null;
  const g = pingGeom();
  const n = Math.floor((now - layout.ping.since) / PING_MS), p = ((now - layout.ping.since) % PING_MS) / PING_MS;
  const ltr = n % 2 === 0;
  const [x0, x1, y0, y1] = ltr ? [g.xL, g.xR, g.yL, g.yR] : [g.xR, g.xL, g.yR, g.yL];
  const miss = n % PING_POINT === PING_POINT - 1;
  const pb = 0.68;
  let h;
  if (p < pb) h = (1 - p / pb) * 4 + 10 * Math.sin(Math.PI * p / pb);
  else { const q = (p - pb) / (1 - pb); h = 4 * q + 8 * Math.sin(Math.PI * q); }
  let x = x0 + (x1 - x0) * p;
  const ground = y0 + (y1 - y0) * p + 4;
  let y = ground - 4 - h;
  if (miss && p > 0.8) { const k = (p - 0.8) / 0.2; x += (x1 - x0) * 0.25 * k; y += 14 * k * k; }
  return { x, y, ground, overTable: x > g.tx0 && x < g.tx1 };
}
function pingScore(now) {
  if (!layout?.ping.since) return [0, 0];
  const pts = Math.floor(Math.floor((now - layout.ping.since) / PING_MS) / PING_POINT);
  const game = Math.floor(pts / 15), inGame = pts % 15;
  const s = [0, 0];
  for (let k = 0; k < inGame; k++) s[hash('pp' + game + ':' + k) % 2]++;
  return s;
}
function pingStep(now) {
  const pl = playersAt('pingpong');
  if (pl.length !== 2) { layout.ping.since = 0; for (const c of pl) c.act = 'ready'; return; }
  if (!layout.ping.since) layout.ping.since = now;
  const n = Math.floor((now - layout.ping.since) / PING_MS), p = ((now - layout.ping.since) % PING_MS) / PING_MS;
  const [left, right] = pl;
  const hitter = n % 2 === 0 ? left : right, receiver = n % 2 === 0 ? right : left;
  hitter.act = p < 0.14 ? 'swing' : 'ready';
  receiver.act = p > 0.84 && n % PING_POINT !== PING_POINT - 1 ? 'swing' : 'ready';
}

function updateGames(dt, now) {
  if (!layout) return;
  for (const c of chars.values()) c.act = null;
  const pp = playersAt('pool');
  if (pp.length) poolStep(layout.pool, pp, dt, now); else layout.pool.aim = null;
  pingStep(now);
}

// sky colour for the windows, from the real local time
function skyNow() {
  const d = new Date(), h = d.getHours() + d.getMinutes() / 60;
  if (h < 5 || h >= 20) return { top: '#0b1030', bottom: '#1d2a5a', stars: true, moon: true };
  if (h < 7) return { top: '#5a6ab0', bottom: '#f4a76c', sun: true, sunLow: 1 - (h - 5) / 2 };
  if (h < 17) return { top: '#5fb0ee', bottom: '#b4e2f7', sun: true, sunLow: 0, clouds: true };
  if (h < 18.5) return { top: '#6a8fd0', bottom: '#f6b277', sun: true, sunLow: (h - 17) / 1.5, clouds: true };
  return { top: '#2c2f6a', bottom: '#e07a5a', stars: h > 19.3 };
}
function isNight() { const h = new Date().getHours(); return h < 6 || h >= 19; }

// ---------- warm lighting ----------
// A gentle warm grade over everything; lamps glow (more in the evening, when the room is dimmer);
// sunbeams fall through the windows in the daytime.
function dayPhase() {
  const h = new Date().getHours() + new Date().getMinutes() / 60;
  return h < 5 || h >= 20 ? 'night' : h < 7 ? 'dawn' : h < 17 ? 'day' : 'dusk';
}
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
function drawLighting(t) {
  const L = layout, W = L.W * T, H = L.H * T, ph = dayPhase();
  const dim = ph === 'night' ? 0.34 : ph === 'dusk' ? 0.16 : ph === 'dawn' ? 0.12 : 0;
  ctx.save();
  ctx.globalCompositeOperation = 'soft-light'; ctx.fillStyle = 'rgba(255,184,110,.22)'; ctx.fillRect(0, 0, W, H);
  if (dim) { ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = dim; ctx.fillStyle = ph === 'night' ? '#3a3a78' : '#8a6a90'; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
  ctx.globalCompositeOperation = 'lighter';
  const boost = ph === 'night' ? 1.9 : dim ? 1.35 : 0.75;
  for (const wsh of L.washes || []) {
    const g = ctx.createLinearGradient(0, wsh.y, 0, wsh.y + wsh.h);
    g.addColorStop(0, `rgba(255,196,130,${wsh.k * boost})`); g.addColorStop(1, 'rgba(255,196,130,0)');
    ctx.fillStyle = g; ctx.fillRect(wsh.x0, wsh.y, wsh.x1 - wsh.x0, wsh.h);
  }
  for (const l of L.lights) {
    if (l.tv && !playersAt('gaming').length) continue;
    const k = l.k * boost * (l.tv ? 0.8 + 0.2 * Math.sin(t / 160) : 1);
    const g = ctx.createRadialGradient(l.x, l.y, 0, l.x, l.y, l.r);
    g.addColorStop(0, rgba(l.c, k)); g.addColorStop(0.55, rgba(l.c, k * 0.35)); g.addColorStop(1, rgba(l.c, 0));
    ctx.fillStyle = g; ctx.fillRect(l.x - l.r, l.y - l.r, l.r * 2, l.r * 2);
  }
  if (ph !== 'night') {
    const col = ph === 'day' ? [255, 238, 196] : [255, 176, 120], a = ph === 'day' ? 0.075 : 0.06;
    for (const wx of L.windows) {
      const x = wx * T + 3;
      const g = ctx.createLinearGradient(0, 46, 0, 46 + 72);
      g.addColorStop(0, rgba(col, a)); g.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(x, 46); ctx.lineTo(x + 26, 46); ctx.lineTo(x + 26 + 30, 46 + 72); ctx.lineTo(x + 30, 46 + 72); ctx.closePath(); ctx.fill();
    }
  }
  ctx.restore();
}

// ---------- Miso, the office cat ----------
const cat = { key: 'cat', x: null, y: null, path: [], state: 'sit', next: 'sit', until: 0, face: 'right', friend: null };
function catSpot() {
  const sp = layout.catSpots.filter(([x, y]) => !isBlocked(x, y));
  return sp[Math.floor(Math.random() * sp.length)] || [layout.spawn.x, layout.spawn.y - 1];
}
function updateCat(dt, now) {
  if (!layout) return;
  if (cat.x === null || isBlocked(Math.floor(cat.x / T), Math.floor((cat.y - 1) / T))) {
    const [x, y] = catSpot(), p = tilePos(x, y);
    cat.x = p.x; cat.y = p.y; cat.path = []; cat.state = 'sleep'; cat.until = now + 8000;
  }
  if (cat.path.length) {
    const n = cat.path[0], p = tilePos(n.x, n.y), dx = p.x - cat.x, dy = p.y - cat.y, d = Math.hypot(dx, dy), step = 36 * dt;
    if (Math.abs(dx) > 0.5) cat.face = dx > 0 ? 'right' : 'left';
    cat.state = 'walk';
    if (d <= step) {
      cat.x = p.x; cat.y = p.y; cat.path.shift();
      if (!cat.path.length) { cat.state = cat.next; cat.until = now + (cat.state === 'sleep' ? 25000 + Math.random() * 45000 : 9000 + Math.random() * 14000); }
    } else { cat.x += (dx / d) * step; cat.y += (dy / d) * step; }
    return;
  }
  if (cat.friend) { const f = chars.get(cat.friend); if (f && f.x !== null) cat.face = f.x > cat.x ? 'right' : 'left'; }
  if (now < cat.until) return;
  // what next: keep a free agent company, or go somewhere comfy for a nap or a sit
  const friends = [...chars.values()].filter((c) => !c.sub && c.x !== null && c.alpha > 0.9 && !c.path.length && sessions.get(c.sessionId)?.status === 'idle');
  let goal;
  if (Math.random() < 0.35 && friends.length) {
    const f = friends[Math.floor(Math.random() * friends.length)];
    const sl = slotNextTo(f, cat);
    goal = [sl.x, sl.y]; cat.next = 'sit'; cat.friend = f.key;
  } else { goal = catSpot(); cat.next = Math.random() < 0.6 ? 'sleep' : 'sit'; cat.friend = null; }
  const path = findPath(Math.floor(cat.x / T), Math.floor((cat.y - 1) / T), goal[0], goal[1]);
  if (path && path.length) cat.path = path; else cat.until = now + 4000;
}
function drawCat(t) {
  if (cat.x === null) return;
  const R = (x, y, w, h, col) => { ctx.fillStyle = col; ctx.fillRect(x, y, w, h); };
  ctx.save(); ctx.translate(Math.round(cat.x), Math.round(cat.y)); if (cat.face === 'left') ctx.scale(-1, 1);
  const B = '#e8a25a', D = '#c47a35', P = '#f6d8b0', E = '#2a1d14', N = '#f0a0a0';
  R(-4, -1, 9, 1, 'rgba(0,0,0,.2)');
  if (cat.state === 'walk') {
    const f = Math.floor(t / 130) % 2;
    R(-4, -6, 8, 4, B); R(-2, -6, 1, 3, D); R(0, -6, 1, 3, D); R(-3, -3, 6, 1, P);
    R(-4 + f, -2, 1, 2, B); R(-2 - f, -2, 1, 2, B); R(1 + f, -2, 1, 2, B); R(3 - f, -2, 1, 2, B);
    R(3, -9, 4, 4, B); R(3, -10, 1, 1, B); R(6, -10, 1, 1, B); R(5, -8, 1, 1, E); R(7, -7, 1, 1, N);
    R(-5, -9, 1, 4, B); R(-6, -10, 1, 2, D);
  } else if (cat.state === 'sleep') {
    const br = Math.floor(t / 1100) % 2;
    R(-4, -4 - br, 8, 4 + br, B); R(-3, -5 - br, 6, 1, B); R(-1, -4 - br, 1, 3, D); R(1, -4 - br, 1, 2, D);
    R(2, -5, 4, 4, B); R(2, -6, 1, 1, B); R(5, -6, 1, 1, B); R(3, -3, 2, 1, E);
    R(-5, -1, 8, 1, D);
  } else {
    const swish = Math.floor(t / 420) % 3;
    R(-2, -6, 5, 6, B); R(-1, -5, 3, 4, P); R(-1, -6, 1, 1, D);
    R(-2, -10, 5, 4, B); R(-2, -11, 1, 1, B); R(2, -11, 1, 1, B); R(-1, -9, 1, 1, E); R(1, -9, 1, 1, E); R(0, -8, 1, 1, N);
    R(3, -2 - (swish === 1 ? 1 : 0), 2, 1, B); R(4 + (swish === 2 ? 1 : 0), -3 - (swish === 1 ? 1 : 0), 1, 1, D);
  }
  ctx.restore();
}
function catHit(e) {
  if (cat.x === null) return false;
  const rect = canvas.getBoundingClientRect();
  const [wx, wy] = toWorld(e.clientX - rect.left, e.clientY - rect.top);
  return wx >= cat.x - 7 && wx <= cat.x + 8 && wy >= cat.y - 12 && wy <= cat.y + 1;
}

// ---------- people ----------
function drawPerson(g, px, py, look, face, pose, t, scale = 1, opts = {}) {
  g.save();
  g.translate(px, py);
  g.scale(scale, scale);
  const R = (x, y, w, h, col) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
  const sit = ['sit', 'type', 'think', 'relax', 'talk', 'sitread', 'game'].includes(pose);
  const walk = pose === 'walk';
  const f = walk ? Math.floor(t / 110) % 4 : 0;
  const bob = walk && (f === 1 || f === 3) ? -1 : 0;
  const dy = (sit ? 4 : 0) + bob;
  const dark = shade(look.pants, -25);
  const side = face === 'left' || face === 'right';
  if (face === 'left') g.scale(-1, 1);

  if (!opts.noShadow) { g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(-5, -1, 10, 2); }
  // legs
  if (!sit) {
    if (side) {
      const a = walk ? [0, 2, 0, -2][f] : 0;
      R(-2 + a, -6, 2, 6, look.pants); R(0 - a, -6, 2, 6, shade(look.pants, -12));
      R(-2 + a, -1, 3, 1, dark); R(0 - a, -1, 3, 1, dark);
    } else {
      const l = f === 1 ? 1 : 0, r = f === 3 ? 1 : 0;
      R(-3, -6, 2, 6 - l, look.pants); R(1, -6, 2, 6 - r, look.pants);
      R(-3, -1 - l, 2, 1, dark); R(1, -1 - r, 2, 1, dark);
    }
  } else if (side) {
    R(-1, -4 + dy - 4, 6, 3, look.pants); R(4, -4 + dy - 4, 2, 4, look.pants);
  } else if (face === 'down') {
    R(-3, -3, 2, 3, look.pants); R(1, -3, 2, 3, look.pants);
  }
  // torso
  const tw = side ? 6 : 8, tx = side ? -3 : -4;
  R(tx, -13 + dy, tw, 7, look.shirt);
  R(tx, -7 + dy, tw, 1, shade(look.pants, -10));
  if (opts.vest) { R(tx, -13 + dy, 2, 7, opts.vest); R(tx + tw - 2, -13 + dy, 2, 7, opts.vest); }
  // arms
  const swing = walk ? [0, 1, 0, -1][f] : 0;
  const hand = look.skin;
  const armUp = pose === 'board' || pose === 'wave';
  const typing = pose === 'type' || pose === 'rack' || pose === 'game';
  const reach = typing || pose === 'read' || pose === 'paddle' || pose === 'tablet' || (pose === 'pool' && (opts.act === 'aim' || opts.act === 'hit'));
  const tick = Math.floor(t / 140) % 2;
  if (side) {
    if (reach) { R(0, -12 + dy, 2, 4, look.shirt); R(2, -9 + dy, 3, 2, look.shirt); R(5, -9 + dy + (typing && tick ? -1 : 0), 1, 2, hand); }
    else { R(-1 + swing, -12 + dy, 2, 6, look.shirt); R(-1 + swing, -6 + dy, 2, 1, hand); }
  } else {
    // left arm
    R(-6, -13 + dy + swing, 2, 6, look.shirt); R(-6, -7 + dy + swing, 2, 1, hand);
    if (armUp) {
      const wave = pose === 'wave' ? (Math.floor(t / 200) % 2) : 0;
      R(4 + wave, -19 + dy, 2, 7, look.shirt); R(4 + wave, -21 + dy, 2, 2, hand);
      if (pose === 'board') R(5, -23 + dy, 1, 2, '#d9534f');
    } else {
      const k = typing ? (tick ? -1 : 0) : -swing;
      if (pose === 'ponder') { R(4, -13 + dy, 2, 3, look.shirt); R(2, -12 + dy, 2, 2, look.shirt); }
      else { R(4, -13 + dy + k, 2, 6, look.shirt); R(4, -7 + dy + k, 2, 1, hand); }
    }
    if (typing && face === 'down') { R(-6, -8 + dy + (tick ? 0 : -1), 2, 1, hand); }
  }
  // head
  const hy = -21 + dy;
  R(-4, hy, 8, 8, look.skin);
  const blink = (Math.floor((t + (opts.seed || 0)) / 120) % 33) === 0;
  if (face === 'up') {
    R(-5, hy - 1, 10, 9, look.hair);
    if (look.style === 1 && !opts.cap) R(-5, hy + 8, 10, 3, look.hair);
  } else if (side) {
    R(-5, hy - 1, 10, 3, look.hair); R(-5, hy + 2, 4, 4, look.hair);
    if (look.style === 1 && !opts.cap) R(-5, hy + 6, 3, 4, look.hair);
    R(2, hy + 4, 1, blink ? 1 : 2, '#222');
    if ((pose === 'talk' || pose === 'chat') && Math.floor(t / 180) % 2) R(2, hy + 7, 2, 1, '#8a3a3a');
  } else {
    R(-5, hy - 1, 10, 3, look.hair);
    if (look.style === 1 && !opts.cap) { R(-5, hy + 2, 2, 7, look.hair); R(3, hy + 2, 2, 7, look.hair); }
    else { R(-5, hy + 2, 1, 3, look.hair); R(4, hy + 2, 1, 3, look.hair); }
    R(-2, hy + 4, 1, blink ? 1 : 2, '#222'); R(1, hy + 4, 1, blink ? 1 : 2, '#222');
    if ((pose === 'talk' || pose === 'chat') && Math.floor(t / 180) % 2) R(-1, hy + 7, 2, 1, '#8a3a3a');
  }
  if (look.style === 2 && !opts.cap) R(-2, hy - 4, 4, 3, look.hair);
  if (opts.cap) { R(-5, hy - 2, 10, 3, opts.cap); R(face === 'up' ? -5 : side ? 0 : -5, hy + 1, side ? 6 : 10, 1, shade(opts.cap, -30)); }
  // props
  if (pose === 'read' && face !== 'up') { R(-4, -11 + dy, 8, 5, '#b5523b'); R(-3, -10 + dy, 6, 3, '#f3ead2'); }
  if (pose === 'read' && face === 'up') { const k = Math.floor(t / 400) % 2; R(k ? -6 : 4, -18 + dy, 2, 5, look.shirt); }
  if (pose === 'ponder' && face !== 'up') { R(2, -15 + dy, 2, 2, hand); }
  if (pose === 'sitread' && face !== 'up') { R(-4, -11 + dy, 8, 5, '#3f6fb5'); R(-3, -10 + dy, 6, 3, '#f3ead2'); }
  if (pose === 'coffee' || (opts.cup && face !== 'up' && pose !== 'walk')) {
    const cx = face === 'down' ? 4 : 3;
    R(cx, -10 + dy, 3, 3, '#ffffff'); R(cx + 1, -10 + dy, 1, 1, '#6b3e1e'); R(cx + 3, -9 + dy, 1, 1, '#ffffff');
  }
  if (pose === 'pool' && opts.act !== 'aim' && opts.act !== 'hit') { R(4, -27 + dy, 1, 26, '#d2a868'); R(4, -28 + dy, 1, 2, '#3a6fd0'); }
  if (pose === 'pool' && (opts.act === 'aim' || opts.act === 'hit')) { const k = opts.act === 'hit' ? 3 : 0; for (let i = 0; i < 16; i++) R(-6 + i + k, -9 + dy, 1, 1, i > 13 ? '#f2f2f2' : '#d2a868'); }
  if (pose === 'paddle') {
    const up = opts.act === 'swing' ? 3 : 0;
    if (side) { R(5 + up, -13 + dy - up, 3, 4, '#c0392b'); R(5, -9 + dy, 1, 2, '#8a5a2b'); }
    else { R(4, -12 + dy - up, 3, 4, '#c0392b'); }
  }
  if (pose === 'tablet') {
    const tap = Math.floor(t / 260) % 3 === 0 ? 1 : 0;
    if (side) { R(3, -13 + dy, 5, 6, '#2a2a33'); R(4, -12 + dy, 3, 4, '#9bd0f0'); R(5, -11 + dy + tap, 1, 1, hand); }
    else if (face === 'down') { R(-3, -12 + dy, 7, 5, '#2a2a33'); R(-2, -11 + dy, 5, 3, '#9bd0f0'); R(-1 + tap * 2, -10 + dy, 1, 1, hand); }
  }
  if (pose === 'game' && face !== 'up') { R(-3, -9 + dy, 6, 2, '#1d1d24'); }
  if (opts.cup && pose === 'walk') { R(face === 'left' || face === 'right' ? 4 : 5, -10 + dy, 3, 3, '#ffffff'); }
  g.restore();
}

const avatarCache = new Map();
function avatar(id, opts = {}) {
  const key = id + JSON.stringify(opts);
  if (avatarCache.has(key)) return avatarCache.get(key);
  const c = document.createElement('canvas');
  c.width = 16; c.height = 28;
  drawPerson(c.getContext('2d'), 8, 27, lookFor(id), 'down', 'stand', 0, 1, { ...opts, noShadow: true });
  const url = c.toDataURL();
  avatarCache.set(key, url);
  return url;
}

// ---------- characters ----------
function tilePos(x, y) { return { x: x * T + T / 2, y: y * T + T - 2 }; }
function makeChar(key, sessionId, agentId, atDoor) {
  const sub = !!agentId;
  const start = atDoor && layout ? layout.spawn : null;
  const p = start ? tilePos(start.x, start.y) : null;
  const c = {
    key, sessionId, agentId, sub, look: lookFor(sub ? agentId : sessionId), x: p ? p.x : null, y: p ? p.y : null,
    face: 'up', pose: 'stand', path: [], place: null, slot: null, arrivedAt: 0, lastRetarget: 0, alpha: start ? 0 : 1,
    leaving: false, gone: false, seed: hash(key) % 5000, reportUntil: 0, bornAt: Date.now(), visit: null, idle: null,
  };
  chars.set(key, c);
  return c;
}
function releaseSlot(c) { if (c.slot && c.slot.taken === c.key) c.slot.taken = null; c.slot = null; }
function claimSlot(name, c, strict) {
  const list = layout.stations[name] || [];
  const cx = Math.floor((c.x ?? 0) / T), cy = Math.floor(((c.y ?? 0) - 1) / T);
  let best = null, bd = Infinity;
  for (const s of list) {
    if (s.taken && s.taken !== c.key) continue;
    const d = Math.abs(s.x - cx) + Math.abs(s.y - cy) + (hash(c.key + s.x + s.y) % 3) + (s.pri || 0) * 100;
    if (d < bd) { bd = d; best = s; }
  }
  if (!best && list.length && !strict) best = list[hash(c.key) % list.length];
  if (best) best.taken = c.key;
  return best;
}

// Where should this character be right now? Returns { place, slot?, pose?, kind?, urgent? }.
function desiredFor(c, now) {
  const s = sessions.get(c.sessionId);
  if (!s || c.leaving) return { place: 'door' };
  return c.sub ? desiredSub(c, s, now) : desiredMain(c, s, now);
}

function actionLive(a, now) { return a && (!a.done || now - (a.endedAt || 0) < LINGER_MS); }

function desiredMain(c, s, now) {
  if (s.ended || s.status === 'ended' || isHome(s)) return { place: 'door' };
  if (s.status === 'waiting') return { place: 'desk', pose: 'wave', urgent: true };
  // talking to another agent: walk over to them
  if (s.talk && now < s.talk.until) {
    if (s.talk.to) {
      const other = chars.get(s.talk.to);
      if (other && other.x !== null) return { place: 'talk:' + s.talk.to, slot: slotNextTo(other, c), pose: 'chat', with: other.key };
    }
    if (s.talk.toAgent) {
      const helper = chars.get(s.id + '/' + s.talk.toAgent);
      if (helper && helper.x !== null) return { place: 'talk:' + helper.key, slot: slotNextTo(helper, c), pose: 'chat', with: helper.key };
    }
    return { place: 'meeting', pose: 'talk' };
  }
  // someone came to talk: stay put and face them
  if (s.visitor && now < s.visitor.until) {
    const v = chars.get(s.visitor.agent ? s.visitor.from + '/' + s.visitor.agent : s.visitor.from);
    if (v && c.place && near(v, c, 2.5)) return { place: c.place, slot: c.target, pose: 'chat', with: v.key, keep: true };
  }
  if (s.status === 'working') {
    c.workedUntil = now; c.cupUntil = 0;
    const a = s.activity;
    // stay for the visit's minimum time, and for as long as the command that started it is still running (max 3 min)
    if (c.visit && (now < c.visit.until || (c.visit.toolUseId && a?.toolUseId === c.visit.toolUseId && !a.done && now - c.visit.since < 180000))) return { place: c.visit.place, kind: c.visit.kind };
    const sinceAction = a ? (a.done ? now - (a.endedAt || now) : 0) : now - (s.turnStartedAt || now);
    if (!actionLive(a, now) && sinceAction > 12000) return { place: 'board', pose: 'ponder' };
    const ph = s.phase?.kind;
    // A single command in the middle of other work (one server restart, one test run): a short trip to its
    // engine-room station and back. At most one such trip every 25 s, so the agent doesn't ping-pong.
    if (ph && ph !== 'run' && a && a.kind === 'run' && !a.done && a.toolUseId !== c.lastRunTrip && now - (c.runTripAt || 0) > 25000) {
      c.runTripAt = now; c.lastRunTrip = a.toolUseId;
      c.visit = { place: runZone(a.station), until: now + 7000, kind: 'run', toolUseId: a.toolUseId, since: now };
      return { place: c.visit.place, kind: 'run' };
    }
    if (ph === 'run') {
      const st = a && a.kind === 'run' && actionLive(a, now) ? a.station : s.phase.station;
      return { place: runZone(st), kind: 'run' };
    }
    if (ph && PHASE_ZONE[ph]) return { place: PHASE_ZONE[ph], kind: actionLive(a, now) ? a.kind : 'think' };
    // no phase yet: a single one-off action still gets a short trip
    if (a && actionLive(a, now) && a.kind === 'run') return { place: runZone(a.station), kind: 'run' };
    if (a && actionLive(a, now) && (a.kind === 'read' || a.kind === 'web')) return { place: PHASE_ZONE[a.kind], kind: a.kind };
    return { place: 'desk', kind: a && actionLive(a, now) ? a.kind : 'think' };
  }
  if (now - (s.lastEventAt || 0) < IDLE_TO_LOUNGE_MS) return { place: 'desk', kind: 'idle' };
  return idleLife(c, now);
}

function desiredSub(c, s, now) {
  const st = s.subagents?.[c.agentId];
  if (!st) return { place: 'door' };
  const parent = chars.get(s.id);
  if (st.status === 'done') {
    if (!c.reportUntil) { c.reportUntil = now + 7000; if (parent) parent.chatUntil = now + 7000, parent.chatWith = c.key; }
    if (now < c.reportUntil && parent && parent.x !== null) return { place: 'report', slot: slotNextTo(parent, c), pose: 'chat', with: parent.key };
    return { place: 'door' };
  }
  if (st.talk && now < st.talk.until && parent && parent.x !== null) return { place: 'report', slot: slotNextTo(parent, c), pose: 'chat', with: parent.key };
  if (now - c.bornAt < 6000) return { place: 'meeting', pose: 'talk' };          // being briefed
  const a = st.activity;
  if (c.visit && now < c.visit.until) return { place: c.visit.place };
  const ph = st.phase?.kind;
  if (ph === 'run' || (!ph && a?.kind === 'run' && actionLive(a, now))) {
    const station = a && a.kind === 'run' && actionLive(a, now) ? a.station : st.phase?.station;
    return { place: runZone(station), kind: 'run' };
  }
  const k = ph || (actionLive(a, now) ? a.kind : null);
  if (k === 'read') return { place: 'library', kind: 'read' };
  if (k === 'web') return { place: 'web', kind: 'web' };
  if (k === 'write') return { place: 'spare', kind: 'write' };
  return { place: 'meeting', pose: 'talk' };
}

// Idle agents have a life in the break room: coffee, the sofa, the window, a chat, pool, table tennis or the game console.
const IDLE_INFO = {
  sofa: ['🛋️', 'Relaxing on the sofa'], coffee: ['☕', 'Getting a coffee'], window: ['🪟', 'Looking out of the window'],
  chat: ['💬', 'Chatting'], pool: ['🎱', 'Playing pool'], pingpong: ['🏓', 'Playing table tennis'], gaming: ['🎮', 'Playing on the game console'],
  desk: ['✅', 'Just finished, still at the desk'], wc: ['🚻', 'In the washroom'],
};
const GAME_PLACES = new Set(['pool', 'pingpong', 'gaming']);
function idleNow(c) {
  if (!c || c.sub) return null;
  if (c.want?.place === 'desk') return 'desk';
  if (c.pose === 'chat' || c.pose === 'talk') return 'chat';
  return c.idle?.what || 'sofa';
}
function idleText(c) {
  const what = idleNow(c);
  if (!what) return '';
  const [icon, label] = IDLE_INFO[what] || IDLE_INFO.sofa;
  let partner = c.idle?.with ? chars.get(c.idle.with) : (what === 'chat' && c.chatWith ? chars.get(c.chatWith) : null);
  if (what === 'gaming') partner = playersAt('gaming').find((o) => o !== c) || null;
  const ps = partner && sessions.get(partner.sessionId);
  return icon + ' ' + label + (ps && what !== 'desk' ? ' with “' + shortText(titleOf(ps), 26) + '”' : '');
}
function freeMates(c, now) {
  return [...chars.values()].filter((o) => o !== c && !o.sub && !o.leaving && o.x !== null && !o.path.length
    && sessions.get(o.sessionId)?.status === 'idle' && o.idle && ['sofa', 'window', 'coffee'].includes(o.idle.what)
    && o.want?.place !== 'desk' && now - (o.idle.since || 0) > 4000);
}
function pickIdle(c, now) {
  if (c.idle?.what === 'coffee') c.cupUntil = now + 45000;   // walk on with the cup and drink it
  const set = (what, ms, extra = {}) => { c.idle = { what, until: now + ms, since: now, ...extra }; };
  // a task that just finished earns a coffee break (most of the time)
  const earned = c.workedUntil && c.workedUntil !== c.breakFor && now - c.workedUntil < 60000;
  if (earned) { c.breakFor = c.workedUntil; if (Math.random() < 0.7) return set('coffee', 8000 + Math.random() * 4000); }
  const mates = freeMates(c, now);
  const opts = [['sofa', 16], ['window', 6], ['coffee', 7]];
  if (mates.length) opts.push(['chat', 9]);
  if (mates.length && freeSlots('pingpong') >= 2) opts.push(['pingpong', 24]);
  if (freeSlots('pool') >= (mates.length ? 2 : 1)) opts.push(['pool', 20]);
  if (freeSlots('gaming') >= 1) opts.push(['gaming', playersAt('gaming').length ? 26 : 16]);
  if (freeSlots('washroom') >= 1) opts.push(['wc', 4]);
  let r = Math.random() * opts.reduce((n, [, w]) => n + w, 0), what = 'sofa';
  for (const [k, w] of opts) { if ((r -= w) < 0) { what = k; break; } }
  const dur = 35000 + Math.random() * 35000;
  if (what === 'pingpong' || what === 'chat' || (what === 'pool' && mates.length && Math.random() < 0.8)) {
    const m = mates[Math.floor(Math.random() * mates.length)];
    if (what === 'chat') { set('chat', 12000, { with: m.key }); m.chatWith = c.key; m.chatUntil = now + 12000; return; }
    set(what, dur, { with: m.key });
    m.idle = { what, with: c.key, until: now + dur, since: now };
    return;
  }
  if (what === 'sofa') return set('sofa', 15000 + Math.random() * 25000);
  if (what === 'window') return set('window', 12000);
  if (what === 'coffee') return set('coffee', 8000 + Math.random() * 4000);
  if (what === 'wc') return set('wc', 26000 + Math.random() * 16000);
  return set(what, dur);
}
function idleLife(c, now) {
  if (c.chatUntil && now < c.chatUntil && c.chatWith) {
    const other = chars.get(c.chatWith);
    if (other && near(other, c, 2.5)) return { place: c.place || 'lounge', slot: c.target, pose: 'chat', with: other.key, keep: true };
  }
  // a two-player game ends when the partner is called back to work
  const g = c.idle;
  if (g?.with && (g.what === 'pingpong' || g.what === 'pool')) {
    const m = chars.get(g.with);
    if (!m || m.idle?.with !== c.key || sessions.get(m.sessionId)?.status !== 'idle') { if (g.what === 'pingpong') c.idle = null; else g.with = null; }
  }
  if (!c.idle || now > c.idle.until) pickIdle(c, now);
  const i = c.idle;
  if (i.what === 'chat') {
    const m = chars.get(i.with);
    if (m && m.x !== null) return { place: 'chat:' + m.key, slot: slotNextTo(m, c), pose: 'chat', with: m.key };
    c.idle = null; return { place: 'lounge' };
  }
  if (i.what === 'coffee') return { place: 'coffee', pose: 'coffee' };
  if (i.what === 'window') return { place: 'gaze', pose: 'gaze' };
  if (GAME_PLACES.has(i.what)) return { place: i.what };
  if (i.what === 'wc') return { place: 'washroom' };
  return { place: 'lounge' };
}

const near = (a, b, tiles) => Math.hypot(a.x - b.x, a.y - b.y) < tiles * T;
const tileOf = (c) => ({ x: Math.floor(c.x / T), y: Math.floor((c.y - 1) / T) });
function slotNextTo(other, me) {
  const o = other.path.length ? other.target || tileOf(other) : tileOf(other);
  const options = [[-1, 0, 'right'], [1, 0, 'left'], [0, 1, 'up'], [0, -1, 'down'], [-1, 1, 'right'], [1, 1, 'left']];
  const mine = tileOf(me);
  let best = null, bd = Infinity;
  for (const [dx, dy, face] of options) {
    const x = o.x + dx, y = o.y + dy;
    if (isBlocked(x, y)) continue;
    const taken = [...chars.values()].some((k) => k !== me && k !== other && k.x !== null && !k.path.length && tileOf(k).x === x && tileOf(k).y === y);
    const d = Math.abs(x - mine.x) + Math.abs(y - mine.y) + (taken ? 50 : 0);
    if (d < bd) { bd = d; best = { x, y, face }; }
  }
  return best || { x: o.x, y: o.y + 1, face: 'up' };
}

function slotFor(c, want) {
  if (want.slot) return want.slot;
  const place = want.place;
  if (place === 'door') return { x: layout.spawn.x, y: layout.spawn.y, face: 'down', door: true };
  if (place === 'desk') return layout.desks.get(c.sessionId) || claimSlot('lounge', c);
  if (place === 'spare') {
    const pod = layout.podOf.get(c.sessionId);
    const sl = pod !== undefined && claimSlot('spare_' + pod, c, true);
    if (sl) return sl;
    return layout.desks.get(c.sessionId)?.near || claimSlot('meeting', c);
  }
  if (STRICT_PLACES.has(place)) {
    const sl = claimSlot(place, c, true);
    if (sl) return sl;
    c.idle = null;                          // that spot was just taken: pick something else next frame
    return claimSlot('lounge', c);
  }
  return claimSlot(place, c) || layout.desks.get(c.sessionId) || claimSlot('lounge', c);
}
const STRICT_PLACES = new Set(['pool', 'pingpong', 'gaming', 'coffee', 'washroom']);

function poseFor(c, want, slot) {
  if (want.pose) return want.pose;
  switch (want.place) {
    case 'desk': return want.kind === 'idle' ? 'sit' : want.kind === 'think' ? 'think' : want.kind === 'read' ? 'sitread' : 'type';
    case 'spare': return 'type';
    case 'library': return slot?.seat ? 'sitread' : 'read';
    case 'pool': return 'pool';
    case 'pingpong': return 'paddle';
    case 'gaming': return 'game';
    case 'board': return 'board';
    case 'web': return slot?.seat ? 'type' : 'tablet';
    case 'meeting': return slot?.seat ? 'talk' : 'chat';
    case 'lounge': return slot?.seat ? 'relax' : 'stand';
    default: return want.place.startsWith('run_') ? 'rack' : 'stand';
  }
}

function faceToward(c, other) {
  const dx = other.x - c.x, dy = other.y - c.y;
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'down' : 'up';
}

function updateChar(c, dt, now) {
  if (!layout) return;
  if (c.x === null) {
    // first appearance from the snapshot: place directly at the right spot
    let want = desiredFor(c, now);
    if (want.place === 'door' || want.slot) want = { place: 'lounge' };
    const slot = slotFor(c, want);
    const p = tilePos(slot.x, slot.y);
    c.x = p.x; c.y = p.y; c.place = want.place; c.slot = slot.taken !== undefined ? slot : null; c.target = slot;
    c.face = slot.face || 'down'; c.pose = poseFor(c, want, slot); c.arrivedAt = now;
  }
  const want = desiredFor(c, now);
  c.want = want;
  const dwellOk = now - c.arrivedAt > 1500 || want.urgent || c.path.length > 0;
  const slotMoved = want.slot && c.target && (want.slot.x !== c.target.x || want.slot.y !== c.target.y) && !want.keep;
  if ((want.place !== c.place || (slotMoved && now - c.lastRetarget > 1500)) && dwellOk && now - c.lastRetarget > 500) {
    releaseSlot(c);
    const slot = slotFor(c, want);
    if (slot) {
      if (slot.taken !== undefined) c.slot = slot;
      c.target = slot; c.place = want.place; c.lastRetarget = now;
      const tl = tileOf(c);
      c.path = findPath(tl.x, tl.y, slot.x, slot.y);
      if (!c.path) { const p = tilePos(slot.x, slot.y); c.x = p.x; c.y = p.y; c.path = []; }
    }
  }
  // movement
  if (c.path.length) {
    const next = c.path[0];
    const p = tilePos(next.x, next.y);
    const dx = p.x - c.x, dy = p.y - c.y;
    const dist = Math.hypot(dx, dy);
    const step = SPEED * dt;
    if (Math.abs(dx) > Math.abs(dy)) c.face = dx > 0 ? 'right' : 'left'; else if (dy !== 0) c.face = dy > 0 ? 'down' : 'up';
    c.pose = 'walk';
    if (dist <= step) { c.x = p.x; c.y = p.y; c.path.shift(); if (!c.path.length) c.arrivedAt = now; }
    else { c.x += (dx / dist) * step; c.y += (dy / dist) * step; }
  } else if (c.target) {
    c.face = c.target.face || c.face;
    c.pose = poseFor(c, want, c.target);
    const partner = want.with ? chars.get(want.with) : (c.chatUntil && now < c.chatUntil ? chars.get(c.chatWith) : null);
    if (partner && partner.x !== null && near(partner, c, 2.5)) {
      if (!c.target.seat) c.face = faceToward(c, partner);
      if (c.pose !== 'type' && c.pose !== 'sit' && c.pose !== 'relax') c.pose = c.target.seat ? 'talk' : 'chat';
      else if (c.chatUntil && now < c.chatUntil) c.pose = c.target.seat ? 'talk' : 'chat';
    }
    if (c.place === 'door') {
      c.alpha -= dt * 1.5; c.y += dt * 20;
      if (c.alpha <= 0) c.gone = true;
    }
  }
  // in the washroom: once at the door, the agent goes inside (fades out) until it's time to come back
  const inside = !c.sub && c.place === 'washroom' && !c.path.length && c.idle?.what === 'wc' && now - c.arrivedAt > 400;
  if (inside) c.alpha = Math.max(0, c.alpha - dt * 2.5);
  else if (c.alpha < 1 && c.place !== 'door') c.alpha = Math.min(1, c.alpha + dt * 2);
}

// ---------- A* path finding on the tile grid ----------
function findPath(sx, sy, gx, gy) {
  if (sx === gx && sy === gy) return [];
  const W = layout.W, H = layout.H;
  const idx = (x, y) => y * W + x;
  const open = [{ x: sx, y: sy, f: 0 }];
  const came = new Map();
  const gScore = new Map([[idx(sx, sy), 0]]);
  const goal = idx(gx, gy);
  let guard = 0;
  while (open.length && guard++ < 6000) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
    const cur = open.splice(bi, 1)[0];
    const ci = idx(cur.x, cur.y);
    if (ci === goal) {
      const path = [];
      let k = ci;
      while (k !== idx(sx, sy)) { path.unshift({ x: k % W, y: Math.floor(k / W) }); k = came.get(k); }
      return path;
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cur.x + dx, ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const ni = idx(nx, ny);
      if (ni !== goal && isBlocked(nx, ny)) continue;
      const g = gScore.get(ci) + 1;
      if (g < (gScore.get(ni) ?? Infinity)) {
        gScore.set(ni, g); came.set(ni, ci);
        open.push({ x: nx, y: ny, f: g + Math.abs(nx - gx) + Math.abs(ny - gy) });
      }
    }
  }
  return null;
}

// ---------- syncing characters with sessions ----------
function syncChars(fromSnapshot) {
  for (const s of sessions.values()) {
    if (!chars.has(s.id) && !isHome(s)) makeChar(s.id, s.id, null, !fromSnapshot && snapshotDone);
    for (const st of Object.values(s.subagents || {})) {
      const key = s.id + '/' + st.id;
      if (!chars.has(key)) makeChar(key, s.id, st.id, true);
    }
  }
  for (const c of chars.values()) {
    const s = sessions.get(c.sessionId);
    if (!s || (c.sub && !s.subagents?.[c.agentId])) c.leaving = true;
  }
}

// ---------- effects (floating text) ----------
function addEffect(c, text, color) { effects.push({ key: c.key, text, color, born: performance.now() }); }
function effectsFromTimeline(s, prevSeq) {
  const now = Date.now();
  for (const e of s.timeline || []) {
    if (e.seq <= prevSeq) continue;
    const c = chars.get(e.agent ? s.id + '/' + e.agent : s.id);
    if (!c) continue;
    // short trips for one-off events
    if (e.kind === 'plan') c.visit = { place: 'board', until: now + VISIT_MS.board, kind: 'plan' };
    if (e.kind === 'delegate' && !e.agent && /^Briefing/.test(e.label)) c.visit = { place: 'meeting', until: now + VISIT_MS.meeting, kind: 'delegate' };
    if (e.kind === 'delegate' && e.agent && /Helper started/.test(e.label)) {
      const parent = chars.get(s.id);
      if (parent) parent.visit = { place: 'meeting', until: now + VISIT_MS.meeting, kind: 'delegate' };
    }
    if (e.kind === 'write') addEffect(c, '✎ ' + shortText(e.label.replace(/^(Editing|Writing) /, ''), 22), '#9ecbff');
    else if (e.kind === 'error') addEffect(c, '✗ failed', '#ff7b7b');
    else if (e.kind === 'prompt') addEffect(c, '📨 new task', '#ffe08a');
    else if (e.kind === 'done' && !e.agent) addEffect(c, '✓ done', '#7ef0a8');
    else if (e.kind === 'delegate' && /Helper started/.test(e.label)) addEffect(c, '+ helper', '#e0b8ff');
  }
}

// ---------- server connection ----------
let es;
function connect() {
  es = new EventSource('/events');
  es.addEventListener('snapshot', (m) => {
    const data = JSON.parse(m.data);
    sessions.clear();
    for (const s of data.sessions) upsert(s, true);
    if (!snapshotDone) setTimeout(() => { if (!cam.userMoved && !selectedId) homeView(true); }, 400);
    snapshotDone = true;
    document.getElementById('conn').hidden = true;
    scheduleRender();
  });
  es.addEventListener('session', (m) => { upsert(JSON.parse(m.data), false); scheduleRender(); });
  es.addEventListener('remove', (m) => {
    const { id } = JSON.parse(m.data);
    sessions.delete(id);
    for (const c of chars.values()) if (c.sessionId === id) c.leaving = true;
    if (selectedId === id) selectedId = null;
    scheduleRender();
  });
  es.onerror = () => { document.getElementById('conn').hidden = false; };
}
function upsert(s, fromSnapshot) {
  const prev = sessions.get(s.id);
  sessions.set(s.id, s);
  if (!projectOrder.includes(s.project || 'other')) projectOrder.push(s.project || 'other');
  if (!memberOrder.includes(s.id)) memberOrder.push(s.id);
  const maxSeq = Math.max(0, ...(s.timeline || []).map((e) => e.seq));
  if (!fromSnapshot && lastSeq.has(s.id)) effectsFromTimeline(s, lastSeq.get(s.id));
  lastSeq.set(s.id, maxSeq);
  if (sound && s.status === 'waiting' && prev && prev.status !== 'waiting') beep();
  if (sound && s.doneAt && prev && prev.doneAt !== s.doneAt && hasNewReply(s)) chime();
  ensureLayout();
  syncChars(fromSnapshot);
}

// ---------- camera ----------
function viewH() { return canvas.clientHeight - TOP - 6; }
function zoomFor(rw, rh) { return Math.max(0.8, Math.min(canvas.clientWidth / rw, viewH() / rh) * 0.96); }
function camFor(wx, wy, zoom) { return { x: wx - canvas.clientWidth / 2 / zoom, y: wy - (TOP + (canvas.clientHeight - TOP) / 2) / zoom }; }
function fit(animate) {
  if (!layout) return;
  follow = false; cam.userMoved = false;
  const z = zoomFor(layout.W * T + 16, layout.H * T + 16), cx = layout.W * T / 2, cy = layout.H * T / 2;
  if (animate) { cam.goal = { x: cx, y: cy, zoom: z }; return; }
  cam.zoom = z; Object.assign(cam, camFor(cx, cy, z)); cam.goal = null;
}
// The office opens close up, at a comfortable size; drag, the arrow keys or the mini map move around.
function comfyZoom() { return Math.max(2.2, Math.min(4, canvas.clientWidth / (25 * T))); }
function homeView(animate) {
  if (!layout) return;
  follow = false; cam.userMoved = false;
  // open where most of the agents are: the work floor or the break room
  const placed = [...chars.values()].filter((c) => !c.sub && c.x !== null && !c.leaving);
  const inBreak = placed.filter((c) => c.y > layout.WY * T), onFloor = placed.filter((c) => c.y <= layout.WY * T);
  const group = inBreak.length > onFloor.length ? inBreak : onFloor;
  let px = 24 * T, py = 11 * T;
  if (group.length) { px = group.reduce((n, c) => n + c.x, 0) / group.length; py = group.reduce((n, c) => n + c.y, 0) / group.length - 10; }
  const z = comfyZoom(), c = clampCenter(px, py, z);
  if (animate) { cam.goal = { x: c.x, y: c.y, zoom: z }; return; }
  cam.zoom = z; Object.assign(cam, camFor(c.x, c.y, z)); cam.goal = null;
}
function zoomZone(name) {
  const z = layout?.zones[name];
  if (!z) return;
  follow = false; cam.userMoved = true;
  const zoom = Math.max(1.9, zoomFor(z.w * T, z.h * T));
  const c = clampCenter((z.x + z.w / 2) * T, (z.y + z.h / 2) * T, zoom);
  cam.goal = { x: c.x, y: c.y, zoom };
}
function clampCam() {
  if (!layout) return;
  const c = clampCenter(cam.x + canvas.clientWidth / 2 / cam.zoom, cam.y + (TOP + (canvas.clientHeight - TOP) / 2) / cam.zoom, cam.zoom);
  Object.assign(cam, camFor(c.x, c.y, cam.zoom));
}
function clampCenter(x, y, zoom) {
  if (!layout) return { x, y };
  const vw = canvas.clientWidth / zoom, vh = viewH() / zoom, bw = layout.W * T, bh = layout.H * T;
  return {
    x: vw >= bw ? bw / 2 : Math.min(bw - vw / 2 + 8, Math.max(vw / 2 - 8, x)),
    y: vh >= bh ? bh / 2 : Math.min(bh - vh / 2 + 8, Math.max(vh / 2 - 8, y)),
  };
}
function centerOn(wx, wy) { const c = clampCenter(wx, wy, cam.zoom); cam.goal = { x: c.x, y: c.y, zoom: null }; }
const toScreen = (wx, wy) => [(wx - cam.x) * cam.zoom, (wy - cam.y) * cam.zoom];
const toWorld = (sx, sy) => [sx / cam.zoom + cam.x, sy / cam.zoom + cam.y];

// ---------- main loop ----------
let lastFrame = performance.now();
function frame(nowPerf) {
  const dt = Math.min(0.05, (nowPerf - lastFrame) / 1000);
  lastFrame = nowPerf;
  const now = Date.now();
  for (const c of chars.values()) updateChar(c, dt, now);
  for (const [k, c] of chars) if (c.gone) { releaseSlot(c); chars.delete(k); }
  if (follow && selectedId && chars.get(selectedId)) { const c = chars.get(selectedId); centerOn(c.x, c.y - 10); }
  updateGames(dt, now);
  updateCat(dt, now);
  if (cam.goal) {
    const k = Math.min(1, dt * 5);
    if (cam.goal.zoom) cam.zoom += (cam.goal.zoom - cam.zoom) * k;
    const tg = camFor(cam.goal.x, cam.goal.y, cam.zoom);
    cam.x += (tg.x - cam.x) * k; cam.y += (tg.y - cam.y) * k;
    if (!follow && Math.abs(tg.x - cam.x) < 0.5 && Math.abs(tg.y - cam.y) < 0.5 && (!cam.goal.zoom || Math.abs(cam.goal.zoom - cam.zoom) < 0.01)) cam.goal = null;
  }
  draw(nowPerf);
  requestAnimationFrame(frame);
}

function draw(t) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const bg = ctx.createRadialGradient(canvas.width / 2, canvas.height * 0.45, 0, canvas.width / 2, canvas.height * 0.45, Math.max(canvas.width, canvas.height) * 0.75);
  bg.addColorStop(0, '#1c1928'); bg.addColorStop(1, '#0c0b11');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!layout) return;
  ctx.imageSmoothingEnabled = false;
  ctx.setTransform(dpr * cam.zoom, 0, 0, dpr * cam.zoom, -cam.x * cam.zoom * dpr, -cam.y * cam.zoom * dpr);
  ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.fillRect(-4, 2, layout.W * T + 8, layout.H * T + 8);
  ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(2, 6, layout.W * T, layout.H * T);
  ctx.drawImage(layout.static, 0, 0);

  // waiting rings under characters
  const now = Date.now();
  for (const c of chars.values()) {
    if (c.sub || c.x === null) continue;
    const s = sessions.get(c.sessionId);
    if (s?.status === 'waiting') {
      const r = 9 + Math.sin(t / 200) * 2;
      ctx.strokeStyle = 'rgba(255,90,90,.85)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.ellipse(c.x, c.y - 1, r, r / 2.6, 0, 0, Math.PI * 2); ctx.stroke();
    }
    if (hasNewReply(s) && c.alpha > 0.3) {
      const k = (t / 1500) % 1;
      ctx.strokeStyle = `rgba(255,255,255,${0.55 * (1 - k)})`; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(c.x, c.y - 1, 6 + k * 6, (6 + k * 6) / 2.6, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,.55)';
      ctx.beginPath(); ctx.ellipse(c.x, c.y - 1, 7, 7 / 2.6, 0, 0, Math.PI * 2); ctx.stroke();
    }
    if (c.sessionId === spotId && c.sessionId !== selectedId) {
      const r = 10 + Math.sin(t / 160) * 1.5;
      ctx.fillStyle = 'rgba(139,123,255,.22)'; ctx.beginPath(); ctx.ellipse(c.x, c.y - 1, r, r / 2.6, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(139,123,255,.95)'; ctx.lineWidth = 1.2; ctx.stroke();
    }
    if (c.sessionId === selectedId) {
      ctx.strokeStyle = 'rgba(165,139,255,.9)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(c.x, c.y - 1, 8, 3, 0, 0, Math.PI * 2); ctx.stroke();
    }
  }

  const list = layout.items.map((it) => ({ base: it.base, draw: () => drawItem(it, t) }));
  for (const c of chars.values()) {
    if (c.x === null) continue;
    list.push({
      base: c.y + (c.pose === 'walk' ? 0 : 0), draw: () => {
        ctx.globalAlpha = Math.max(0, c.alpha);
        const opts = { seed: c.seed, cup: !c.sub && c.cupUntil > Date.now(), act: c.act };
        if (c.sub) { const st = sessions.get(c.sessionId)?.subagents?.[c.agentId]; opts.cap = SUB_CAP[st?.type] || '#e0913a'; opts.vest = '#f2f2f2'; }
        drawPerson(ctx, Math.round(c.x), Math.round(c.y), c.look, c.face, c.pose, t + c.seed, c.sub ? 0.8 : 1, opts);
        ctx.globalAlpha = 1;
      },
    });
  }
  if (cat.x !== null) list.push({ base: cat.y, draw: () => drawCat(t) });
  list.sort((a, b) => a.base - b.base);
  // Furniture and people go on their own layer; a dark copy of it, shifted one pixel each way, sits
  // underneath, so every object gets a crisp dark outline against the floor.
  const ow = layout.W * T, oh = layout.H * T;
  if (!layout.obj) {
    const mk = () => { const cv = document.createElement('canvas'); cv.width = ow; cv.height = oh; return cv; };
    layout.obj = mk(); layout.sil = mk();
  }
  const main = ctx;
  ctx = layout.obj.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, ow, oh); ctx.imageSmoothingEnabled = false;
  try { for (const d of list) d.draw(); } finally { ctx = main; }
  const sx = layout.sil.getContext('2d');
  sx.globalCompositeOperation = 'source-over'; sx.clearRect(0, 0, ow, oh); sx.drawImage(layout.obj, 0, 0);
  sx.globalCompositeOperation = 'source-in'; sx.fillStyle = '#120d18'; sx.fillRect(0, 0, ow, oh);
  sx.globalCompositeOperation = 'source-over';
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) ctx.drawImage(layout.sil, dx, dy);
  ctx.drawImage(layout.obj, 0, 0);

  drawLighting(t);

  // ---- screen-space text ----
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.45, w / 2, h / 2, Math.max(w, h) * 0.8);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.35)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h);
  ctx.textBaseline = 'middle';
  if (cam.zoom >= 1.1) {
    const fs = Math.round(Math.max(9, Math.min(12, 3 + cam.zoom * 2.4)));
    for (const sg of layout.signs) { const [sx, sy] = toScreen(sg.x * T, sg.y * T); plaque(sx, sy, sg.icon, sg.text, fs, false); }
    for (const p of layout.pods) {
      if (!p.project) continue;
      const [sx, sy] = toScreen((p.x + 3.5) * T, p.y * T + 12);
      plaque(sx, sy, '📁', p.project, fs + 1, true, p.rug);
    }
  }
  // name tags and bubbles: the hovered/selected agent first, then top to bottom, so the order is stable
  labelBoxes.length = 0; tagHits.length = 0;
  const tagOrder = [...chars.values()].filter((c) => c.x !== null && c.alpha > 0.05).sort((a, b) => {
    const fa = a.key === hoverKey || a.sessionId === selectedId, fb = b.key === hoverKey || b.sessionId === selectedId;
    return fa !== fb ? (fa ? -1 : 1) : (a.y - b.y) || (a.x - b.x) || (a.key < b.key ? -1 : 1);
  });
  for (const c of tagOrder) {
    const s = sessions.get(c.sessionId);
    if (!s) continue;
    const st = c.sub ? s.subagents?.[c.agentId] : null;
    const scale = c.sub ? 0.8 : 1;
    const [hx, hy] = toScreen(c.x, c.y - 27 * scale);
    const [fx, fy] = toScreen(c.x, c.y + 3);
    const focus = c.key === hoverKey || c.sessionId === selectedId;
    const baseA = Math.max(0, Math.min(1, c.alpha));
    const fresh = !c.sub && hasNewReply(s);
    const solid = focus || c.sessionId === spotId || s.status === 'waiting' || fresh;
    c.tagA = (c.tagA ?? 0.42) + ((solid ? 1 : 0.42) - (c.tagA ?? 0.42)) * 0.25;
    if (labelMode !== 'off' && !c.sub) {
      ctx.globalAlpha = baseA * c.tagA;
      const acct = multiAccount() ? (s.account || 'a').toUpperCase() : null;
      if (focus) nameCard(fx, fy + 6, titleOf(s), s.project, acct, c.key, s.status === 'waiting');
      else tag(fx, fy + 6, shortText(titleOf(s), 26), s.status === 'waiting' ? '#5a2030' : 'rgba(20,18,28,.85)', '#ece8f6', 11, acct, c.key);
    }
    ctx.globalAlpha = baseA;
    let text = null, bg = '#f4f1ff', fg = '#1d1a26';
    if (!c.sub && s.status === 'waiting') {
      text = '❗ Needs you' + (labelMode === 'all' ? ': ' + shortText(s.waitingFor || '', 40) : ''); bg = '#ff6b6b'; fg = '#fff';
    } else {
      const nowD = Date.now();
      const full = labelMode === 'all';   // on hover the details go in the tooltip; the bubble stays an icon
      const a = c.sub ? st?.activity : s.activity;
      const live = actionLive(a, nowD);
      const say = !c.sub && s.say && nowD - s.say.ts < 6000 ? s.say.text : null;
      if (c.sub && st?.status === 'done') text = '📝 reporting back';
      else if (c.pose === 'chat' || c.pose === 'talk') text = full ? '💬 ' + chatLabel(c) : '💬';
      else if (say) text = '🗨️ ' + shortText(say, full ? 70 : 34);
      else if (live && (s.status === 'working' || c.sub)) {
        const icon = a.kind === 'run' ? (RUN_STATION[a.station]?.icon || '⌨️') : (KIND[a.kind]?.icon || '•');
        text = full ? icon + ' ' + shortText(a.label, 44) : icon;
      } else if (c.pose === 'ponder') text = full ? '🤔 thinking it through' : '🤔';
      else if (!c.sub && s.status === 'working') text = full ? '💭 thinking' : '💭';
      else if (!c.sub && s.status === 'idle') { const it = idleText(c); text = full ? it + ' · ' + ago(s.lastEventAt) : it.split(' ')[0]; bg = '#e6e1f5'; }
      if (c.sub && full && st) text = (text ? text + '  ' : '') + '· ' + shortText(st.description || st.type, 30);
    }
    if (fresh && !focus && labelMode !== 'all') text = null;   // the tick replaces the bubble, so nothing competes with it
    if (text) bubble(hx, hy - 4 + (s.status === 'waiting' && !c.sub ? Math.sin(t / 180) * 2 : 0), text, bg, fg);
    if (fresh && c.alpha > 0.3) {
      // minimal but easy to spot: a black dot with a white tick and a thin white ring, floating gently
      // above the head (it replaces the activity bubble), with a soft ripple
      const bob = Math.sin(t / 420) * 2;
      const [bx, by0] = toScreen(c.x, c.y - 27);
      const by = (text ? by0 - 34 : by0 - 12) + bob;
      const r = 8, pulse = (t / 1500) % 1;
      ctx.globalAlpha = baseA * (1 - pulse) * 0.5;
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(bx, by, r + 2 + pulse * 9, 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = baseA;
      ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.beginPath(); ctx.arc(bx + 1, by + 2, r + 1.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(bx, by, r + 1.6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#16121c'; ctx.beginPath(); ctx.arc(bx, by, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(bx - 3.6, by + 0.3); ctx.lineTo(bx - 1, by + 3); ctx.lineTo(bx + 3.8, by - 2.6); ctx.stroke();
      ctx.lineCap = 'butt';
    }
    if (c.sessionId === spotId && !c.sub) {
      const ay = hy - (text ? 30 : 10) + Math.sin(t / 150) * 3;
      ctx.fillStyle = '#8b7bff'; ctx.beginPath(); ctx.moveTo(hx - 7, ay - 8); ctx.lineTo(hx + 7, ay - 8); ctx.lineTo(hx, ay); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  // floating effects
  const nowP = performance.now();
  ctx.font = '600 12px ui-sans-serif, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  for (let i = effects.length - 1; i >= 0; i--) {
    const e = effects[i];
    const age = (nowP - e.born) / 1000;
    const c = e.key === 'cat' ? cat : chars.get(e.key);
    if (age > 2.4 || !c || c.x === null) { effects.splice(i, 1); continue; }
    const [sx, sy] = toScreen(c.x, c.y - 30);
    ctx.globalAlpha = Math.max(0, 1 - age / 2.4);
    ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillText(e.text, sx + 1, sy - age * 28 - 18 + 1);
    ctx.fillStyle = e.color; ctx.fillText(e.text, sx, sy - age * 28 - 18);
    ctx.globalAlpha = 1;
  }
  if (cat.state === 'sleep' && cat.x !== null && cam.zoom >= 1.6) {
    const ph = (t / 1800) % 1, [zx, zy] = toScreen(cat.x + 4, cat.y - 9);
    ctx.globalAlpha = 1 - ph; ctx.fillStyle = '#e6e1f5'; ctx.font = `700 ${Math.round(8 + cam.zoom)}px ui-sans-serif, sans-serif`;
    ctx.textAlign = 'center'; ctx.fillText('z', zx + ph * 8, zy - ph * 14); ctx.globalAlpha = 1;
  }
  if (hoverKey && !tooltip.hidden) placeTooltip(chars.get(hoverKey));
  drawMini(t);
}

// ---------- mini map (bottom right): the whole building, agents as dots, and what you are looking at ----------
const MINI_W = 150;
function miniRect() {
  if (!layout) return null;
  const sc = MINI_W / (layout.W * T), h = layout.H * T * sc;
  return { x: canvas.clientWidth - MINI_W - 16, y: canvas.clientHeight - h - 16, w: MINI_W, h, sc };
}
function miniVisible() {
  if (!layout) return false;
  return canvas.clientWidth / cam.zoom < layout.W * T * 0.97 || viewH() / cam.zoom < layout.H * T * 0.97;
}
function miniHit(e) {
  const m = miniRect(); if (!m || !miniVisible()) return false;
  const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  return x >= m.x - 6 && x <= m.x + m.w + 6 && y >= m.y - 6 && y <= m.y + m.h + 6;
}
function miniJump(e) {
  const m = miniRect(); if (!m) return;
  const r = canvas.getBoundingClientRect();
  const wx = (e.clientX - r.left - m.x) / m.sc, wy = (e.clientY - r.top - m.y) / m.sc;
  follow = false; cam.userMoved = true;
  const c = clampCenter(wx, wy, cam.zoom);
  Object.assign(cam, camFor(c.x, c.y, cam.zoom)); cam.goal = null;
}
function drawMini(t) {
  if (!miniVisible()) return;
  const m = miniRect();
  ctx.fillStyle = 'rgba(14,12,22,.88)'; roundRect(m.x - 6, m.y - 6, m.w + 12, m.h + 12, 10); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.12)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(layout.static, m.x, m.y, m.w, m.h);
  ctx.imageSmoothingEnabled = false;
  for (const c of chars.values()) {
    if (c.x === null || c.alpha < 0.2) continue;
    const s = sessions.get(c.sessionId);
    const col = s?.status === 'waiting' ? '#ff6b6b' : s?.status === 'working' ? '#5fe0a0' : hasNewReply(s) ? '#ffffff' : '#cdbfa6';
    const r = c.sub ? 1.6 : 2.6;
    const x = m.x + c.x * m.sc, y = m.y + (c.y - 6) * m.sc;
    if (s?.status === 'waiting') { ctx.fillStyle = 'rgba(255,107,107,.35)'; ctx.beginPath(); ctx.arc(x, y, 5 + Math.sin(t / 200) * 1.5, 0, 7); ctx.fill(); }
    ctx.fillStyle = '#120d18'; ctx.beginPath(); ctx.arc(x, y, r + 1, 0, 7); ctx.fill();
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
  }
  const vx = m.x + cam.x * m.sc, vy = m.y + (cam.y + TOP / cam.zoom) * m.sc;
  const vw = canvas.clientWidth / cam.zoom * m.sc, vh = viewH() / cam.zoom * m.sc;
  ctx.save(); ctx.beginPath(); ctx.rect(m.x, m.y, m.w, m.h); ctx.clip();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.strokeRect(vx, vy, vw, vh);
  ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.fillRect(vx, vy, vw, vh);
  ctx.restore();
}

function chatLabel(c) {
  const other = c.want?.with ? chars.get(c.want.with) : c.chatWith ? chars.get(c.chatWith) : null;
  if (!other) return 'talking';
  const os = sessions.get(other.sessionId);
  if (other.sub) return 'with helper ' + (os?.subagents?.[other.agentId]?.type || '');
  return 'with “' + shortText(os ? titleOf(os) : 'agent', 24) + '”';
}
function roundRect(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); }
// Screen boxes already used by tags and bubbles this frame. A new one that would overlap moves
// (tags down, bubbles up) until it is clear, so agents standing together stay readable.
const labelBoxes = [];
function freeY(x, y, w, h, step) {
  const hits = (yy) => labelBoxes.some((b) => x - w / 2 < b.x + b.w && x + w / 2 > b.x && yy < b.y + b.h && yy + h > b.y);
  let top = y, n = 0;
  while (hits(top) && n++ < 8) top += step;
  labelBoxes.push({ x: x - w / 2, y: top, w, h });
  return top;
}
// A small sign: room names on walls and floors, project names over the desk pods.
function plaque(x, y, icon, text, size, strong, color) {
  ctx.font = `${strong ? 700 : 600} ${size}px ui-sans-serif, -apple-system, sans-serif`;
  const label = (icon ? icon + ' ' : '') + text;
  const w = ctx.measureText(label).width + 12, h = size + 7;
  ctx.fillStyle = strong ? 'rgba(14,12,22,.82)' : 'rgba(14,12,22,.6)';
  roundRect(x - w / 2, y - h / 2, w, h, h / 2); ctx.fill();
  if (color) { ctx.fillStyle = shade(color, 40); roundRect(x - w / 2, y - h / 2, 3, h, 1.5); ctx.fill(); }
  ctx.fillStyle = strong ? '#f2eefc' : 'rgba(236,232,246,.82)';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(label, x, y + 0.5);
}
function bubble(x, y, text, bg, fg) {
  ctx.font = '600 11px ui-sans-serif, -apple-system, sans-serif';
  const w = ctx.measureText(text).width + 12, h = 18;
  const ax = x;                         // the bubble's tail still points at the agent
  x = keepInView(x, w);
  y = freeY(x, y - h, w, h + 4, -(h + 3)) + h;
  ctx.fillStyle = bg; roundRect(x - w / 2, y - h, w, h, 6); ctx.fill();
  const tx = Math.max(x - w / 2 + 8, Math.min(x + w / 2 - 8, ax));
  ctx.beginPath(); ctx.moveTo(tx - 4, y - 1); ctx.lineTo(tx + 4, y - 1); ctx.lineTo(tx, y + 4); ctx.fill();
  ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.fillText(text, x, y - h / 2);
}
// The hovered or selected agent's label: the chat title, bold, with its project folder underneath.
function nameCard(x, y, title, project, badge, key, waiting) {
  const t = shortText(title, 40), p = '📁 ' + shortText(project || '', 36);
  ctx.font = '700 14px ui-sans-serif, -apple-system, sans-serif';
  const tw = ctx.measureText(t).width;
  ctx.font = '600 12px ui-sans-serif, -apple-system, sans-serif';
  const pw = ctx.measureText(p).width;
  const bw = badge ? 18 : 0;
  const w = Math.max(tw + bw, pw) + 20, h = 40;
  x = keepInView(x, w);
  const top = freeY(x, y - 8, w, h, h + 2);
  ctx.globalAlpha = Math.max(ctx.globalAlpha, 0.98);
  ctx.fillStyle = 'rgba(0,0,0,.35)'; roundRect(x - w / 2 + 1, top + 2, w, h, 8); ctx.fill();
  ctx.fillStyle = waiting ? '#5a2030' : '#1b1826'; roundRect(x - w / 2, top, w, h, 8); ctx.fill();
  ctx.strokeStyle = waiting ? '#ff8a8a' : 'rgba(255,255,255,.22)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  let tx = x - w / 2 + 9;
  if (badge) {
    ctx.fillStyle = badge === 'A' ? '#4f7bd9' : '#8e6bd9'; roundRect(tx, top + 7, 14, 14, 3); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = '700 9.5px ui-sans-serif, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(badge, tx + 7, top + 14.5);
    ctx.textAlign = 'left'; tx += bw;
  }
  ctx.fillStyle = '#ffffff'; ctx.font = '700 14px ui-sans-serif, -apple-system, sans-serif'; ctx.fillText(t, tx, top + 14);
  ctx.fillStyle = '#d6d0ea'; ctx.font = '600 12px ui-sans-serif, -apple-system, sans-serif'; ctx.fillText(p, x - w / 2 + 9, top + 30);
  ctx.textAlign = 'center';
  if (key) tagHits.push({ key, x: x - w / 2, y: top, w, h });
}
// Labels near the edge of the view slide inward so they're never cut off.
function keepInView(x, w) { const cw = canvas.clientWidth; return Math.max(w / 2 + 6, Math.min(cw - w / 2 - 6, x)); }
const tagHits = [];   // where each name tag was drawn this frame, so hovering a tag works too
function tag(x, y, text, bg, fg, size, badge, key) {
  ctx.font = `500 ${size}px ui-sans-serif, -apple-system, sans-serif`;
  const bw = badge ? 14 : 0;
  const w = ctx.measureText(text).width + 10 + bw, h = 15;
  x = keepInView(x, w);
  y = freeY(x, y - h / 2, w, h, h + 2) + h / 2;
  if (key) tagHits.push({ key, x: x - w / 2, y: y - h / 2, w, h });
  ctx.fillStyle = bg; roundRect(x - w / 2, y - h / 2, w, h, 4); ctx.fill();
  if (badge) {
    ctx.fillStyle = badge === 'A' ? '#4f7bd9' : '#8e6bd9';
    roundRect(x - w / 2 + 2, y - h / 2 + 2, 11, h - 4, 3); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = `700 9px ui-sans-serif, sans-serif`; ctx.textAlign = 'center';
    ctx.fillText(badge, x - w / 2 + 7.5, y + 0.5);
    ctx.font = `500 ${size}px ui-sans-serif, -apple-system, sans-serif`;
  }
  ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.fillText(text, x + bw / 2, y + 0.5);
}

// ---------- input ----------
let drag = null;
canvas.addEventListener('mousedown', (e) => {
  if (miniHit(e)) { miniDrag = true; miniJump(e); return; }
  drag = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false };
});
let miniDrag = false;
window.addEventListener('mouseup', () => { miniDrag = false; });
window.addEventListener('mousemove', (e) => { if (miniDrag) miniJump(e); });
window.addEventListener('mouseup', (e) => {
  if (drag && !drag.moved) {
    const c = hit(e);
    if (c) select(c.sessionId, false);
    else if (catHit(e)) { addEffect(cat, '♥ mrrp', '#ffb3c8'); if (cat.state === 'sleep') { cat.state = 'sit'; cat.until = Date.now() + 6000; } }
    else if (selectedId) { selectedId = null; follow = false; renderPanel(); }   // clicking empty space closes the agent's details
  }
  drag = null; canvas.classList.remove('dragging');
});
window.addEventListener('mousemove', (e) => {
  if (drag) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) { drag.moved = true; canvas.classList.add('dragging'); follow = false; cam.goal = null; cam.userMoved = true; }
    if (drag.moved) { cam.x = drag.cx - dx / cam.zoom; cam.y = drag.cy - dy / cam.zoom; clampCam(); }
    return;
  }
  if (e.target !== canvas) { hoverKey = null; tooltip.hidden = true; return; }
  if (miniHit(e)) { hoverKey = null; tooltip.hidden = true; canvas.style.cursor = 'pointer'; return; }
  const c = hit(e);
  hoverKey = c ? c.key : null;
  const onCat = !c && catHit(e);
  canvas.style.cursor = c || onCat ? 'pointer' : '';
  if (onCat) {
    const what = { sleep: 'napping', sit: cat.friend ? 'keeping someone company' : 'sitting', walk: 'wandering about' }[cat.state];
    tooltip.innerHTML = `<b>🐈 Miso, the office cat</b><div class="muted">${what}</div>`;
    tooltip.hidden = false;
    const rect = canvas.getBoundingClientRect();
    tooltip.style.left = Math.min(rect.width - 310, e.clientX - rect.left + 14) + 'px'; tooltip.style.top = (e.clientY - rect.top + 14) + 'px';
  } else showTooltip(c, e);
});
canvas.addEventListener('dblclick', (e) => { const c = hit(e); if (c) { select(c.sessionId, true); follow = true; } });
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const [wx, wy] = toWorld(e.clientX - rect.left, e.clientY - rect.top);
  cam.zoom = Math.max(0.8, Math.min(8, cam.zoom * Math.exp(-e.deltaY * 0.0015)));
  cam.x = wx - (e.clientX - rect.left) / cam.zoom; cam.y = wy - (e.clientY - rect.top) / cam.zoom;
  cam.goal = null; cam.userMoved = true; clampCam();
}, { passive: false });
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.key === 'f' || e.key === 'F') fit(true);
  if (e.key === 'k' || e.key === 'K') toggleKey();
  if (e.key === 'b' || e.key === 'B') zoomZone('break');
  if (e.key === 'l' || e.key === 'L') cycleLabels();
  if (e.key === 'Escape') { selectedId = null; follow = false; scheduleRender(); }
  if (e.key === 'h' || e.key === 'H') homeView(true);
  const pan = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (pan) {
    e.preventDefault(); follow = false; cam.userMoved = true;
    const c = clampCenter(cam.x + canvas.clientWidth / 2 / cam.zoom + pan[0] * 6 * T, cam.y + (TOP + (canvas.clientHeight - TOP) / 2) / cam.zoom + pan[1] * 5 * T, cam.zoom);
    cam.goal = { x: c.x, y: c.y, zoom: null };
  }
});
window.addEventListener('resize', () => { if (!selectedId && !cam.userMoved) homeView(); else clampCam(); });

function hit(e) {
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
  const [wx, wy] = toWorld(sx, sy);
  let best = null;
  for (const b of tagHits) if (sx >= b.x && sx <= b.x + b.w && sy >= b.y && sy <= b.y + b.h && chars.get(b.key)) return chars.get(b.key);
  for (const c of chars.values()) {
    if (c.x === null || c.alpha < 0.3) continue;
    const s = c.sub ? 0.8 : 1;
    if (wx >= c.x - 7 * s && wx <= c.x + 7 * s && wy >= c.y - 26 * s && wy <= c.y + 2) {
      if (!best || c.y > best.y) best = c;
    }
  }
  return best;
}
function showTooltip(c, e) {
  if (!c) { tooltip.hidden = true; return; }
  const s = sessions.get(c.sessionId);
  if (!s) { tooltip.hidden = true; return; }
  let html;
  if (c.sub) {
    const st = s.subagents?.[c.agentId];
    html = `<b>Helper: ${esc(st?.type || 'agent')}</b><div>${esc(st?.description || '')}</div><div class="muted">Working for “${esc(titleOf(s))}”</div>`
      + (st?.activity ? `<div style="margin-top:4px">${esc(KIND[st.activity.kind]?.icon || '')} ${esc(st.activity.label)}</div>` : '');
  } else {
    html = `<div class="tt-title">${esc(titleOf(s))}</div>`
      + `<div class="tt-where"><span class="tt-folder">📁 ${esc(s.project)}</span>${acctBadge(s)}${whereOf(s) ? `<span class="muted">${whereOf(s)}</span>` : ''}</div>`
      + `<div class="tt-doing">${esc(stepText(s))}</div><div class="tt-hint">Click for details · double-click to follow</div>`;
  }
  if (tooltip.innerHTML !== html) tooltip.innerHTML = html;
  tooltip.hidden = false;
  placeTooltip(c);
}
// Put the tooltip beside the agent (above-right of its head), never over its name label below the feet.
// Falls back to the left, or below the label, when there's no room. Called every frame while hovering.
function placeTooltip(c) {
  if (tooltip.hidden || !c || c.x === null) return;
  const w = tooltip.offsetWidth, h = tooltip.offsetHeight, cw = canvas.clientWidth, ch = canvas.clientHeight;
  const [sx, headY] = toScreen(c.x, c.y - 26);
  const [, feetY] = toScreen(c.x, c.y + 3);
  const gap = Math.max(14, cam.zoom * 7);
  let left = sx + gap, top = headY - h + 6;
  if (left + w > cw - 8) left = sx - gap - w;                 // no room on the right: go left
  if (top < TOP + 4) top = feetY + 52;                        // no room above: go below the name label
  if (top + h > ch - 8) top = Math.max(TOP + 4, ch - 8 - h);
  tooltip.style.left = Math.max(8, left) + 'px';
  tooltip.style.top = top + 'px';
}
// ---------- new replies: an agent finished and you haven't looked yet ----------
const SEEN_KEY = 'agentOffice.seenReplies';
const seenReplies = (() => { try { return JSON.parse(localStorage.getItem(SEEN_KEY)) || {}; } catch { return {}; } })();
function saveSeen() {
  const cut = Date.now() - 3 * 86400000;
  for (const [k, v] of Object.entries(seenReplies)) if (v < cut) delete seenReplies[k];
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(seenReplies)); } catch {}
}
const hasNewReply = (s) => !!s && s.status === 'idle' && !!s.doneAt && (seenReplies[s.id] || 0) < s.doneAt;
function markSeen(id) { const s = sessions.get(id); if (s?.doneAt && (seenReplies[id] || 0) < s.doneAt) { seenReplies[id] = Date.now(); saveSeen(); } }
function markAllSeen() { for (const s of sessions.values()) if (hasNewReply(s)) seenReplies[s.id] = Date.now(); saveSeen(); renderPanel(); }
// ---------- going home: hide quiet chats from the office until they're used again ----------
// VS Code can keep a chat's process running long after you've stopped using it, so the office can't
// always tell it's "closed". Agents go home by hand ("Send home") or after a long idle time, and walk
// back in by themselves as soon as their chat gets a new message.
const HOME_KEY = 'agentOffice.home', AUTO_HOME_KEY = 'agentOffice.autoHomeHours';
const sentHome = (() => { try { return JSON.parse(localStorage.getItem(HOME_KEY)) || {}; } catch { return {}; } })();
let autoHomeHours = (() => { const v = localStorage.getItem(AUTO_HOME_KEY); return v === null ? 3 : Number(v); })();
const saveHome = () => { try { localStorage.setItem(HOME_KEY, JSON.stringify(sentHome)); } catch {} };
function isHome(s) {
  if (!s || s.status === 'ended') return false;
  if (s.status === 'working' || s.status === 'waiting') {            // it's being used again: come back
    if (sentHome[s.id]) { delete sentHome[s.id]; saveHome(); }
    return false;
  }
  if (sentHome[s.id]) return true;
  if (autoHomeHours > 0 && !hasNewReply(s) && Date.now() - (s.lastEventAt || 0) > autoHomeHours * 3600000) return true;
  return false;
}
function sendHome(id) { sentHome[id] = Date.now(); saveHome(); if (selectedId === id) selectedId = null; renderPanel(); }
function callBack(id) {
  delete sentHome[id];
  const s = sessions.get(id);
  if (s && isHome(s)) s.lastEventAt = Date.now();    // auto-home: treat "call back" as fresh activity
  saveHome(); syncChars(false); renderPanel();
}
const replyText = (s) => (s.say && s.say.ts >= (s.turnStartedAt || 0) ? s.say.text : '');

function select(id, center) {
  selectedId = id;
  markSeen(id);
  const c = chars.get(id);
  if (c && (center || true)) centerOn(c.x, c.y - 10);
  scheduleRender();
}
function cycleLabels() {
  labelMode = labelMode === 'names' ? 'all' : labelMode === 'all' ? 'off' : 'names';
  document.getElementById('btn-labels').textContent = '🏷️ ' + ({ names: 'Names', all: 'Everything', off: 'Labels off' }[labelMode]);
}
const legendEl = document.getElementById('legend');
function toggleKey(show = legendEl.hidden) {
  legendEl.hidden = !show;
  try { localStorage.setItem('agentOffice.keySeen', '1'); } catch {}
}
document.getElementById('btn-key').onclick = () => toggleKey();
legendEl.querySelector('.x').onclick = () => toggleKey(false);
try { if (!localStorage.getItem('agentOffice.keySeen')) legendEl.hidden = false; } catch {}
// status chips in the top bar take you to the right place
document.getElementById('counts').addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]')?.dataset.go;
  if (!go) return;
  if (go === 'waiting') { const w = [...sessions.values()].find((s) => s.status === 'waiting'); if (w) select(w.id, true); return; }
  if (go === 'replies') { const r = [...sessions.values()].filter(hasNewReply).sort((a, b) => a.doneAt - b.doneAt)[0]; if (r) select(r.id, true); return; }
  selectedId = null; renderPanel();
  if (go === 'all') fit(true); else zoomZone(go);
});
document.getElementById('btn-fit').onclick = () => fit(true);
document.getElementById('btn-labels').onclick = cycleLabels;
document.getElementById('btn-sound').onclick = (e) => { sound = !sound; e.target.textContent = sound ? '🔔' : '🔕'; e.target.title = 'Alert sound when an agent needs you: ' + (sound ? 'on' : 'off'); if (sound) beep(); };

let audio;
function chime() {   // soft two notes: a reply is ready
  try {
    audio = audio || new AudioContext();
    [[784, 0], [1047, 0.14]].forEach(([f, dt]) => {
      const o = audio.createOscillator(), g = audio.createGain(), t0 = audio.currentTime + dt;
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.06, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.5);
      o.connect(g).connect(audio.destination); o.start(t0); o.stop(t0 + 0.55);
    });
  } catch { /* audio unavailable */ }
}
function beep() {
  try {
    audio = audio || new AudioContext();
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = 'square'; o.frequency.value = 880; g.gain.value = 0.04;
    o.connect(g).connect(audio.destination); o.start();
    o.frequency.setValueAtTime(660, audio.currentTime + 0.12);
    o.stop(audio.currentTime + 0.25);
  } catch { /* audio unavailable */ }
}

// ---------- side panel ----------
function stepText(s) {
  if (s.status === 'waiting') return '❗ ' + (s.waitingFor || 'Waiting for you');
  if (s.status === 'ended') return 'Closed';
  if (s.status === 'working') {
    const a = s.activity;
    if (a && !a.done) return (a.kind === 'run' ? RUN_STATION[a.station]?.icon || '⌨️' : KIND[a.kind]?.icon || '') + ' ' + a.label;
    return '💭 Thinking…';
  }
  const c = chars.get(s.id);
  return (c ? idleText(c) : 'Idle') + ' · last active ' + ago(s.lastEventAt);
}
panel.addEventListener('mouseover', (e) => { spotId = e.target.closest('[data-id]')?.dataset.id || null; });
panel.addEventListener('mouseleave', () => { spotId = null; });
let renderTimer = null;
function scheduleRender() { if (!renderTimer) renderTimer = setTimeout(() => { renderTimer = null; renderPanel(); }, 150); }
setInterval(renderPanel, 1000);

function renderPanel() {
  syncChars(false);
  const home = [...sessions.values()].filter(isHome).sort((a, b) => b.lastEventAt - a.lastEventAt);
  const all = [...sessions.values()].filter((s) => s.status !== 'ended' && !isHome(s));
  const waiting = all.filter((s) => s.status === 'waiting');
  const working = all.filter((s) => s.status === 'working');
  const fresh = all.filter(hasNewReply).sort((a, b) => a.doneAt - b.doneAt);
  const idle = all.filter((s) => s.status === 'idle' && !hasNewReply(s)).sort((a, b) => b.lastEventAt - a.lastEventAt);
  const helpers = all.reduce((n, s) => n + Object.values(s.subagents || {}).filter((x) => x.status !== 'done').length, 0);
  const countsHTML =
    `<button class="chip" data-go="all" title="Show the whole office">${all.length} agent${all.length === 1 ? '' : 's'}</button>`
    + (waiting.length ? `<button class="chip red" data-go="waiting" title="Go to the agent that needs you">❗ ${waiting.length} need${waiting.length === 1 ? 's' : ''} you</button>` : '')
    + (fresh.length ? `<button class="chip blue" data-go="replies" title="Go to the agent that finished first">✉️ ${fresh.length} new repl${fresh.length === 1 ? 'y' : 'ies'}</button>` : '')
    + `<button class="chip green" data-go="work" title="Show the work floor"><span class="dot working"></span>${working.length} working</button>`
    + (idle.length + fresh.length ? `<button class="chip idle" data-go="break" title="Show the break room (B)">☕ ${idle.length + fresh.length} on a break</button>` : '')
    + (helpers ? `<span class="chip plain">🧢 ${helpers} helper${helpers === 1 ? '' : 's'}</span>` : '');
  const countsEl = document.getElementById('counts');
  if (countsEl.innerHTML !== countsHTML) countsEl.innerHTML = countsHTML;
  document.getElementById('empty').hidden = all.length > 0 || !snapshotDone;

  if (document.activeElement?.tagName === 'SELECT' && panel.contains(document.activeElement)) return;   // don't close an open dropdown
  const keepScroll = panel.scrollTop;
  const sel = selectedId && sessions.get(selectedId);
  panel.innerHTML = sel ? detailHTML(sel) : listHTML(waiting, working, idle, fresh, home);
  panel.scrollTop = keepScroll;
  panel.querySelectorAll('[data-id]').forEach((el) => { el.onclick = () => select(el.dataset.id, true); });
  panel.querySelectorAll('button.go[data-go]').forEach((el) => { el.onclick = (e) => { e.stopPropagation(); zoomZone(el.dataset.go); }; });
  const markAll = panel.querySelector('[data-mark-all]');
  if (markAll) markAll.onclick = (e) => { e.stopPropagation(); markAllSeen(); };
  const back = panel.querySelector('.back');
  if (back) back.onclick = () => { selectedId = null; follow = false; renderPanel(); };
  const fol = panel.querySelector('.follow');
  if (fol) fol.onclick = () => { follow = !follow; renderPanel(); };
  panel.querySelectorAll('[data-home]').forEach((el) => { el.onclick = (e) => { e.preventDefault(); e.stopPropagation(); sendHome(el.dataset.home); }; });
  panel.querySelectorAll('[data-callback]').forEach((el) => { el.onclick = (e) => { e.preventDefault(); e.stopPropagation(); callBack(el.dataset.callback); }; });
  const auto = panel.querySelector('#auto-home');
  if (auto) auto.onchange = () => { autoHomeHours = Number(auto.value); try { localStorage.setItem(AUTO_HOME_KEY, String(autoHomeHours)); } catch {} renderPanel(); };
}

const projColor = (p) => shade(pick(RUGS, hash(p || '')), 40);
// Which Claude Code account a chat belongs to (A = ~/.claude, B = ~/.claude-b, …). Only shown while chats from
// more than one account are open; with a single account the letter would mean nothing.
let multiCache = { at: 0, v: false };
function multiAccount() {
  const now = performance.now();
  if (now - multiCache.at > 500) multiCache = { at: now, v: new Set([...sessions.values()].filter((x) => x.status !== 'ended').map((x) => x.account || 'a')).size > 1 };
  return multiCache.v;
}
const acctName = (a) => (a === 'a' ? 'your main Claude Code account (~/.claude)' : `Claude Code account ${a.toUpperCase()} (~/.claude-${a})`);
const acctBadge = (s) => (multiAccount()
  ? `<span class="acct ${s.account === 'b' ? 'b' : 'a'}" title="${esc(acctName(s.account || 'a'))}">${esc((s.account || 'a').toUpperCase())}</span>`
  : '');
const avatarHTML = (s) => `<div class="av"><img src="${avatar(s.id)}" alt=""></div>`;
function cardHTML(s) {
  const done = (s.todos || []).filter((t) => t.status === 'completed').length;
  const total = (s.todos || []).length;
  const helpers = Object.values(s.subagents || {}).filter((x) => x.status !== 'done').length;
  return `<div class="card s-${s.status} ${s.id === selectedId ? 'selected' : ''}" data-id="${esc(s.id)}" style="--proj:${projColor(s.project)}">
    ${avatarHTML(s)}
    <div>
      <div class="title"><span class="dot ${s.status}"></span><span>${esc(titleOf(s))}</span></div>
      <div class="meta"><span>📁 ${esc(s.project)}</span>${acctBadge(s)}${whereOf(s) ? `<span>${whereOf(s)}</span>` : ''}${helpers ? `<span>🧢 ${helpers} helper${helpers > 1 ? 's' : ''}</span>` : ''}</div>
      <div class="step ${s.status === 'waiting' ? 'red' : ''}">${esc(stepText(s))}</div>
      ${total ? `<div class="bar" title="${done} of ${total} plan steps done"><span style="width:${(100 * done) / total}%"></span></div>` : ''}
    </div></div>`;
}
function idleCardHTML(s) {
  const c = chars.get(s.id);
  const doing = c ? idleText(c) : '';
  return `<div class="card compact s-idle" data-id="${esc(s.id)}" style="--proj:${projColor(s.project)}" title="📁 ${esc(s.project)}">
    <div class="av"><img src="${avatar(s.id)}" alt=""></div>
    <div><div class="title"><span>${esc(titleOf(s))}</span>${acctBadge(s)}</div><div class="step">${esc(doing || 'Idle')}</div></div>
    <div class="since" title="Last active">${esc(ago(s.lastEventAt).replace(' ago', ''))}</div></div>`;
}
function replyCardHTML(s) {
  const r = replyText(s);
  return `<div class="card s-reply" data-id="${esc(s.id)}" style="--proj:${projColor(s.project)}">
    ${avatarHTML(s)}
    <div>
      <div class="title"><span class="dot reply"></span><span>${esc(titleOf(s))}</span></div>
      <div class="meta"><span>📁 ${esc(s.project)}</span>${acctBadge(s)}${whereOf(s) ? `<span>${whereOf(s)}</span>` : ''}<span>finished ${esc(ago(s.doneAt))}</span></div>
      ${r ? `<div class="reply">“${esc(shortText(r, 160))}”</div>` : '<div class="step">Finished and replied</div>'}
    </div></div>`;
}
function homeRowHTML(s) {
  return `<div class="card compact s-home" data-id="${esc(s.id)}" style="--proj:${projColor(s.project)}" title="📁 ${esc(s.project)}">
    <div class="av"><img src="${avatar(s.id)}" alt=""></div>
    <div><div class="title"><span>${esc(titleOf(s))}</span>${acctBadge(s)}</div><div class="step">🏠 Last active ${esc(ago(s.lastEventAt))}</div></div>
    <button class="go" data-callback="${esc(s.id)}" title="Bring this agent back into the office">Call back</button></div>`;
}
function listHTML(waiting, working, idle, fresh = [], home = []) {
  const n = waiting.length + working.length + idle.length + fresh.length;
  const total = n + home.length;
  let h = `<div class="panel-head"><h2>Agents</h2><span>${total} open chat${total === 1 ? '' : 's'}${home.length ? ` · ${home.length} at home` : ''}</span></div>`;
  if (waiting.length) h += `<section class="group waiting"><h3>Needs you <em>${waiting.length}</em></h3>${waiting.map(cardHTML).join('')}</section>`;
  if (fresh.length) h += `<section class="group replies"><h3>Replied, ready for you <em>${fresh.length}</em><button class="go" data-mark-all>Mark all as read</button></h3>${fresh.map(replyCardHTML).join('')}</section>`;
  h += `<section class="group"><h3>Working <em>${working.length}</em></h3>${working.length ? working.map(cardHTML).join('') : '<div class="empty-note">Nobody is working right now.</div>'}</section>`;
  if (idle.length) h += `<section class="group"><h3>On a break <em>${idle.length}</em><button class="go" data-go="break">Show them</button></h3>${idle.map(idleCardHTML).join('')}</section>`;
  const opts = [[0, 'never'], [1, 'after 1 hour'], [3, 'after 3 hours'], [8, 'after 8 hours'], [24, 'after a day']];
  h += `<section class="group home"><h3>Gone home <em>${home.length}</em></h3>
    ${home.length ? home.map(homeRowHTML).join('') : '<div class="empty-note">Nobody. Agents you send home, or that stay idle for a long time, wait here and come back when you use their chat again.</div>'}
    <label class="auto-home">Idle agents go home <select id="auto-home">${opts.map(([v, l]) => `<option value="${v}" ${v === autoHomeHours ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
  </section>`;
  return h;
}
function detailHTML(s) {
  const kinds = Object.entries(s.counts || {}).filter(([, n]) => n > 0);
  const totalK = kinds.reduce((a, [, n]) => a + n, 0);
  const files = Object.entries(s.files || {}).sort((a, b) => b[1].last - a[1].last).slice(0, 14);
  const subs = Object.values(s.subagents || {});
  const tl = (s.timeline || []).slice(-45).reverse();
  return `<button class="back">← All agents</button>
  <div class="detail-head">${avatarHTML(s)}<div>
    <div class="title">${esc(titleOf(s))}</div>
    <div class="meta"><span class="dot ${s.status}"></span><span>📁 ${esc(s.project)}</span>${acctBadge(s)}${whereOf(s) ? `<span>${whereOf(s)}</span>` : ''}</div>
    <div class="meta">${s.tokens ? `Memory in use: ${Math.round(s.tokens / 1000)}k tokens · ` : ''}<a href="#" class="follow" style="color:var(--accent)">${follow ? 'Stop following' : 'Follow with camera'}</a>${s.status === 'idle' ? (isHome(s) ? ` · <a href="#" data-callback="${esc(s.id)}" style="color:var(--accent)">Call back</a>` : ` · <a href="#" data-home="${esc(s.id)}" style="color:var(--accent)" title="Walk out until you use this chat again">🏠 Send home</a>`) : ''}</div>
  </div></div>
  <div class="now ${s.status === 'waiting' ? 'waiting' : ''}"><small>Right now${s.status === 'working' && s.phase ? ' · ' + esc(s.phase.label) + (s.phase.kind === 'run' && s.phase.station ? ' at the ' + esc(RUN_STATION[s.phase.station]?.name.toLowerCase() || '') : '') : ''}</small>${esc(stepText(s))}
    ${s.say && s.status === 'working' ? `<div class="said">🗨️ “${esc(s.say.text)}”</div>` : replyText(s) && s.status === 'idle' ? `<div class="said">Its last reply: “${esc(replyText(s))}”</div>` : ''}</div>
  ${s.lastPrompt ? `<h3 class="sec">Your request</h3><div class="prompt">${esc(shortText(s.lastPrompt, 600))}</div>` : ''}
  ${(s.todos || []).length ? `<h3 class="sec">Plan</h3><ul class="todos">${s.todos.map((t) => `<li class="${esc(t.status)}"><span>${t.status === 'completed' ? '✅' : t.status === 'in_progress' ? '▶️' : '⬜'}</span><span>${esc(t.text)}</span></li>`).join('')}</ul>` : ''}
  ${subs.length ? `<h3 class="sec">Helpers</h3><ul class="helpers">${subs.map((st) => `<li><b>${esc(st.type)}</b> ${st.status === 'done' ? '<span class="muted">· finished</span>' : '<span style="color:var(--green)">· working</span>'}<div>${esc(st.description)}</div>${st.activity && st.status !== 'done' ? `<div class="muted">${esc(KIND[st.activity.kind]?.icon || '')} ${esc(st.activity.label)}</div>` : ''}</li>`).join('')}</ul>` : ''}
  ${totalK ? `<h3 class="sec">Where its time went</h3><div class="kinds">${kinds.map(([k, n]) => `<span title="${KIND[k]?.name}: ${n}" style="width:${(100 * n) / totalK}%;background:${KIND[k]?.color}"></span>`).join('')}</div>
    <div class="kind-legend">${kinds.map(([k, n]) => `<span><i style="background:${KIND[k]?.color}"></i>${KIND[k]?.name} ${n}</span>`).join('')}</div>` : ''}
  ${files.length ? `<h3 class="sec">Files touched</h3><ul class="files">${files.map(([f, v]) => `<li><span title="${esc(f)}">${esc(f)}</span><span>${v.edits ? `<span class="e">✎${v.edits}</span> ` : ''}${v.reads ? `<span class="r">👁${v.reads}</span>` : ''}</span></li>`).join('')}</ul>` : ''}
  <h3 class="sec">Timeline</h3>${tl.length ? `<ul class="timeline">${tl.map((e) => `<li class="${e.agent ? 'sub' : ''} ${e.kind === 'say' ? 'say' : ''} ${e.kind === 'error' ? 'error' : ''} ${e.kind === 'prompt' ? 'prompt-row' : ''}"><time>${clock(e.ts)}</time><span>${e.kind === 'say' ? '🗨️' : e.kind === 'prompt' ? '🧑' : e.kind === 'done' ? '✅' : e.kind === 'waiting' ? '❗' : e.kind === 'error' ? '✗' : e.kind === 'session' || e.kind === 'note' ? '•' : KIND[e.kind]?.icon || '•'}</span><span>${esc(e.label)}</span></li>`).join('')}</ul>` : '<div class="empty-note">No activity seen yet. It appears as soon as this agent does something.</div>'}`;
}

// ---------- start ----------
const params = new URLSearchParams(location.search);
if (params.get('labels') === 'all') cycleLabels();
if (params.get('select')) setTimeout(() => select(params.get('select'), true), 2500);
connect();
requestAnimationFrame(frame);
renderPanel();
