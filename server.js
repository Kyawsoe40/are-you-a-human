// "Are You a Human?" — standalone multiplayer server.
// Zero build step. Dependencies: ws only. Run: npm install && npm start
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const S = require('./shared.js');

const PORT = process.env.PORT || 3000;
const PUBLIC = __dirname;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  const file = path.join(PUBLIC, path.normalize(urlPath));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { // SPA fallback
      return fs.readFile(path.join(PUBLIC, 'index.html'), (e2, d2) => {
        if (e2) { res.writeHead(404); return res.end('Not found'); }
        res.writeHead(200, { 'Content-Type': MIME['.html'] }); res.end(d2);
      });
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

// ---------------------------------------------------------------- game state
const lobbies = new Map(); // code -> lobby
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const uid = () => crypto.randomBytes(8).toString('hex');
const now = () => Date.now();
const rand = (n) => Math.floor(Math.random() * n);
const pick = (arr) => arr[rand(arr.length)];

function newCode() {
  let code;
  do { code = Array.from({ length: 6 }, () => CODE_CHARS[rand(CODE_CHARS.length)]).join(''); }
  while (lobbies.has(code));
  return code;
}

function humanRange(n) {
  if (n <= 4) return [1, 1];
  if (n <= 7) return [1, 2];
  return [2, 3];
}

function makeLobby(host) {
  const lobby = {
    code: newCode(), hostId: host.id, players: new Map(),
    settings: { planet: 'zorvia', minutes: 10, humans: 1 },
    phase: 'lobby', // lobby | playing | meeting | finalvote | ended
    endsAt: 0, pausedMs: 0, voteEndsAt: 0, votes: new Map(), voteKind: null,
    clueTaken: new Map(), // spotId -> respawnAt
    winner: null, winReason: '', lastEvent: null, createdAt: now()
  };
  lobby.players.set(host.id, host);
  lobbies.set(lobby.code, lobby);
  return lobby;
}

function makePlayer(name) {
  return {
    id: uid(), token: uid() + uid(), name: name.slice(0, 16) || 'Alien',
    color: null, antennae: 1 + rand(3), role: null, alive: true, left: false,
    x: 0, y: 0, floor: 0, power: null, everHadPower: false,
    revealReadyAt: 0, speedUntil: 0, invisibleUntil: 0, meetingsLeft: 1,
    clues: [], clueKeys: new Set(), mission: null, connected: true, ws: null, seq: -1,
    hiddenIn: null, hideCooldownUntil: 0
  };
}

function alivePlayers(lobby) { return [...lobby.players.values()].filter(p => p.alive && !p.left); }
function humansAlive(lobby) { return alivePlayers(lobby).filter(p => p.role === 'human'); }
function aliensAlive(lobby) { return alivePlayers(lobby).filter(p => p.role === 'alien'); }

function send(p, obj) { if (p.ws && p.ws.readyState === 1) p.ws.send(JSON.stringify(obj)); }
function broadcastEvent(lobby, ev) {
  lobby.lastEvent = ev;
  for (const p of lobby.players.values()) send(p, { t: 'event', ev });
}

// Per-player filtered state. NEVER includes other players' roles or powers.
function stateFor(lobby, me) {
  const inGame = lobby.phase !== 'lobby';
  const revealAll = lobby.phase === 'ended';
  const players = [...lobby.players.values()].map(p => {
    const isMe = p.id === me.id;
    const sightR = me.hiddenIn ? 260 : S.VISION_R; // peephole view while hiding
    const visible = isMe || lobby.phase === 'lobby' || lobby.phase === 'meeting' ||
      lobby.phase === 'finalvote' || revealAll ||
      (!p.hiddenIn && p.floor === me.floor && Math.hypot(p.x - me.x, p.y - me.y) <= sightR && p.invisibleUntil <= now());
    const o = {
      id: p.id, name: p.name, color: p.color, antennae: p.antennae,
      alive: p.alive, left: p.left, connected: p.connected, isHost: p.id === lobby.hostId,
      visible
    };
    if (visible && inGame) { o.x = Math.round(p.x); o.y = Math.round(p.y); o.floor = p.floor; }
    if (isMe) {
      o.role = p.role; o.power = p.power; o.everHadPower = p.everHadPower;
      o.meetingsLeft = p.meetingsLeft; o.clues = p.clues;
      o.revealIn = Math.max(0, p.revealReadyAt - now());
      o.speedIn = Math.max(0, p.speedUntil - now());
      o.invisibleIn = Math.max(0, p.invisibleUntil - now());
      o.hiddenIn = p.hiddenIn;
      o.hideCooldownIn = Math.max(0, p.hideCooldownUntil - now());
    }
    if (!p.alive || revealAll) o.role = p.role; // dead players' roles are public
    return o;
  });
  const takenColors = [...lobby.players.values()].filter(p => !p.left && p.color).map(p => p.color);
  return {
    t: 'state', code: lobby.code, phase: lobby.phase, settings: lobby.settings,
    hostId: lobby.hostId, you: me.id, players, takenColors,
    timeLeft: lobby.phase === 'playing' ? Math.max(0, lobby.endsAt - now()) :
              (lobby.phase === 'meeting' || lobby.phase === 'finalvote') ? lobby.pausedMs : 0,
    voteLeft: (lobby.phase === 'meeting' || lobby.phase === 'finalvote') ? Math.max(0, lobby.voteEndsAt - now()) : 0,
    voteKind: lobby.voteKind,
    votedIds: [...lobby.votes.keys()],
    takenClues: [...lobby.clueTaken.entries()].filter(([, t]) => t > now()).map(([id]) => id),
    winner: lobby.winner, winReason: lobby.winReason,
    humanRange: humanRange([...lobby.players.values()].filter(p => !p.left).length)
  };
}
function broadcast(lobby) { for (const p of lobby.players.values()) if (!p.left) send(p, stateFor(lobby, p)); }

function checkWin(lobby) {
  if (lobby.phase !== 'playing' && lobby.phase !== 'meeting' && lobby.phase !== 'finalvote') return false;
  if (humansAlive(lobby).length === 0) return endGame(lobby, 'alien', 'All humans were revealed!');
  if (aliensAlive(lobby).length === 0) return endGame(lobby, 'human', 'All aliens are out!');
  return false;
}
function endGame(lobby, winner, reason) {
  lobby.phase = 'ended'; lobby.winner = winner; lobby.winReason = reason;
  broadcastEvent(lobby, { kind: 'end', winner, reason });
  broadcast(lobby);
  return true;
}

function eliminate(lobby, target, cause) {
  target.alive = false; target.power = null; target.mission = null; target.hiddenIn = null;
  broadcastEvent(lobby, {
    kind: 'out', id: target.id, name: target.name, role: target.role, cause,
    x: Math.round(target.x), y: Math.round(target.y), floor: target.floor,
    text: `${target.name} (${target.role === 'human' ? 'a human' : 'an alien'} is out)!`
  });
  if (!checkWin(lobby)) broadcast(lobby);
}

// ---------------------------------------------------------------- clues
// Clues are deliberately VAGUE — never an exact colour, never a name, never
// an exact room. They use colour families (warm/cool/bright/dark/pastel/…),
// antenna ranges/comparisons, negatives, and floor/area sightings, so the
// player still has to deduce. Every clue is truthful, non-repeating per
// player, and (when possible) matches at least TWO living suspects, so it
// can never point at one player by itself.
const COLOR_FAMILIES = {
  Red: ['warm', 'bright'], Pink: ['warm', 'pastel', 'light'],
  Orange: ['warm', 'bright'], Yellow: ['warm', 'bright', 'light'],
  Lime: ['cool', 'bright', 'light'], Green: ['cool', 'bright'],
  Mint: ['cool', 'pastel', 'light'], Cyan: ['cool', 'bright', 'light'],
  Blue: ['cool'], Purple: ['cool', 'bright'], Violet: ['cool', 'dark', 'bright'],
  Brown: ['warm', 'dark'], White: ['light', 'neutral'],
  Grey: ['light', 'neutral'], Black: ['dark', 'neutral']
};
const FAMILY_WORDS = ['warm', 'cool', 'bright', 'dark', 'pastel', 'light', 'neutral'];
const familiesOf = (p) => COLOR_FAMILIES[p.color] || [];

function makeClue(lobby, me) {
  const alive = alivePlayers(lobby);
  const suspects = alive.filter(p => p.id !== me.id);
  // Clues describe a living human other than the collector (if the collector
  // is the only human, there is nobody to hint about — generic line below).
  const humans = alive.filter(p => p.role === 'human' && p.id !== me.id);
  const options = [];
  const seen = new Set();
  const add = (key, text, weight, test) => {
    if (seen.has(key)) return;
    seen.add(key);
    options.push({ key, text, weight, matches: suspects.filter(test).length });
  };
  const famTest = (f) => (p) => familiesOf(p).includes(f);
  // antenna ranges (never the exact count on its own)
  const rangesFor = (n) => n === 1
    ? [{ key: 'ant<3', phrase: 'fewer than three antennae', test: p => p.antennae < 3 }]
    : n === 2
      ? [{ key: 'ant<3', phrase: 'fewer than three antennae', test: p => p.antennae < 3 },
         { key: 'ant>1', phrase: 'more than one antenna', test: p => p.antennae > 1 }]
      : [{ key: 'ant>1', phrase: 'more than one antenna', test: p => p.antennae > 1 },
         { key: 'ant>=2', phrase: 'two or three antennae', test: p => p.antennae >= 2 }];

  for (const h of humans) {
    for (const f of familiesOf(h)) {
      add('fam:' + f, `A human is wearing a ${f} colour.`, 3, famTest(f));
      for (const r of rangesFor(h.antennae)) {
        add(`combo:${f}:${r.key}`,
          `A human in a ${f} colour has ${r.phrase}.`, 3,
          p => famTest(f)(p) && r.test(p));
      }
      add(`combo:${f}:floor${h.floor}`,
        `A human in a ${f} colour was seen somewhere on Floor ${h.floor + 1}.`, 2,
        p => famTest(f)(p) && p.floor === h.floor);
    }
    for (const r of rangesFor(h.antennae)) {
      add('ant:' + r.key, `A human has ${r.phrase}.`, 3, r.test);
      add(`combo:${r.key}:floor${h.floor}`,
        `A human with ${r.phrase} was seen somewhere on Floor ${h.floor + 1}.`, 2,
        p => r.test(p) && p.floor === h.floor);
    }
    // antenna comparison with the collector
    if (h.antennae > me.antennae) {
      add('antcmp:more', 'A human has more antennae than you.', 2, p => p.antennae > me.antennae);
    } else if (h.antennae < me.antennae) {
      add('antcmp:fewer', 'A human has fewer antennae than you.', 2, p => p.antennae < me.antennae);
    } else {
      add('antcmp:close', 'A human has an antenna count close to yours.', 2,
        p => Math.abs(p.antennae - me.antennae) <= 1);
    }
    // vague sightings: floor, and which half of it — never the room
    add('loc:floor' + h.floor, `A human was seen somewhere on Floor ${h.floor + 1}.`, 2,
      p => p.floor === h.floor);
    const half = Math.abs(h.y) >= Math.abs(h.x)
      ? { key: h.y < 0 ? 'north' : 'south', word: h.y < 0 ? 'northern' : 'southern', test: p => (h.y < 0 ? p.y < 0 : p.y >= 0) }
      : { key: h.x < 0 ? 'west' : 'east', word: h.x < 0 ? 'western' : 'eastern', test: p => (h.x < 0 ? p.x < 0 : p.x >= 0) };
    add(`loc:${half.key}${h.floor}`,
      `A human was seen in the ${half.word} half of Floor ${h.floor + 1}.`, 2,
      p => p.floor === h.floor && half.test(p));
  }
  // negatives — only when true of EVERY living human, so they safely
  // eliminate a whole group instead of naming anyone
  const allHumans = alive.filter(p => p.role === 'human');
  if (humans.length && allHumans.length) {
    for (const f of FAMILY_WORDS) {
      if (allHumans.every(h => !familiesOf(h).includes(f))) {
        add('notfam:' + f, `No human is wearing a ${f} colour.`, 1, p => !famTest(f)(p));
      }
    }
    if (allHumans.every(h => h.antennae < 3)) {
      add('notant:3', 'No human has three antennae.', 1, p => p.antennae < 3);
    }
    if (allHumans.every(h => h.antennae > 1)) {
      add('notant:1', 'No human has only one antenna.', 1, p => p.antennae > 1);
    }
    if (allHumans.every(h => h.antennae !== 2)) {
      add('notant:2', 'No human has exactly two antennae.', 1, p => p.antennae !== 2);
    }
  }

  const fresh = options.filter(o => !me.clueKeys.has(o.key));
  const lateGame = alive.length <= 4;
  // Prefer clues that narrow the field but still fit 2+ suspects; then any
  // 2+-match clue; only in the late game may a clue fit a single suspect.
  const tiers = [
    fresh.filter(o => o.matches >= 2 && o.matches < suspects.length),
    fresh.filter(o => o.matches >= 2),
    lateGame ? fresh.filter(o => o.matches >= 1) : []
  ];
  const pool = tiers.find(t => t.length) || [];
  let chosen;
  if (pool.length) {
    let total = 0;
    for (const o of pool) total += o.weight;
    let roll = Math.random() * total;
    chosen = pool[pool.length - 1];
    for (const o of pool) { roll -= o.weight; if (roll <= 0) { chosen = o; break; } }
  } else {
    // Nothing vague enough / nothing fresh: a flavour line that gives
    // nothing away, still non-repeating while the pool lasts.
    const generic = [
      'The humans are hiding in plain sight…',
      'Someone here is not what they seem.',
      'Trust no antenna. Watch how they move.',
      'The disguise is good — but not perfect.',
      'A human walked these halls recently.',
      'The stars are silent… try another clue.'
    ].filter(t => !me.clueKeys.has('generic:' + t));
    const text = generic.length ? pick(generic) : 'The stars are silent… try another clue.';
    chosen = { key: 'generic:' + text, text };
  }
  me.clueKeys.add(chosen.key);
  me.clues.unshift(chosen.text);
  if (me.clues.length > 30) me.clues.pop();
  return chosen.text;
}

// ---------------------------------------------------------------- actions
function startGame(lobby) {
  const ps = [...lobby.players.values()].filter(p => !p.left);
  if (ps.length < 3) return 'Need at least 3 players.';
  if (ps.some(p => !p.color)) return 'Everyone must pick a color first.';
  const [lo, hi] = humanRange(ps.length);
  const humans = Math.min(hi, Math.max(lo, lobby.settings.humans));
  lobby.settings.humans = humans;
  // antennae: make sure 1, 2 and 3 all appear when possible
  const shuffled = [...ps].sort(() => Math.random() - 0.5);
  shuffled.forEach((p, i) => { p.antennae = i < 3 ? i + 1 : 1 + rand(3); });
  shuffled.forEach((p, i) => { p.role = i < humans ? 'human' : 'alien'; });
  ps.forEach((p, i) => {
    const a = (i / ps.length) * Math.PI * 2;
    p.x = Math.cos(a) * 140; p.y = Math.sin(a) * 140; p.floor = 0;
    p.alive = true; p.power = null; p.everHadPower = false; p.meetingsLeft = 1;
    p.clues = []; p.clueKeys = new Set(); p.mission = null;
    p.revealReadyAt = now() + 10000; p.speedUntil = 0; p.invisibleUntil = 0; p.seq = -1;
    p.hiddenIn = null; p.hideCooldownUntil = 0;
  });
  lobby.clueTaken.clear(); lobby.votes.clear(); lobby.winner = null; lobby.winReason = '';
  lobby.phase = 'playing';
  lobby.endsAt = now() + lobby.settings.minutes * 60000;
  broadcastEvent(lobby, { kind: 'start', text: 'The game has started. Are you a human?' });
  broadcast(lobby);
  return null;
}

function startVote(lobby, kind) {
  lobby.phase = kind === 'final' ? 'finalvote' : 'meeting';
  lobby.voteKind = kind; lobby.votes.clear();
  lobby.pausedMs = Math.max(0, lobby.endsAt - now());
  lobby.voteEndsAt = now() + (kind === 'final' ? 60000 : 45000);
  if (kind === 'meeting') {
    // gather everyone alive at the Floor 2 hub
    alivePlayers(lobby).forEach((p, i) => {
      const a = (i / Math.max(1, alivePlayers(lobby).length)) * Math.PI * 2;
      p.x = Math.cos(a) * 150; p.y = Math.sin(a) * 150; p.floor = 1; p.mission = null; p.hiddenIn = null;
    });
  }
  broadcast(lobby);
}

function resolveVote(lobby) {
  const counts = new Map();
  for (const target of lobby.votes.values()) counts.set(target, (counts.get(target) || 0) + 1);
  let top = null, topN = 0, tie = false;
  for (const [target, n] of counts) {
    if (target === 'skip') continue;
    if (n > topN) { top = target; topN = n; tie = false; }
    else if (n === topN) tie = true;
  }
  const kind = lobby.voteKind;
  lobby.votes.clear(); lobby.voteKind = null;
  if (kind === 'final') {
    // Final vote: aliens must vote out a human. Most-voted player decides.
    if (!top || tie) return endGame(lobby, 'human', 'The final vote was tied — the humans escape!');
    const target = lobby.players.get(top);
    if (target && target.role === 'human') {
      target.alive = false;
      broadcastEvent(lobby, { kind: 'out', name: target.name, role: 'human', cause: 'finalvote', text: `${target.name} (a human is out)!` });
      return endGame(lobby, 'alien', 'The aliens found a human in the final vote!');
    }
    if (target) {
      target.alive = false;
      broadcastEvent(lobby, { kind: 'out', name: target.name, role: 'alien', cause: 'finalvote', text: `${target.name} (an alien is out)!` });
    }
    return endGame(lobby, 'human', 'The aliens voted out one of their own!');
  }
  // meeting vote
  lobby.phase = 'playing';
  lobby.endsAt = now() + lobby.pausedMs;
  if (!top || tie) {
    broadcastEvent(lobby, { kind: 'vote', text: tie ? 'Tie vote — nobody is out.' : 'Skip won — nobody is out.' });
    // scatter back to hub positions they already have; just resume
    broadcast(lobby);
    return;
  }
  const target = lobby.players.get(top);
  if (target && target.alive) eliminate(lobby, target, 'vote');
  else broadcast(lobby);
}

// ---------------------------------------------------------------- websocket
const wss = new WebSocketServer({ server });
wss.on('connection', (ws) => {
  let me = null, lobby = null;
  const fail = (msg) => ws.send(JSON.stringify({ t: 'error', msg }));

  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    try { handle(m); } catch (e) { console.error(e); fail('Server error.'); }
  });

  ws.on('close', () => {
    if (me && lobby) { me.connected = false; me.ws = null; broadcast(lobby); }
  });

  function joinLobby(l, player, isNew) {
    lobby = l; me = player; me.ws = ws; me.connected = true;
    ws.send(JSON.stringify({ t: 'joined', code: lobby.code, you: me.id, token: me.token }));
    broadcast(lobby);
  }

  function handle(m) {
    switch (m.t) {
      case 'create': {
        const p = makePlayer(String(m.name || 'Alien'));
        const l = makeLobby(p);
        joinLobby(l, p, true);
        break;
      }
      case 'join': {
        const l = lobbies.get(String(m.code || '').toUpperCase().trim());
        if (!l) return fail('Lobby not found. Check the code.');
        // reconnect by token
        if (m.token) {
          const existing = [...l.players.values()].find(p => p.token === m.token && !p.left);
          if (existing) return joinLobby(l, existing, false);
        }
        if (l.phase !== 'lobby') return fail('That game already started.');
        const active = [...l.players.values()].filter(p => !p.left);
        if (active.length >= 10) return fail('Lobby is full (10 players).');
        const name = String(m.name || 'Alien').slice(0, 16);
        if (active.some(p => p.name.toLowerCase() === name.toLowerCase())) return fail('That name is taken in this lobby.');
        const p = makePlayer(name);
        l.players.set(p.id, p);
        joinLobby(l, p, true);
        break;
      }
      case 'setColor': {
        if (!lobby || lobby.phase !== 'lobby') return;
        if (!S.COLORS.some(c => c.name === m.color)) return;
        const taken = [...lobby.players.values()].some(p => p.id !== me.id && !p.left && p.color === m.color);
        if (taken) return fail('That color is taken.');
        me.color = m.color; broadcast(lobby);
        break;
      }
      case 'settings': {
        if (!lobby || me.id !== lobby.hostId || lobby.phase !== 'lobby') return;
        if (S.PLANETS[m.planet]) lobby.settings.planet = m.planet;
        if ([5, 8, 10, 12, 15].includes(m.minutes)) lobby.settings.minutes = m.minutes;
        if (Number.isInteger(m.humans)) {
          const n = [...lobby.players.values()].filter(p => !p.left).length;
          const [lo, hi] = humanRange(n);
          lobby.settings.humans = Math.min(hi, Math.max(lo, m.humans));
        }
        broadcast(lobby);
        break;
      }
      case 'start': {
        if (!lobby || me.id !== lobby.hostId) return;
        const err = startGame(lobby);
        if (err) fail(err);
        break;
      }
      case 'move': {
        if (!lobby || lobby.phase !== 'playing' || !me.alive || me.hiddenIn) return;
        if (typeof m.seq === 'number' && m.seq <= me.seq) return; // stale
        me.seq = m.seq;
        const nx = Number(m.x), ny = Number(m.y), nf = [0, 1, 2].includes(m.floor) ? m.floor : me.floor;
        if (!isFinite(nx) || !isFinite(ny)) return;
        // anti-teleport: clamp step from last known position (generous for latency)
        const dx = nx - me.x, dy = ny - me.y, dist = Math.hypot(dx, dy);
        const maxStep = nf !== me.floor ? 400 : 320;
        let tx = nx, ty = ny;
        if (dist > maxStep) { tx = me.x + dx / dist * maxStep; ty = me.y + dy / dist * maxStep; }
        if (S.walkable(lobby.settings.planet, nf, tx, ty)) { me.x = tx; me.y = ty; me.floor = nf; }
        // clue pickup
        for (const spot of S.clueSpots(lobby.settings.planet, me.floor)) {
          if (Math.hypot(spot.x - me.x, spot.y - me.y) < 46) {
            const respawn = lobby.clueTaken.get(spot.id) || 0;
            if (respawn <= now()) {
              lobby.clueTaken.set(spot.id, now() + 25000);
              const text = makeClue(lobby, me);
              send(me, { t: 'clue', text, spot: spot.id });
            }
          }
        }
        broadcast(lobby);
        break;
      }
      case 'reveal': {
        if (!lobby || lobby.phase !== 'playing' || !me.alive || me.hiddenIn) return;
        if (now() < me.revealReadyAt) return fail('Reveal is on cooldown.');
        const targets = alivePlayers(lobby).filter(p => p.id !== me.id && p.floor === me.floor &&
          Math.hypot(p.x - me.x, p.y - me.y) <= S.REVEAL_RANGE && p.invisibleUntil <= now() && !p.hiddenIn);
        if (!targets.length) return fail('Nobody close enough to reveal.');
        targets.sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y));
        const target = targets[0];
        me.revealReadyAt = now() + 20000;
        if (target.power === 'Shield') {
          target.power = null;
          broadcastEvent(lobby, { kind: 'shield', text: `${target.name}'s Shield blocked a reveal!` });
          broadcast(lobby);
        } else if (target.power === 'Reflect') {
          target.power = null;
          broadcastEvent(lobby, { kind: 'reflect', text: `${target.name}'s Reflect bounced the reveal back!` });
          eliminate(lobby, me, 'reflect');
        } else {
          eliminate(lobby, target, 'reveal');
        }
        break;
      }
      case 'missionStart': {
        if (!lobby || lobby.phase !== 'playing' || !me.alive || me.hiddenIn) return;
        const st = S.missionStations(lobby.settings.planet, me.floor)
          .find(s => s.id === m.station && Math.hypot(s.x - me.x, s.y - me.y) < 90);
        if (!st) return fail('Go to a mission station first.');
        me.mission = { station: st.id, startedAt: now(), type: st.mission.id };
        send(me, { t: 'mission', mission: st.mission });
        break;
      }
      case 'missionDone': {
        if (!lobby || !me.mission) return;
        if (now() - me.mission.startedAt < 3500) return fail('Mission finished too fast.');
        me.mission = null;
        if (me.everHadPower) { send(me, { t: 'missionResult', text: 'You already have your power this match.' }); return; }
        me.power = pick(S.POWERS); me.everHadPower = true;
        send(me, { t: 'missionResult', text: `Mission complete! You got: ${me.power}`, power: me.power });
        broadcast(lobby);
        break;
      }
      case 'missionCancel': if (me) me.mission = null; break;
      case 'power': {
        if (!lobby || lobby.phase !== 'playing' || !me.alive || !me.power || me.hiddenIn) return;
        if (me.power === 'Speed') { me.speedUntil = now() + 8000; me.power = null; }
        else if (me.power === 'Invisible') { me.invisibleUntil = now() + 8000; me.power = null; }
        else return fail(`${me.power} activates automatically.`);
        broadcast(lobby);
        break;
      }
      case 'hide': {
        if (!lobby || lobby.phase !== 'playing' || !me.alive) return;
        const spots = S.hideSpots(lobby.settings.planet, me.floor);
        if (me.hiddenIn) {
          // come out: step in front of the doors, brief re-hide cooldown
          const spot = spots.find(s => s.id === me.hiddenIn);
          me.hiddenIn = null; me.hideCooldownUntil = now() + 4000;
          if (spot) {
            const fx = spot.x + Math.cos(spot.angle) * 58, fy = spot.y + Math.sin(spot.angle) * 58;
            if (S.walkable(lobby.settings.planet, me.floor, fx, fy)) { me.x = fx; me.y = fy; }
          }
          send(me, { t: 'hideFx', hidden: false });
          broadcast(lobby);
          return;
        }
        if (now() < me.hideCooldownUntil) return fail('Wait a moment before hiding again.');
        const spot = spots.find(s => Math.hypot(s.x - me.x, s.y - me.y) <= S.HIDE_RANGE);
        if (!spot) return fail('Go to a wardrobe first.');
        const occupant = alivePlayers(lobby).find(p => p.id !== me.id && p.hiddenIn === spot.id);
        if (occupant) {
          // Checking an occupied wardrobe EXPOSES whoever is inside!
          occupant.hiddenIn = null; occupant.hideCooldownUntil = now() + 4000;
          const fx = spot.x + Math.cos(spot.angle) * 58, fy = spot.y + Math.sin(spot.angle) * 58;
          if (S.walkable(lobby.settings.planet, occupant.floor, fx, fy)) { occupant.x = fx; occupant.y = fy; }
          send(occupant, { t: 'hideFx', hidden: false, exposed: true });
          broadcastEvent(lobby, { kind: 'exposed',
            text: `🚪 ${me.name} opened the ${spot.label} — ${occupant.name} was hiding inside!` });
          broadcast(lobby);
          return;
        }
        me.hiddenIn = spot.id; me.mission = null;
        me.x = spot.x; me.y = spot.y;
        send(me, { t: 'hideFx', hidden: true, label: spot.label });
        broadcast(lobby);
        break;
      }
      case 'meeting': {
        if (!lobby || lobby.phase !== 'playing' || !me.alive || me.hiddenIn) return;
        const b = S.MEETING_BUTTON;
        if (me.floor !== b.floor || Math.hypot(b.x - me.x, b.y - me.y) > 110) return fail('Go to the red button on Floor 2.');
        if (me.meetingsLeft <= 0) return fail('You already used your meeting.');
        me.meetingsLeft--;
        broadcastEvent(lobby, { kind: 'meeting', text: `${me.name} called an emergency meeting!` });
        startVote(lobby, 'meeting');
        break;
      }
      case 'vote': {
        if (!lobby || (lobby.phase !== 'meeting' && lobby.phase !== 'finalvote') || !me.alive) return;
        if (m.target !== 'skip' && !lobby.players.has(m.target)) return;
        lobby.votes.set(me.id, m.target);
        broadcast(lobby);
        if (lobby.votes.size >= alivePlayers(lobby).length) resolveVote(lobby);
        break;
      }
      case 'leave': {
        if (!lobby) return;
        me.left = true; me.connected = false; me.hiddenIn = null;
        const wasHost = lobby.hostId === me.id;
        if (wasHost) {
          const next = [...lobby.players.values()].find(p => !p.left);
          if (next) lobby.hostId = next.id;
        }
        broadcastEvent(lobby, { kind: 'left', text: `${me.name} left the game.` });
        if (lobby.phase === 'playing' || lobby.phase === 'meeting' || lobby.phase === 'finalvote') {
          if (me.alive) { me.alive = false; if (!checkWin(lobby)) broadcast(lobby); }
          else broadcast(lobby);
        } else broadcast(lobby);
        if ([...lobby.players.values()].every(p => p.left)) lobbies.delete(lobby.code);
        lobby = null; me = null;
        break;
      }
      case 'rematch': {
        if (!lobby || me.id !== lobby.hostId) return;
        lobby.phase = 'lobby'; lobby.winner = null; lobby.winReason = '';
        for (const p of lobby.players.values()) { p.role = null; p.alive = true; p.power = null; p.hiddenIn = null; }
        broadcast(lobby);
        break;
      }
      case 'ping': ws.send(JSON.stringify({ t: 'pong' })); break;
    }
  }
});

// timer loop: match end -> final vote; vote timeouts; lobby cleanup
setInterval(() => {
  for (const lobby of [...lobbies.values()]) {
    if (lobby.phase === 'playing' && now() >= lobby.endsAt) {
      broadcastEvent(lobby, { kind: 'timeup', text: 'Time is up! Final vote — who is the human?' });
      startVote(lobby, 'final');
    } else if ((lobby.phase === 'meeting' || lobby.phase === 'finalvote') && now() >= lobby.voteEndsAt) {
      resolveVote(lobby);
    }
    if (now() - lobby.createdAt > 6 * 3600 * 1000 && lobby.phase === 'lobby') lobbies.delete(lobby.code);
  }
}, 500);

server.listen(PORT, () => console.log(`Are You a Human? listening on http://localhost:${PORT}`));
