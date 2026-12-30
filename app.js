'use strict';
const S = window.Shared;
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Fit the (possibly CSS-rotated) stage to the *visible* viewport. Android
// browsers report 100vh including area hidden behind browser chrome, which
// clipped the rotated stage; visualViewport gives the real visible size.
function fitStage() {
  const vv = window.visualViewport;
  // Exact (unrounded) visible size + offset so the stage fills the visible
  // viewport edge-to-edge with no dark bars, even as browser chrome shows/hides.
  const w = vv ? vv.width : window.innerWidth;
  const h = vv ? vv.height : window.innerHeight;
  const st = document.documentElement.style;
  st.setProperty('--vw', w + 'px');
  st.setProperty('--vh', h + 'px');
  st.setProperty('--vvx', (vv ? vv.offsetLeft : 0) + 'px');
  st.setProperty('--vvy', (vv ? vv.offsetTop : 0) + 'px');
}
fitStage();
window.addEventListener('resize', fitStage);
window.addEventListener('orientationchange', () => setTimeout(fitStage, 60));
document.addEventListener('fullscreenchange', () => { setTimeout(fitStage, 60); updateFsLabels(); });
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', fitStage);
  window.visualViewport.addEventListener('scroll', fitStage);
}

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
  // Home/lobby: normal portrait (keyboard matches). Gameplay only: landscape-rotated.
  document.body.classList.toggle('in-game', id === 'gameScreen');
  if (id !== 'gameScreen' && document.activeElement && document.activeElement.tagName === 'INPUT') document.activeElement.blur();
}
// Keep the focused name/code field visible above the portrait keyboard.
document.querySelectorAll('#nameInput, #codeInput').forEach(el => {
  el.addEventListener('focus', () => setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 350));
});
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
$('nameInput').addEventListener('keydown', e => { if (e.key === 'Enter') ($('codeInput').value.trim() ? $('joinBtn') : $('createBtn')).click(); });
$('codeInput').addEventListener('keydown', e => { if (e.key === 'Enter') $('joinBtn').click(); });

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
// Fullscreen ONLY on explicit button tap (never auto, no orientation lock —
// that blanked her webview before). Graceful fallback if unsupported/blocked.
function updateFsLabels() {
  const label = document.fullscreenElement ? '⛶ Exit fullscreen' : '⛶ Fullscreen';
  const b1 = $('fsBtn'), b2 = $('fsBtn2');
  if (b1) b1.textContent = label;
  if (b2) b2.textContent = label;
}
async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) { await document.exitFullscreen(); return; }
    const el = document.documentElement;
    if (!el.requestFullscreen) throw new Error('unsupported');
    try { await el.requestFullscreen({ navigationUI: 'hide' }); }
    catch (e) { await el.requestFullscreen(); }
  } catch (e) {
    const msg = 'Fullscreen is not available in this browser — the game still fills the screen.';
    $('homeErr').textContent = msg; toast(msg);
  }
  updateFsLabels(); setTimeout(fitStage, 80);
}
$('fsBtn').onclick = toggleFullscreen;
$('fsBtn2').onclick = toggleFullscreen;
updateFsLabels();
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
  const len = Math.hypot(dx, dy), max = Math.max(38, r.width / 2 - 8);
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
  ctx.strokeStyle = 'rgba(0,0,0,0.20)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.ellipse(0, 8, 21, 24, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.ellipse(0, -20, 24, 21, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = 'rgba(244,114,182,0.55)';
  ctx.beginPath(); ctx.ellipse(-16, -12, 5, 3.5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(16, -12, 5, 3.5, 0, 0, Math.PI * 2); ctx.fill();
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
    const fs = Math.max(12, Math.min(16, 17 * scale));
    ctx.font = `700 ${fs}px system-ui`;
    ctx.textAlign = 'center';
    const w = ctx.measureText(name).width + 16, ph = fs + 8;
    const py = y - 68 * scale - ph;
    ctx.fillStyle = isMe ? '#f59e0bcc' : '#000a';
    ctx.beginPath(); ctx.roundRect(x - w / 2, py, w, ph, ph / 2); ctx.fill();
    ctx.fillStyle = isMe ? '#111' : '#fff';
    ctx.fillText(name, x, py + fs + 3);
  }
}

// deterministic pseudo-random for decorations (stable per planet/floor/room)
function seeded(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function roomPath(room, zoom, k) {
  k = k || 1;
  ctx.beginPath();
  if (room.shape === 'wedge') {
    ctx.moveTo(-room.r * 1.05 * zoom * k, 0);
    ctx.quadraticCurveTo(-room.r * 0.2 * zoom * k, -room.r * zoom * k, room.r * 0.75 * zoom * k, -room.r * 0.72 * zoom * k);
    ctx.quadraticCurveTo(room.r * 1.05 * zoom * k, 0, room.r * 0.75 * zoom * k, room.r * 0.72 * zoom * k);
    ctx.quadraticCurveTo(-room.r * 0.2 * zoom * k, room.r * zoom * k, -room.r * 1.05 * zoom * k, 0);
  } else {
    ctx.ellipse(0, 0, room.rx * zoom * k, room.ry * zoom * k, 0, 0, Math.PI * 2);
  }
}

function draw() {
  const app = $('app');
  const W = app.clientWidth, H = app.clientHeight;
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const planetKey = state.settings.planet;
  const planet = S.PLANETS[planetKey];
  ctx.fillStyle = planet.bg; ctx.fillRect(0, 0, W, H);
  // Close camera like the Muse version: on a phone ~325 world units of height
  // visible (~half the old visible width — part of one room, not the whole
  // hall); desktop a bit wider. Character ~1/6 of screen height (below).
  const viewH = clamp(H * 0.9, 300, 520);
  const zoom = H / viewH;
  const camX = W / 2 - me.x * zoom, camY = H / 2 - me.y * zoom;
  const X = (wx) => camX + wx * zoom, Y = (wy) => camY + wy * zoom;
  const onScreen = (wx, wy, m) => { const sx = X(wx), sy = Y(wy); return sx > -m && sx < W + m && sy > -m && sy < H + m; };
  const rooms = S.roomsFor(planetKey, me.floor);
  const seedBase = (planetKey === 'zorvia' ? 11 : planetKey === 'lunaris' ? 101 : 1009) + me.floor * 7919;

  // ---- floor disc with patterned bands
  ctx.save();
  ctx.beginPath(); ctx.arc(X(0), Y(0), S.WORLD_R * zoom, 0, Math.PI * 2); ctx.clip();
  ctx.fillStyle = planet.floor; ctx.fillRect(0, 0, W, H);
  for (let r = S.WORLD_R; r > 0; r -= 106) {
    ctx.fillStyle = ((r / 106) | 0) % 2 ? planet.floorAlt : planet.floor;
    ctx.globalAlpha = 0.55;
    ctx.beginPath(); ctx.arc(X(0), Y(0), r * zoom, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // radial seams
  ctx.strokeStyle = planet.wall; ctx.globalAlpha = 0.14; ctx.lineWidth = Math.max(1, 2 * zoom);
  for (let i = 0; i < 16; i++) {
    const a = i / 16 * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(X(Math.cos(a) * S.HUB_R), Y(Math.sin(a) * S.HUB_R));
    ctx.lineTo(X(Math.cos(a) * S.WORLD_R), Y(Math.sin(a) * S.WORLD_R));
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // ---- themed floor decorations
  const rnd = seeded(seedBase);
  for (let i = 0; i < 240; i++) {
    const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * (S.WORLD_R - 30);
    const wx = Math.cos(a) * d, wy = Math.sin(a) * d, s = 0.6 + rnd();
    if (!onScreen(wx, wy, 60)) continue;
    const sx = X(wx), sy = Y(wy);
    if (planetKey === 'zorvia') {
      if (i % 5 === 0) { // ice crack
        ctx.strokeStyle = '#ffffffaa'; ctx.lineWidth = Math.max(1, 1.6 * zoom);
        ctx.beginPath(); ctx.moveTo(sx, sy);
        let px = sx, py = sy;
        for (let j = 0; j < 3; j++) { px += (rnd() - 0.5) * 46 * zoom; py += (rnd() - 0.5) * 46 * zoom; ctx.lineTo(px, py); }
        ctx.stroke();
      } else { // sparkle
        ctx.fillStyle = '#ffffffcc';
        ctx.beginPath(); ctx.arc(sx, sy, 2.2 * zoom * s, 0, Math.PI * 2); ctx.fill();
      }
    } else if (planetKey === 'lunaris') {
      if (i % 4 === 0) { // crater
        const cr = (14 + rnd() * 26) * zoom;
        ctx.fillStyle = planet.decor; ctx.globalAlpha = 0.5;
        ctx.beginPath(); ctx.arc(sx, sy, cr, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 0.65; ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = Math.max(1, 2.5 * zoom);
        ctx.beginPath(); ctx.arc(sx, sy, cr, Math.PI * 0.9, Math.PI * 1.9); ctx.stroke();
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = '#e2e8f0aa';
        ctx.beginPath(); ctx.arc(sx, sy, 1.8 * zoom * s, 0, Math.PI * 2); ctx.fill();
      }
    } else {
      if (i % 16 === 0) { // nebula glow blob
        const gr = ctx.createRadialGradient(sx, sy, 0, sx, sy, 90 * zoom * s);
        gr.addColorStop(0, i % 32 === 0 ? 'rgba(244,114,182,0.30)' : 'rgba(56,189,248,0.26)');
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = gr;
        ctx.beginPath(); ctx.arc(sx, sy, 90 * zoom * s, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = i % 7 === 0 ? '#fde68a' : '#ffffffcc'; // star
      const sr = (i % 7 === 0 ? 3 : 1.9) * zoom * s;
      ctx.beginPath();
      ctx.moveTo(sx, sy - sr * 2); ctx.lineTo(sx + sr * 0.6, sy - sr * 0.6); ctx.lineTo(sx + sr * 2, sy);
      ctx.lineTo(sx + sr * 0.6, sy + sr * 0.6); ctx.lineTo(sx, sy + sr * 2); ctx.lineTo(sx - sr * 0.6, sy + sr * 0.6);
      ctx.lineTo(sx - sr * 2, sy); ctx.lineTo(sx - sr * 0.6, sy - sr * 0.6);
      ctx.closePath(); ctx.fill();
    }
  }

  // ---- ring corridor between hub and rooms
  ctx.strokeStyle = planet.corridor; ctx.lineWidth = 138 * zoom;
  ctx.beginPath(); ctx.arc(X(0), Y(0), 318 * zoom, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = planet.accent; ctx.globalAlpha = 0.5;
  ctx.lineWidth = Math.max(1.5, 3 * zoom); ctx.setLineDash([16 * zoom, 14 * zoom]);
  ctx.beginPath(); ctx.arc(X(0), Y(0), 318 * zoom, 0, Math.PI * 2); ctx.stroke();
  ctx.setLineDash([]); ctx.globalAlpha = 1;

  // ---- central hall
  const hubGrad = ctx.createRadialGradient(X(0), Y(0), 10, X(0), Y(0), S.HUB_R * zoom);
  hubGrad.addColorStop(0, planet.hub); hubGrad.addColorStop(1, planet.corridor);
  ctx.fillStyle = hubGrad;
  ctx.beginPath(); ctx.arc(X(0), Y(0), S.HUB_R * zoom, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = planet.wall; ctx.globalAlpha = 0.55; ctx.lineWidth = Math.max(2, 4 * zoom);
  ctx.beginPath(); ctx.arc(X(0), Y(0), S.HUB_R * zoom, 0, Math.PI * 2); ctx.stroke();
  ctx.globalAlpha = 0.35; ctx.lineWidth = Math.max(1, 2 * zoom);
  for (const rr of [0.72, 0.45]) {
    ctx.beginPath(); ctx.arc(X(0), Y(0), S.HUB_R * rr * zoom, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.globalAlpha = 1;
  if (onScreen(0, 0, 300)) {
    ctx.font = `${34 * zoom}px system-ui`; ctx.textAlign = 'center';
    ctx.globalAlpha = 0.8;
    ctx.fillText(planet.icon, X(0), Y(-S.HUB_R * 0.62) + 12 * zoom);
    ctx.globalAlpha = 1;
  }
  ctx.restore(); // unclip floor

  // ---- rooms
  for (const room of rooms) {
    if (!onScreen(room.cx, room.cy, 340 * zoom)) continue;
    ctx.save();
    ctx.translate(X(room.cx), Y(room.cy)); ctx.rotate(room.angle);
    ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 14 * zoom; ctx.shadowOffsetY = 5 * zoom;
    const rg = ctx.createRadialGradient(0, 0, 10, 0, 0, room.rx * zoom);
    rg.addColorStop(0, planet.room); rg.addColorStop(1, planet.floorAlt);
    ctx.fillStyle = rg;
    roomPath(room, zoom); ctx.fill();
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    // interior decorations, clipped to the room
    ctx.save(); roomPath(room, zoom); ctx.clip();
    const rr2 = seeded(seedBase + room.idx * 131);
    for (let i = 0; i < 26; i++) {
      const lx = (rr2() - 0.5) * 1.7 * room.rx * zoom, ly = (rr2() - 0.5) * 1.7 * room.ry * zoom;
      const s = 0.6 + rr2();
      if (planetKey === 'zorvia') {
        if (i % 4 === 0) { // crystal shard
          ctx.fillStyle = 'rgba(56,189,248,0.75)';
          ctx.beginPath();
          ctx.moveTo(lx, ly - 22 * zoom * s); ctx.lineTo(lx + 8 * zoom * s, ly + 8 * zoom * s);
          ctx.lineTo(lx - 8 * zoom * s, ly + 8 * zoom * s); ctx.closePath(); ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.8)';
          ctx.beginPath();
          ctx.moveTo(lx, ly - 22 * zoom * s); ctx.lineTo(lx + 3 * zoom * s, ly + 8 * zoom * s);
          ctx.lineTo(lx - 3 * zoom * s, ly + 8 * zoom * s); ctx.closePath(); ctx.fill();
        } else {
          ctx.fillStyle = 'rgba(125,211,252,0.5)';
          ctx.beginPath(); ctx.arc(lx, ly, 3 * zoom * s, 0, Math.PI * 2); ctx.fill();
        }
      } else if (planetKey === 'lunaris') {
        if (i % 5 === 0) { // moon rock
          ctx.fillStyle = 'rgba(100,116,139,0.85)';
          ctx.beginPath(); ctx.ellipse(lx, ly, 13 * zoom * s, 9 * zoom * s, rr2() * 3, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = 'rgba(203,213,225,0.5)';
          ctx.beginPath(); ctx.ellipse(lx - 3 * zoom, ly - 3 * zoom, 6 * zoom * s, 4 * zoom * s, 0, 0, Math.PI * 2); ctx.fill();
        } else {
          ctx.fillStyle = 'rgba(253,230,138,0.65)';
          ctx.beginPath(); ctx.arc(lx, ly, 2.4 * zoom * s, 0, Math.PI * 2); ctx.fill();
        }
      } else {
        if (i % 5 === 0) { // glowing orb
          const og = ctx.createRadialGradient(lx, ly, 0, lx, ly, 20 * zoom * s);
          og.addColorStop(0, 'rgba(244,114,182,0.85)'); og.addColorStop(1, 'rgba(244,114,182,0)');
          ctx.fillStyle = og;
          ctx.beginPath(); ctx.arc(lx, ly, 20 * zoom * s, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#fff';
          ctx.beginPath(); ctx.arc(lx, ly, 3.5 * zoom * s, 0, Math.PI * 2); ctx.fill();
        } else {
          ctx.fillStyle = 'rgba(255,255,255,0.75)';
          ctx.beginPath(); ctx.arc(lx, ly, 2.2 * zoom * s, 0, Math.PI * 2); ctx.fill();
        }
      }
    }
    ctx.restore();
    // inner trim + wall
    ctx.strokeStyle = planet.accent; ctx.globalAlpha = 0.45; ctx.lineWidth = Math.max(1.5, 3 * zoom);
    roomPath(room, zoom, 0.9); ctx.stroke(); ctx.globalAlpha = 1;
    ctx.strokeStyle = planet.wall; ctx.lineWidth = Math.max(3, 6.5 * zoom);
    roomPath(room, zoom); ctx.stroke();
    ctx.restore();

    // door opening: gap in the wall, glowing threshold + posts
    const dp = S.doorPoint(room);
    ctx.fillStyle = planet.corridor;
    ctx.beginPath(); ctx.arc(X(dp.x), Y(dp.y), 42 * zoom, 0, Math.PI * 2); ctx.fill();
    const perp = room.angle + Math.PI / 2;
    ctx.strokeStyle = planet.accent; ctx.lineWidth = Math.max(2.5, 5 * zoom); ctx.lineCap = 'round';
    ctx.shadowColor = planet.accent; ctx.shadowBlur = 10 * zoom;
    ctx.beginPath();
    ctx.moveTo(X(dp.x + Math.cos(perp) * 44), Y(dp.y + Math.sin(perp) * 44));
    ctx.lineTo(X(dp.x - Math.cos(perp) * 44), Y(dp.y - Math.sin(perp) * 44));
    ctx.stroke();
    ctx.fillStyle = planet.accent;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(X(dp.x + Math.cos(perp) * 46 * s), Y(dp.y + Math.sin(perp) * 46 * s), Math.max(3, 7.5 * zoom), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
    // room name label with pill
    const labelY = Y(room.cy) - 62 * zoom;
    ctx.font = `800 ${clamp(18 * zoom, 12, 20)}px system-ui`;
    ctx.textAlign = 'center';
    const tw = ctx.measureText(room.name).width + 20;
    ctx.fillStyle = planetKey === 'zorvia' ? 'rgba(255,255,255,0.72)' : 'rgba(2,6,23,0.55)';
    ctx.beginPath(); ctx.roundRect(X(room.cx) - tw / 2, labelY - clamp(18 * zoom, 12, 20), tw, clamp(18 * zoom, 12, 20) + 9, 999); ctx.fill();
    ctx.fillStyle = planet.text;
    ctx.fillText(room.name, X(room.cx), labelY);
  }
  // outer wall
  ctx.strokeStyle = planet.wall; ctx.lineWidth = Math.max(4, 9 * zoom);
  ctx.beginPath(); ctx.arc(X(0), Y(0), S.WORLD_R * zoom, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = planet.accent; ctx.globalAlpha = 0.5; ctx.lineWidth = Math.max(1.5, 3 * zoom);
  ctx.beginPath(); ctx.arc(X(0), Y(0), (S.WORLD_R - 16) * zoom, 0, Math.PI * 2); ctx.stroke();
  ctx.globalAlpha = 1;

  // ---- stairs + meeting button (reasonable size)
  for (const pad of S.stairs(me.floor)) {
    if (!onScreen(pad.x, pad.y, 120)) continue;
    ctx.fillStyle = 'rgba(14,165,233,0.9)';
    ctx.shadowColor = 'rgba(14,165,233,0.8)'; ctx.shadowBlur = 12 * zoom;
    ctx.beginPath(); ctx.arc(X(pad.x), Y(pad.y), 36 * zoom, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(2, 3 * zoom); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = `800 ${clamp(16 * zoom, 11, 18)}px system-ui`; ctx.textAlign = 'center';
    ctx.fillText(pad.label, X(pad.x), Y(pad.y) + 6 * zoom);
  }
  if (me.floor === S.MEETING_BUTTON.floor && onScreen(0, 0, 120)) {
    ctx.fillStyle = '#dc2626';
    ctx.shadowColor = 'rgba(220,38,38,0.8)'; ctx.shadowBlur = 12 * zoom;
    ctx.beginPath(); ctx.arc(X(0), Y(0), 34 * zoom, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(2, 3.5 * zoom); ctx.stroke();
    ctx.font = `${26 * zoom}px system-ui`; ctx.textAlign = 'center';
    ctx.fillText('🚨', X(0), Y(0) + 9 * zoom);
  }
  // ---- clue spots + mission stations
  ctx.textAlign = 'center';
  for (const spot of S.clueSpots(planetKey, me.floor)) {
    if (!onScreen(spot.x, spot.y, 80)) continue;
    ctx.fillStyle = '#facc15';
    ctx.shadowColor = 'rgba(250,204,21,0.9)'; ctx.shadowBlur = 10 * zoom;
    ctx.beginPath(); ctx.arc(X(spot.x), Y(spot.y), 19 * zoom, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1.5, 2.5 * zoom); ctx.stroke();
    ctx.font = `${20 * zoom}px system-ui`;
    ctx.fillText('🔎', X(spot.x), Y(spot.y) + 7 * zoom);
  }
  for (const st of S.missionStations(planetKey, me.floor)) {
    if (!onScreen(st.x, st.y, 90)) continue;
    ctx.fillStyle = '#7c3aed';
    ctx.shadowColor = 'rgba(168,85,247,0.9)'; ctx.shadowBlur = 12 * zoom;
    ctx.beginPath(); ctx.arc(X(st.x), Y(st.y), 27 * zoom, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(2, 3 * zoom); ctx.stroke();
    ctx.font = `${25 * zoom}px system-ui`;
    ctx.fillText(st.mission.icon, X(st.x), Y(st.y) + 9 * zoom);
  }

  // ---- players (server already fog-filters visibility)
  const charScale = clamp(H / 560, 0.55, 1.05); // alien ~94*scale px ≈ 1/6 of screen height
  const sorted = [...state.players].sort((a, b) => (a.y || 0) - (b.y || 0));
  for (const p of sorted) {
    if (!p.visible || p.left || p.floor !== me.floor) continue;
    const isMe = p.id === myId;
    const px = isMe ? me.x : p.x, py = isMe ? me.y : p.y;
    if (px === undefined) continue;
    if (isMe) {
      ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(X(px), Y(py) + 27 * charScale, 25 * charScale, 8 * charScale, 0, 0, Math.PI * 2); ctx.stroke();
    }
    drawAlien(X(px), Y(py), charScale, colorHex(p.color), p.antennae, p.name, isMe, !p.alive);
    if (!p.alive) {
      ctx.font = `${24 * charScale}px system-ui`; ctx.textAlign = 'center';
      ctx.fillText(p.role === 'human' ? '🧑' : '👻', X(px), Y(py) - 54 * charScale);
    }
  }

  // ---- fog of war: elliptical, matched to screen aspect so the map reaches
  // every edge (no dark bars) while corners stay dark. Players are already
  // server-filtered by VISION_R, so this is purely the visual vignette.
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.scale(W / H, 1);
  const fogR = H * 0.64;
  const grad = ctx.createRadialGradient(0, 0, fogR * 0.55, 0, 0, fogR);
  grad.addColorStop(0, 'rgba(2,6,23,0)');
  grad.addColorStop(0.78, 'rgba(2,6,23,0.5)');
  grad.addColorStop(1, 'rgba(2,6,23,0.96)');
  ctx.fillStyle = grad;
  ctx.fillRect(-H / 2, -H / 2, H, H);
  ctx.restore();
}

function drawMinimap() {
  const mm = $('minimap'), g = mm.getContext('2d');
  const planet = S.PLANETS[state.settings.planet];
  const c = 104, scale = 100 / S.WORLD_R;
  g.clearRect(0, 0, 208, 208);
  g.fillStyle = planet.floor;
  g.beginPath(); g.arc(c, c, 100, 0, Math.PI * 2); g.fill();
  g.strokeStyle = planet.corridor; g.lineWidth = 138 * scale;
  g.beginPath(); g.arc(c, c, 318 * scale, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = planet.wall; g.lineWidth = 2;
  g.beginPath(); g.arc(c, c, 99, 0, Math.PI * 2); g.stroke();
  for (const room of S.roomsFor(state.settings.planet, me.floor)) {
    g.fillStyle = planet.room;
    g.beginPath();
    g.ellipse(c + room.cx * scale, c + room.cy * scale, room.rx * scale, room.ry * scale, room.angle, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = planet.wall; g.lineWidth = 1.5; g.stroke();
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
