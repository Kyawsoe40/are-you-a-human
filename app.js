'use strict';
const S = window.Shared;
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ------------------------------------------------------------------ sound
let audioCtx = null, muted = false;
function beep(freq, dur, type = 'sine', vol = 0.15, slide = 0) {
  if (muted) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type; o.frequency.value = freq;
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), audioCtx.currentTime + dur);
    g.gain.setValueAtTime(vol, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    o.connect(g).connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + dur);
  } catch (e) {}
}
const snd = {
  click: () => beep(660, .07),
  clue: () => { beep(880, .12); setTimeout(() => beep(1320, .16), 90); },
  reveal: () => beep(1200, .35, 'sawtooth', .12, -900),
  shield: () => beep(320, .25, 'square', .12),
  meeting: () => { beep(520, .18, 'square', .12); setTimeout(() => beep(520, .18, 'square', .12), 220); },
  mission: () => { beep(523, .12); setTimeout(() => beep(659, .12), 110); setTimeout(() => beep(784, .2), 220); },
  power: () => beep(440, .3, 'triangle', .16, 660),
  win: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, .25), i * 140)),
  lose: () => [392, 330, 262].forEach((f, i) => setTimeout(() => beep(f, .3), i * 170)),
  step: () => beep(140 + Math.random() * 40, .05, 'triangle', .04)
};

// ------------------------------------------------------------------ state
let ws = null, myId = null, myCode = null, state = null;
let me = { x: 0, y: 0, floor: 0 };       // client-predicted position
let seq = 0, lastSent = 0, roleShownFor = null, votedFor = undefined;
let keys = {}, joyVec = { x: 0, y: 0 }, stepTimer = 0;
const colorHex = (name) => (S.COLORS.find(c => c.name === name) || {}).hex || '#ccc';
const myPlayer = () => state && state.players.find(p => p.id === myId);
const isHost = () => state && state.hostId === myId;

function connect(cb) {
  if (ws && ws.readyState === 1) return cb && cb();
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${location.host}`);
  ws.onopen = () => cb && cb();
  ws.onmessage = (ev) => onMsg(JSON.parse(ev.data));
  ws.onclose = () => { setTimeout(() => { if (myCode) reconnect(); }, 1500); };
}
function send(obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function reconnect() {
  const saved = JSON.parse(localStorage.getItem('ayh') || 'null');
  if (!saved) return;
  connect(() => send({ t: 'join', code: saved.code, name: saved.name, token: saved.token }));
}

function show(id) {
  document.querySelectorAll('.screen').forEach(el => el.classList.toggle('on', el.id === id));
}
function banner(text, ms = 4200) {
  const b = $('banner'); b.textContent = text; b.style.display = 'block';
  clearTimeout(b._t); b._t = setTimeout(() => b.style.display = 'none', ms);
}
function toast(text) {
  const b = $('clueToast'); b.textContent = text; b.style.display = 'block';
  clearTimeout(b._t); b._t = setTimeout(() => b.style.display = 'none', 5000);
}

function onMsg(m) {
  if (m.t === 'error') { $('homeErr').textContent = m.msg; $('lobbyErr').textContent = m.msg; toast(m.msg); return; }
  if (m.t === 'joined') {
    myId = m.you; myCode = m.code;
    localStorage.setItem('ayh', JSON.stringify({ code: m.code, token: m.token, name: $('nameInput').value.trim() }));
    $('homeErr').textContent = ''; $('lobbyErr').textContent = '';
    return;
  }
  if (m.t === 'clue') { snd.clue(); toast('🔎 ' + m.text); return; }
  if (m.t === 'mission') { openMission(m.mission); return; }
  if (m.t === 'missionResult') {
    closeMission(); toast(m.text);
    if (m.power) snd.power(); else snd.mission();
    return;
  }
  if (m.t === 'event') {
    const ev = m.ev;
    if (ev.text) banner(ev.text);
    if (ev.kind === 'out') snd.reveal();
    if (ev.kind === 'shield' || ev.kind === 'reflect') snd.shield();
    if (ev.kind === 'meeting' || ev.kind === 'timeup') snd.meeting();
    if (ev.kind === 'end') { /* results overlay handles sound */ }
    return;
  }
  if (m.t === 'state') { state = m; render(); }
}

// ------------------------------------------------------------------ lobby UI
function renderLobby() {
  show('lobbyScreen');
  $('lobbyCode').textContent = state.code;
  const mine = myPlayer();
  $('playerList').innerHTML = state.players.filter(p => !p.left).map(p =>
    `<div class="pchip"><span class="dot" style="background:${p.color ? colorHex(p.color) : '#475569'}"></span>${escapeHtml(p.name)}${p.isHost ? ' 👑' : ''}${p.id === myId ? ' (you)' : ''}${p.connected ? '' : ' 📴'}</div>`).join('');
  $('colorGrid').innerHTML = S.COLORS.map(c => {
    const taken = state.takenColors.includes(c.name) && (!mine || mine.color !== c.name);
    return `<div class="swatch ${mine && mine.color === c.name ? 'mine' : ''} ${taken ? 'taken' : ''}" title="${c.name}" data-color="${c.name}" style="background:${c.hex}"></div>`;
  }).join('');
  document.querySelectorAll('.swatch').forEach(el => el.onclick = () => {
    if (el.classList.contains('taken')) return;
    snd.click(); send({ t: 'setColor', color: el.dataset.color });
  });
  const host = isHost();
  $('hostSettings').style.opacity = host ? 1 : .55;
  $('planetSel').value = state.settings.planet;
  $('timeSel').value = String(state.settings.minutes);
  const [lo, hi] = state.humanRange;
  $('humanSel').innerHTML = Array.from({ length: hi - lo + 1 }, (_, i) => `<option>${lo + i}</option>`).join('');
  $('humanSel').value = String(clamp(state.settings.humans, lo, hi));
  ['planetSel', 'timeSel', 'humanSel'].forEach(id => $(id).disabled = !host);
  const n = state.players.filter(p => !p.left).length;
  $('lobbyInfo').textContent = `${S.PLANETS[state.settings.planet].name} · ${state.settings.minutes} min · ${state.settings.humans} human${state.settings.humans > 1 ? 's' : ''} · ${n}/10 players (need 3+)`;
  $('startBtn').style.display = host ? '' : 'none';
  $('startBtn').disabled = n < 3 || state.players.some(p => !p.left && !p.color);
}
function escapeHtml(s) { return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function pushSettings() {
  send({ t: 'settings', planet: $('planetSel').value, minutes: Number($('timeSel').value), humans: Number($('humanSel').value) });
}
['planetSel', 'timeSel', 'humanSel'].forEach(id => $(id).onchange = pushSettings);

$('createBtn').onclick = () => {
  const name = $('nameInput').value.trim();
  if (!name) return $('homeErr').textContent = 'Enter your name first.';
  snd.click(); connect(() => send({ t: 'create', name }));
};
$('joinBtn').onclick = () => {
  const name = $('nameInput').value.trim(), code = $('codeInput').value.trim().toUpperCase();
  if (!name) return $('homeErr').textContent = 'Enter your name first.';
  if (code.length !== 6) return $('homeErr').textContent = 'Enter the 6-letter lobby code.';
  snd.click(); connect(() => send({ t: 'join', code, name }));
};
$('copyBtn').onclick = () => {
  const link = `${location.origin}${location.pathname}?code=${state.code}`;
  navigator.clipboard && navigator.clipboard.writeText(link);
  banner('Invite link copied! Code: ' + state.code, 3000);
};
$('startBtn').onclick = () => { snd.click(); send({ t: 'start' }); };
function leaveToHome() {
  send({ t: 'leave' }); myCode = null; state = null;
  localStorage.removeItem('ayh');
  document.querySelectorAll('.overlay').forEach(el => el.classList.remove('on'));
  show('homeScreen');
}
$('leaveLobbyBtn').onclick = leaveToHome;
$('resultLeaveBtn').onclick = leaveToHome;
$('rematchBtn').onclick = () => { if (isHost()) send({ t: 'rematch' }); else toast('Waiting for the host…'); };

// invite link ?code=XXXXXX
const urlCode = new URLSearchParams(location.search).get('code');
if (urlCode) $('codeInput').value = urlCode.toUpperCase();
const savedGame = JSON.parse(localStorage.getItem('ayh') || 'null');
if (savedGame) { $('rejoinBtn').style.display = ''; $('nameInput').value = savedGame.name || ''; }
$('rejoinBtn').onclick = reconnect;

// ------------------------------------------------------------------ render switch
function render() {
  if (!state) return;
  if (state.phase === 'lobby') {
    document.querySelectorAll('.overlay').forEach(el => el.classList.remove('on'));
    roleShownFor = null; renderLobby(); return;
  }
  show('gameScreen');
  const mine = myPlayer();
  if (mine && mine.visible && (state.phase === 'meeting' || state.phase === 'finalvote')) {
    me.x = mine.x; me.y = mine.y; me.floor = mine.floor; // gathered by server
  }
  if (state.phase === 'playing' && roleShownFor !== state.code + state.settings.minutes + (mine && mine.role)) {
    roleShownFor = state.code + state.settings.minutes + (mine && mine.role);
    if (mine && mine.x !== undefined) { me.x = mine.x; me.y = mine.y; me.floor = mine.floor; }
    showRole(mine);
  }
  $('voteOverlay').classList.toggle('on', state.phase === 'meeting' || state.phase === 'finalvote');
  if (state.phase === 'meeting' || state.phase === 'finalvote') renderVote();
  $('resultOverlay').classList.toggle('on', state.phase === 'ended');
  if (state.phase === 'ended') renderResults();
  updateHud();
}

function showRole(mine) {
  if (!mine) return;
  const human = mine.role === 'human';
  $('roleEmoji').textContent = human ? '🧑' : '👽';
  $('roleTitle').textContent = human ? 'You are a Human!' : 'You are an Alien!';
  $('roleText').textContent = human
    ? 'You are disguised as an alien. Blend in, avoid being revealed, and survive until the final vote!'
    : 'Real aliens only. Collect clues, do missions for powers, and Reveal the disguised humans!';
  $('roleOverlay').classList.add('on');
  snd.mission();
}
$('roleOkBtn').onclick = () => { snd.click(); $('roleOverlay').classList.remove('on'); };

function fmtTime(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function updateHud() {
  const mine = myPlayer(); if (!mine) return;
  $('rolePill').textContent = mine.role === 'human' ? '🧑 Human (disguised)' : '👽 Alien';
  $('floorPill').textContent = `Floor ${me.floor + 1}/3`;
  const room = S.roomAt(state.settings.planet, me.floor, me.x, me.y);
  const alive = state.players.filter(p => p.alive && !p.left).length;
  $('roomPill').textContent = `📍 ${room.name} · 👥 ${alive} alive`;
  $('timerPill').textContent = fmtTime(state.timeLeft);
  $('clueCount').textContent = mine.clues ? mine.clues.length : 0;
  const revealBtn = $('revealBtn');
  if (!mine.alive) { revealBtn.disabled = true; revealBtn.textContent = 'Out 👻'; }
  else if (mine.revealIn > 0) { revealBtn.disabled = true; revealBtn.textContent = `Reveal ${Math.ceil(mine.revealIn / 1000)}s`; }
  else { revealBtn.disabled = false; revealBtn.textContent = 'Reveal!'; }
  const nearStation = nearestStation();
  $('missionBtn').style.display = mine.alive && nearStation ? '' : 'none';
  if (nearStation) $('missionBtn').textContent = `${nearStation.mission.icon} ${nearStation.mission.name}`;
  const b = S.MEETING_BUTTON;
  const nearButton = me.floor === b.floor && Math.hypot(b.x - me.x, b.y - me.y) < 110;
  $('meetingBtn').style.display = mine.alive && nearButton ? '' : 'none';
  $('meetingBtn').textContent = `🚨 Meeting (${mine.meetingsLeft})`;
  const powerBtn = $('powerBtn');
  if (mine.power === 'Speed' || mine.power === 'Invisible') {
    powerBtn.style.display = ''; powerBtn.textContent = `⚡ Use ${mine.power}`;
  } else if (mine.power) {
    powerBtn.style.display = ''; powerBtn.textContent = `🛡️ ${mine.power} ready`;
  } else if (mine.speedIn > 0) { powerBtn.style.display = ''; powerBtn.textContent = `💨 Speed ${Math.ceil(mine.speedIn / 1000)}s`; }
  else if (mine.invisibleIn > 0) { powerBtn.style.display = ''; powerBtn.textContent = `👻 Invisible ${Math.ceil(mine.invisibleIn / 1000)}s`; }
  else powerBtn.style.display = 'none';
}
function nearestStation() {
  if (!state) return null;
  return S.missionStations(state.settings.planet, me.floor)
    .find(s => Math.hypot(s.x - me.x, s.y - me.y) < 90) || null;
}

// ------------------------------------------------------------------ voting / results
function renderVote() {
  const final = state.phase === 'finalvote';
  $('voteTitle').textContent = final ? '⏰ Final vote!' : '🚨 Emergency meeting!';
  $('voteSub').textContent = final ? 'Time is up. Vote out a human — or they escape!' : 'Who is the human? Discuss and vote!';
  $('voteTimer').textContent = fmtTime(state.voteLeft);
  if (votedFor !== undefined && !state.votedIds.includes(myId)) votedFor = undefined;
  $('voteGrid').innerHTML = state.players.filter(p => p.alive && !p.left).map(p => `
    <div class="voteCard ${votedFor === p.id ? 'picked' : ''}" data-id="${p.id}">
      <div class="dot" style="background:${colorHex(p.color)}"></div>
      ${escapeHtml(p.name)}${p.id === myId ? ' (you)' : ''}<br>
      <small>${'📡'.repeat(p.antennae)} ${state.votedIds.includes(p.id) ? '· voted ✓' : ''}</small>
    </div>`).join('');
  document.querySelectorAll('.voteCard').forEach(el => el.onclick = () => {
    votedFor = el.dataset.id; snd.click(); send({ t: 'vote', target: votedFor }); renderVote();
  });
}
$('skipBtn').onclick = () => { votedFor = 'skip'; snd.click(); send({ t: 'vote', target: 'skip' }); };

let resultSounded = false;
function renderResults() {
  const mine = myPlayer();
  const iWon = mine && mine.role === state.winner;
  $('resultEmoji').textContent = iWon ? '🏆' : '💀';
  $('resultTitle').textContent = state.winner === 'alien' ? '👽 Aliens win!' : '🧑 Humans win!';
  $('resultText').textContent = state.winReason + (iWon ? ' You won!' : ' You lost.');
  $('resultList').innerHTML = state.players.filter(p => !p.left).map(p =>
    `<div class="pchip"><span class="dot" style="background:${colorHex(p.color)}"></span>${escapeHtml(p.name)} — ${p.role === 'human' ? '🧑 Human' : '👽 Alien'}${p.alive ? '' : ' (out)'}</div>`).join('');
  $('rematchBtn').textContent = isHost() ? 'Back to lobby' : 'Waiting for host…';
  if (!resultSounded) { resultSounded = true; iWon ? snd.win() : snd.lose(); }
  setTimeout(() => { if (!state || state.phase !== 'ended') resultSounded = false; }, 1000);
}

// ------------------------------------------------------------------ actions
$('revealBtn').onclick = () => { snd.reveal(); send({ t: 'reveal' }); };
$('powerBtn').onclick = () => { snd.power(); send({ t: 'power' }); };
$('meetingBtn').onclick = () => send({ t: 'meeting' });
$('missionBtn').onclick = () => {
  const st = nearestStation();
  if (st) send({ t: 'missionStart', station: st.id });
};
$('cluesBtn').onclick = () => {
  const mine = myPlayer();
  $('clueList').innerHTML = mine && mine.clues && mine.clues.length
    ? mine.clues.map(c => `<li>${escapeHtml(c)}</li>`).join('')
    : '<li>No clues yet. Find the 🔎 clue cards in rooms!</li>';
  $('cluesOverlay').classList.add('on');
};
$('cluesCloseBtn').onclick = () => $('cluesOverlay').classList.remove('on');
$('menuBtn').onclick = () => $('menuOverlay').classList.add('on');
$('resumeBtn').onclick = () => $('menuOverlay').classList.remove('on');
$('soundBtn').onclick = () => {
  muted = !muted;
  $('soundBtn').textContent = muted ? '🔇 Sound off' : '🔊 Sound on';
  if (!muted) snd.click();
};
$('leaveBtn').onclick = () => {
  if (confirm('Leave this game?')) { $('menuOverlay').classList.remove('on'); leaveToHome(); }
};

// ------------------------------------------------------------------ input
window.addEventListener('keydown', e => { keys[e.key.toLowerCase()] = true; });
window.addEventListener('keyup', e => { keys[e.key.toLowerCase()] = false; });

const joy = $('joy'), knob = $('joyKnob');
let joyId = null;
function joyMove(e) {
  const r = joy.getBoundingClientRect();
  const portrait = window.innerHeight > window.innerWidth;
  let dx = e.clientX - (r.left + r.width / 2);
  let dy = e.clientY - (r.top + r.height / 2);
  if (portrait) { const t = dx; dx = dy; dy = -t; } // app is CSS-rotated 90°
  const len = Math.hypot(dx, dy), max = 44;
  if (len > max) { dx = dx / len * max; dy = dy / len * max; }
  knob.style.transform = `translate(${dx}px, ${dy}px)`;
  joyVec = { x: dx / max, y: dy / max };
  if (Math.hypot(joyVec.x, joyVec.y) < 0.18) joyVec = { x: 0, y: 0 };
}
joy.addEventListener('pointerdown', e => { joyId = e.pointerId; joy.setPointerCapture(joyId); joyMove(e); });
joy.addEventListener('pointermove', e => { if (e.pointerId === joyId) joyMove(e); });
const joyEnd = e => { if (e.pointerId === joyId) { joyId = null; joyVec = { x: 0, y: 0 }; knob.style.transform = ''; } };
joy.addEventListener('pointerup', joyEnd);
joy.addEventListener('pointercancel', joyEnd);

// ------------------------------------------------------------------ game loop
const cv = $('cv'), ctx = cv.getContext('2d');
let lastFrame = performance.now(), stairCooldown = 0;
function loop(t) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (t - lastFrame) / 1000); lastFrame = t;
  if (!state || state.phase === 'lobby') return;
  const mine = myPlayer();
  if (state.phase === 'playing' && mine && mine.alive && !$('missionOverlay').classList.contains('on')) {
    let vx = joyVec.x, vy = joyVec.y;
    if (keys['a'] || keys['arrowleft']) vx -= 1;
    if (keys['d'] || keys['arrowright']) vx += 1;
    if (keys['w'] || keys['arrowup']) vy -= 1;
    if (keys['s'] || keys['arrowdown']) vy += 1;
    const len = Math.hypot(vx, vy);
    if (len > 0.01) {
      const speed = S.PLAYER_SPEED * (mine.speedIn > 0 ? 1.55 : 1);
      const dx = vx / Math.max(1, len) * speed * dt;
      const dy = vy / Math.max(1, len) * speed * dt;
      const next = S.slideMove(state.settings.planet, me.floor, me.x, me.y, dx, dy);
      me.x = next.x; me.y = next.y;
      stepTimer -= dt; if (stepTimer <= 0) { snd.step(); stepTimer = 0.34; }
    }
    // stairs
    stairCooldown -= dt;
    if (stairCooldown <= 0) {
      for (const pad of S.stairs(me.floor)) {
        if (Math.hypot(pad.x - me.x, pad.y - me.y) < 52) {
          me.floor += pad.dir; stairCooldown = 1.2; snd.click();
          banner(`Floor ${me.floor + 1}`, 1400);
        }
      }
    }
    if (t - lastSent > 90) {
      lastSent = t;
      send({ t: 'move', x: Math.round(me.x), y: Math.round(me.y), floor: me.floor, seq: ++seq });
    }
  }
  draw();
  drawMinimap();
  if (state.phase === 'meeting' || state.phase === 'finalvote') $('voteTimer').textContent = fmtTime(state.voteLeft);
  if (state.phase === 'playing') { state.timeLeft = Math.max(0, state.timeLeft - dt * 1000); $('timerPill').textContent = fmtTime(state.timeLeft); }
}
requestAnimationFrame(loop);

function drawAlien(x, y, scale, color, antennae, name, isMe, ghost) {
  ctx.save();
  ctx.translate(x, y); ctx.scale(scale, scale);
  if (ghost) ctx.globalAlpha = 0.45;
  ctx.fillStyle = '#0006';
  ctx.beginPath(); ctx.ellipse(0, 26, 20, 7, 0, 0, Math.PI * 2); ctx.fill();
  // antennae
  ctx.strokeStyle = color; ctx.lineWidth = 4; ctx.lineCap = 'round';
  const offs = antennae === 1 ? [0] : antennae === 2 ? [-10, 10] : [-14, 0, 14];
  for (const o of offs) {
    ctx.beginPath(); ctx.moveTo(o * 0.6, -34); ctx.quadraticCurveTo(o, -48, o * 1.15, -56); ctx.stroke();
    ctx.fillStyle = '#fde68a';
    ctx.beginPath(); ctx.arc(o * 1.15, -58, 5, 0, Math.PI * 2); ctx.fill();
  }
  // body + head (one chubby baby alien)
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.ellipse(0, 8, 21, 24, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(0, -20, 24, 21, 0, 0, Math.PI * 2); ctx.fill();
  // belly
  ctx.fillStyle = '#ffffff88';
  ctx.beginPath(); ctx.ellipse(0, 14, 11, 13, 0, 0, Math.PI * 2); ctx.fill();
  // arms + feet
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.ellipse(-23, 6, 7, 12, 0.5, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(23, 6, 7, 12, -0.5, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(-11, 31, 9, 5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(11, 31, 9, 5, 0, 0, Math.PI * 2); ctx.fill();
  // eyes + smile
  ctx.fillStyle = '#111827';
  ctx.beginPath(); ctx.ellipse(-9, -22, 5.5, 7.5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(9, -22, 5.5, 7.5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(-10.5, -25, 2, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(7.5, -25, 2, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#111827'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(0, -13, 6, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
  ctx.restore();
  if (name) {
    ctx.font = `700 ${Math.max(12, 15 * scale)}px system-ui`;
    ctx.textAlign = 'center';
    const w = ctx.measureText(name).width + 16;
    ctx.fillStyle = isMe ? '#f59e0bcc' : '#000a';
    ctx.beginPath(); ctx.roundRect(x - w / 2, y - 92 * scale, w, 24 * scale, 12 * scale); ctx.fill();
    ctx.fillStyle = isMe ? '#111' : '#fff';
    ctx.fillText(name, x, y - 92 * scale + 17 * scale);
  }
}

function draw() {
  const app = $('app');
  const W = app.clientWidth, H = app.clientHeight;
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const planet = S.PLANETS[state.settings.planet];
  ctx.fillStyle = planet.bg; ctx.fillRect(0, 0, W, H);
  const zoom = clamp(H / 350, 0.75, 2.2); // ~350 world units visible height
  const camX = W / 2 - me.x * zoom, camY = H / 2 - me.y * zoom;
  const X = (wx) => camX + wx * zoom, Y = (wy) => camY + wy * zoom;
  const rooms = S.roomsFor(state.settings.planet, me.floor);

  // floor disc + corridor ring + hub
  ctx.fillStyle = planet.floor;
  ctx.beginPath(); ctx.arc(X(0), Y(0), S.WORLD_R * zoom, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = planet.corridor; ctx.lineWidth = 150 * zoom;
  ctx.beginPath(); ctx.arc(X(0), Y(0), 400 * zoom, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = planet.hub;
  ctx.beginPath(); ctx.arc(X(0), Y(0), S.HUB_R * zoom, 0, Math.PI * 2); ctx.fill();

  // rooms
  for (const room of rooms) {
    ctx.save();
    ctx.translate(X(room.cx), Y(room.cy)); ctx.rotate(room.angle);
    ctx.fillStyle = planet.room;
    ctx.strokeStyle = planet.wall; ctx.lineWidth = 7 * zoom;
    ctx.beginPath();
    if (room.shape === 'wedge') {
      // pointed wedge: tip toward hub (-x in local space), wide arc outside
      ctx.moveTo(-room.r * 1.05 * zoom, 0);
      ctx.quadraticCurveTo(-room.r * 0.2 * zoom, -room.r * zoom, room.r * 0.75 * zoom, -room.r * 0.72 * zoom);
      ctx.quadraticCurveTo(room.r * 1.05 * zoom, 0, room.r * 0.75 * zoom, room.r * 0.72 * zoom);
      ctx.quadraticCurveTo(-room.r * 0.2 * zoom, room.r * zoom, -room.r * 1.05 * zoom, 0);
    } else {
      ctx.ellipse(0, 0, room.rx * zoom, room.ry * zoom, 0, 0, Math.PI * 2);
    }
    ctx.fill(); ctx.stroke();
    ctx.restore();
    // door opening: punch a gap in the wall + glowing posts
    const dp = S.doorPoint(room);
    ctx.fillStyle = planet.corridor;
    ctx.beginPath(); ctx.arc(X(dp.x), Y(dp.y), 46 * zoom, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = planet.accent;
    const perp = room.angle + Math.PI / 2;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(X(dp.x + Math.cos(perp) * 48 * s), Y(dp.y + Math.sin(perp) * 48 * s), 9 * zoom, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = planet.text;
    ctx.font = `800 ${Math.max(13, 21 * zoom)}px system-ui`;
    ctx.textAlign = 'center';
    ctx.globalAlpha = 0.75;
    ctx.fillText(room.name, X(room.cx), Y(room.cy) - 70 * zoom);
    ctx.globalAlpha = 1;
  }
  // outer wall
  ctx.strokeStyle = planet.wall; ctx.lineWidth = 10 * zoom;
  ctx.beginPath(); ctx.arc(X(0), Y(0), S.WORLD_R * zoom, 0, Math.PI * 2); ctx.stroke();

  // stairs + meeting button
  for (const pad of S.stairs(me.floor)) {
    ctx.fillStyle = '#0ea5e9cc';
    ctx.beginPath(); ctx.arc(X(pad.x), Y(pad.y), 52 * zoom, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = `800 ${18 * zoom}px system-ui`; ctx.textAlign = 'center';
    ctx.fillText(pad.label, X(pad.x), Y(pad.y) + 6 * zoom);
  }
  if (me.floor === S.MEETING_BUTTON.floor) {
    ctx.fillStyle = '#dc2626';
    ctx.beginPath(); ctx.arc(X(0), Y(0), 46 * zoom, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 4 * zoom; ctx.stroke();
    ctx.font = `${34 * zoom}px system-ui`; ctx.textAlign = 'center';
    ctx.fillText('🚨', X(0), Y(0) + 12 * zoom);
  }
  // clue spots + mission stations
  ctx.textAlign = 'center';
  for (const spot of S.clueSpots(state.settings.planet, me.floor)) {
    ctx.fillStyle = '#facc15';
    ctx.beginPath(); ctx.arc(X(spot.x), Y(spot.y), 24 * zoom, 0, Math.PI * 2); ctx.fill();
    ctx.font = `${26 * zoom}px system-ui`;
    ctx.fillText('🔎', X(spot.x), Y(spot.y) + 9 * zoom);
  }
  for (const st of S.missionStations(state.settings.planet, me.floor)) {
    ctx.fillStyle = '#7c3aed';
    ctx.beginPath(); ctx.arc(X(st.x), Y(st.y), 34 * zoom, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 3 * zoom; ctx.stroke();
    ctx.font = `${32 * zoom}px system-ui`;
    ctx.fillText(st.mission.icon, X(st.x), Y(st.y) + 11 * zoom);
  }

  // players (server already fog-filters visibility)
  const sorted = [...state.players].sort((a, b) => (a.y || 0) - (b.y || 0));
  for (const p of sorted) {
    if (!p.visible || p.left || p.floor !== me.floor) continue;
    const isMe = p.id === myId;
    const px = isMe ? me.x : p.x, py = isMe ? me.y : p.y;
    if (px === undefined) continue;
    if (isMe) {
      ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(X(px), Y(py) + 34 * zoom, 30 * zoom, 10 * zoom, 0, 0, Math.PI * 2); ctx.stroke();
    }
    drawAlien(X(px), Y(py), zoom * 0.95, colorHex(p.color), p.antennae, p.name, isMe, !p.alive);
    if (!p.alive) {
      ctx.font = `${30 * zoom}px system-ui`; ctx.textAlign = 'center';
      ctx.fillText(p.role === 'human' ? '🧑' : '👻', X(px), Y(py) - 66 * zoom);
    }
  }

  // fog of war
  const fogR = S.VISION_R * zoom;
  const grad = ctx.createRadialGradient(W / 2, H / 2, fogR * 0.55, W / 2, H / 2, fogR);
  grad.addColorStop(0, 'rgba(2,6,23,0)');
  grad.addColorStop(1, 'rgba(2,6,23,0.97)');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
}

function drawMinimap() {
  const mm = $('minimap'), g = mm.getContext('2d');
  const planet = S.PLANETS[state.settings.planet];
  const c = 104, scale = 100 / S.WORLD_R;
  g.clearRect(0, 0, 208, 208);
  g.fillStyle = planet.floor;
  g.beginPath(); g.arc(c, c, 100, 0, Math.PI * 2); g.fill();
  for (const room of S.roomsFor(state.settings.planet, me.floor)) {
    g.fillStyle = planet.room;
    g.beginPath();
    g.ellipse(c + room.cx * scale, c + room.cy * scale, room.rx * scale, room.ry * scale, room.angle, 0, Math.PI * 2);
    g.fill();
    const dp = S.doorPoint(room);
    g.fillStyle = planet.accent;
    g.beginPath(); g.arc(c + dp.x * scale, c + dp.y * scale, 4, 0, Math.PI * 2); g.fill();
  }
  g.fillStyle = planet.hub;
  g.beginPath(); g.arc(c, c, S.HUB_R * scale, 0, Math.PI * 2); g.fill();
  for (const st of S.missionStations(state.settings.planet, me.floor)) {
    g.fillStyle = '#a855f7';
    g.beginPath(); g.arc(c + st.x * scale, c + st.y * scale, 5, 0, Math.PI * 2); g.fill();
  }
  const mine = myPlayer();
  g.fillStyle = mine ? colorHex(mine.color) : '#fff';
  g.strokeStyle = '#fff'; g.lineWidth = 2;
  g.beginPath(); g.arc(c + me.x * scale, c + me.y * scale, 7, 0, Math.PI * 2); g.fill(); g.stroke();
}

// ------------------------------------------------------------------ missions
let missionTimers = [];
function closeMission() {
  missionTimers.forEach(clearTimeout); missionTimers = [];
  $('missionOverlay').classList.remove('on');
}
$('missionCancelBtn').onclick = () => { send({ t: 'missionCancel' }); closeMission(); };
function missionDone() { send({ t: 'missionDone' }); }

function openMission(mission) {
  closeMission();
  $('missionOverlay').classList.add('on');
  $('missionTitle').textContent = `${mission.icon} ${mission.name}`;
  const body = $('missionBody'); body.innerHTML = '';
  const text = $('missionText');
  const later = (fn, ms) => missionTimers.push(setTimeout(fn, ms));

  if (mission.id === 'language' || mission.id === 'ufo') {
    const symbols = mission.id === 'language' ? ['👽', '🛸', '🌙', '⭐', '🪐', '☄️'] : ['🔩', '⚙️', '🔋', '📡', '💡', '🚀'];
    const seqArr = Array.from({ length: 6 }, () => Math.floor(Math.random() * symbols.length));
    text.textContent = mission.id === 'language' ? 'Watch the alien symbols, then repeat them!' : 'Watch the UFO parts light up, then tap them in order!';
    const tiles = symbols.map((s, i) => {
      const d = document.createElement('div'); d.className = 'mtile'; d.textContent = s;
      body.appendChild(d); return d;
    });
    const grid = document.createElement('div'); grid.className = 'mgrid';
    tiles.forEach(t => grid.appendChild(t)); body.appendChild(grid);
    let input = [], accepting = false;
    seqArr.forEach((idx, i) => {
      later(() => tiles[idx].classList.add('lit'), 500 + i * 520);
      later(() => tiles[idx].classList.remove('lit'), 500 + i * 520 + 380);
    });
    later(() => { accepting = true; text.textContent = 'Your turn — repeat the sequence!'; }, 500 + seqArr.length * 520);
    tiles.forEach((tile, i) => tile.onclick = () => {
      if (!accepting) return;
      snd.click();
      if (i === seqArr[input.length]) {
        input.push(i); tile.classList.add('done');
        later(() => tile.classList.remove('done'), 250);
        if (input.length === seqArr.length) missionDone();
      } else { input = []; text.textContent = 'Wrong! Start the sequence again.'; beep(180, .25, 'square', .12); }
    });
  }
  else if (mission.id === 'antenna') {
    text.textContent = 'Tap STOP when the needle is in the green zone. Do it 4 times — it gets faster!';
    body.innerHTML = '<div style="position:relative;height:34px;background:#334155;border-radius:10px;margin:16px 0;overflow:hidden">' +
      '<div id="zone" style="position:absolute;top:0;bottom:0;background:#22c55e"></div>' +
      '<div id="needle" style="position:absolute;top:0;bottom:0;width:6px;background:#fff"></div></div>' +
      '<div class="row"><button id="stopBtn">STOP</button></div><p id="antInfo"></p>';
    let hits = 0, pos = 0, dir = 1, speed = 1.15, zoneW = 0.19, zoneX = 0.4, running = true, last = performance.now();
    const place = () => { zoneX = Math.random() * (1 - zoneW); $('zone').style.left = zoneX * 100 + '%'; $('zone').style.width = zoneW * 100 + '%'; };
    place();
    const tick = (t) => {
      if (!running || !$('missionOverlay').classList.contains('on')) return;
      pos += dir * speed * (t - last) / 1000; last = t;
      if (pos > 1) { pos = 1; dir = -1; } if (pos < 0) { pos = 0; dir = 1; }
      const n = $('needle'); if (n) n.style.left = `calc(${pos * 100}% - 3px)`;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    $('antInfo').textContent = 'Hits: 0 / 4';
    $('stopBtn').onclick = () => {
      if (pos >= zoneX && pos <= zoneX + zoneW) {
        hits++; snd.click(); speed += 0.35; zoneW = Math.max(0.10, zoneW - 0.03); place();
        $('antInfo').textContent = `Hits: ${hits} / 4`;
        if (hits >= 4) { running = false; missionDone(); }
      } else { beep(180, .25, 'square', .12); $('antInfo').textContent = `Missed! Hits: ${hits} / 4`; }
    };
  }
  else if (mission.id === 'stars') {
    text.textContent = 'Catch 10 falling stars! Tap them before they disappear.';
    body.innerHTML = '<div id="starsArea"></div><p id="starInfo">Caught: 0 / 10</p>';
    let caught = 0;
    const area = $('starsArea');
    const spawn = () => {
      if (caught >= 10 || !$('missionOverlay').classList.contains('on')) return;
      const s = document.createElement('div');
      s.className = 'star'; s.textContent = '⭐';
      s.style.left = Math.random() * 88 + '%'; s.style.top = '-40px';
      area.appendChild(s);
      const fall = 1500 + Math.random() * 700, t0 = performance.now();
      const anim = (t) => {
        if (!s.isConnected) return;
        const p = (t - t0) / fall;
        s.style.top = (-40 + p * 290) + 'px';
        if (p < 1) requestAnimationFrame(anim); else s.remove();
      };
      requestAnimationFrame(anim);
      s.onclick = () => {
        s.remove(); caught++; snd.click();
        $('starInfo').textContent = `Caught: ${caught} / 10`;
        if (caught >= 10) missionDone();
      };
      later(spawn, 520);
    };
    spawn(); later(spawn, 260);
  }
  else if (mission.id === 'feed') {
    const foods = ['🍎', '🍌', '🍇', '🍓', '🥕'];
    let round = 0;
    text.textContent = 'Feed the baby alien the food it asks for. 4 rounds!';
    const ask = document.createElement('div'); ask.style.fontSize = '54px'; body.appendChild(ask);
    const grid = document.createElement('div'); grid.className = 'mgrid'; body.appendChild(grid);
    const info = document.createElement('p'); body.appendChild(info);
    let want = 0;
    const next = () => {
      want = Math.floor(Math.random() * foods.length);
      ask.textContent = '👶👽 wants ' + foods[want];
      info.textContent = `Round ${round + 1} / 4`;
      grid.innerHTML = '';
      foods.forEach((f, i) => {
        const d = document.createElement('div'); d.className = 'mtile'; d.textContent = f;
        d.onclick = () => {
          if (i === want) { snd.click(); round++; if (round >= 4) missionDone(); else next(); }
          else { beep(180, .25, 'square', .12); info.textContent = 'Wrong food! Try again.'; }
        };
        grid.appendChild(d);
      });
    };
    next();
  }
  else if (mission.id === 'signal') {
    text.textContent = 'Hold the button to send the signal. Keep holding until the bar is full — do not let go!';
    body.innerHTML = '<progress id="sigBar" value="0" max="100"></progress>' +
      '<div class="row"><button id="holdBtn">📶 HOLD</button></div>';
    let val = 0, holding = false, last = performance.now();
    const btn = $('holdBtn');
    btn.addEventListener('pointerdown', e => { e.preventDefault(); holding = true; });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => btn.addEventListener(ev, () => holding = false));
    const tick = (t) => {
      if (!$('missionOverlay').classList.contains('on')) return;
      const dt = (t - last) / 1000; last = t;
      val = clamp(val + (holding ? 17 : -26) * dt, 0, 100);
      const bar = $('sigBar'); if (bar) bar.value = val;
      if (val >= 100) { missionDone(); return; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}
