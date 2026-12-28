import './compat.js';
import {t} from './i18n.js';
export const $ = id => document.getElementById(id);
export const element = (tag, text, className) => {const el = document.createElement(tag); if (text !== undefined) el.textContent = text; if (className) el.className = className; return el;};
export function readStorage(key, session = false) {try {return (session ? sessionStorage : localStorage).getItem(key) || '';} catch {return '';}}
export function writeStorage(key, value, session = false) {try {(session ? sessionStorage : localStorage).setItem(key, value); return true;} catch {return false;}}
export async function api(route, body = {}, key = '', headers = {}) {
  const response = await fetch('/api/' + route, {method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + key, ...headers}, body: JSON.stringify(body), signal: AbortSignal.timeout(8000)});
  const data = await response.json();
  if (!response.ok) {const error = Error(t(data.error || 'Request failed')); error.status = response.status; throw error;}
  return data;
}
let messageTimer;
export function message(text, error = false) {
  $('message').textContent = t(text);
  // On phones and the desk, messages are short toasts that fade away.
  if (['player', 'host'].includes(document.body.dataset.role)) {clearTimeout(messageTimer); messageTimer = setTimeout(() => {$('message').textContent = '';}, error ? 7000 : 4000);} $('message').classList.toggle('error', error);}
export function download(name, data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type: 'application/json'}));
  const link = element('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const isAudio = media => /\.(mp3|ogg|wav)$/i.test(media || '');
export const isVideo = value => /\.(mp4|webm)$/i.test(value || '');
// What a wrong answer costs, told before teams answer: Risk It takes the points away, Wipeout scores nothing for a
// wrong tick. Shown on phones and the TV while the question is up.
export const riskNote = q => q?.evil ? t('🎲 Risk It: a wrong answer loses the points') : q?.type === 'multi' && q.wipeout ? t('💥 Wipeout: one wrong tick and you score nothing') : '';
// The question's picture, sound or video. A video plays on the TV only (tv): phones say to watch it there, so the
// quiz Wi-Fi isn't carrying a video to every phone.
export function renderMedia(container, question, {tv = false} = {}) {
  const value = question?.media || '';
  if (container.dataset.media === value) return;
  delete container.dataset.pinpoint; delete container.dataset.video; container.dataset.media = value; container.replaceChildren();
  if (!value) return;
  if (isVideo(value)) {
    if (!tv) return container.append(element('p', t('📺 Watch the TV'), 'watch-tv'));
    const video = element('video'); video.src = value; video.preload = 'auto'; video.playsInline = true; container.append(video); return;
  }
  const media = element(isAudio(value) ? 'audio' : 'img'); media.src = value;
  if (isAudio(value)) {media.controls = true; media.preload = 'metadata';} else media.alt = 'Quiz picture';
  container.append(media);
}
// A picture that shows itself over the question's time (reveal: blur or tiles): sharp, or every tile gone, once
// answers close. Called on every tick; the tiles go in an order fixed by the question, the same on every screen.
export function revealPicture(container, question, offset = 0) {
  const img = container.querySelector('img'), mode = question?.reveal;
  let cover = container.querySelector('.reveal-tiles');
  if (cover && cover.dataset.question !== String(question?.id)) {cover.remove(); cover = null;}
  if (!img || !mode) {cover?.remove(); container.classList.remove('revealing-picture'); if (img) img.style.filter = ''; return;}
  const total = question.seconds * 1000, left = question.held ? total : question.paused ? question.remaining : Math.max(0, question.deadline - Date.now() - offset);
  // Over the first revealSeconds when set (then whole for the rest of the time), else the whole time.
  const shown = !question.live || question.revealed ? 1 : Math.min(1, Math.max(0, (total - left) / ((question.revealSeconds || question.seconds) * 1000)));
  container.classList.add('revealing-picture');
  // Blur sharpens as the TV's does (TvStage.qml): as if drawn 6 → 240 pixels wide on a log scale, so the picture is
  // recognisable about halfway, the same moment on every screen (a straight-line blur kept phones far blurrier).
  if (mode === 'blur') {img.style.filter = shown >= 1 ? '' : `blur(${(0.5 * (img.clientWidth || 360) / (6 * 40 ** shown)).toFixed(1)}px)`; cover?.remove(); return;}
  if (!cover) {
    cover = element('div', undefined, 'reveal-tiles'); cover.dataset.question = String(question.id);
    cover.append(...seededOrder(20, `tiles:${question.id}`).map(order => {const tile = element('span'); tile.dataset.order = order; return tile;}));
    container.append(cover);
  }
  const gone = Math.floor(shown * 20);
  for (const tile of cover.children) tile.classList.toggle('gone', Number(tile.dataset.order) < gone);
}
// A video question on the TV: plays as it opens (once sent), and again from the start or stops when the desk says.
export function followVideo(container, question) {
  const video = container.querySelector('video'), cue = question?.videoCue;
  if (!video || !cue) return;
  const key = `${question.id}:${cue.seq}:${cue.action}:${question.live && !question.held}`;
  if (container.dataset.video === key) return;
  const was = container.dataset.video; container.dataset.video = key;
  if (cue.action === 'stop') return video.pause();
  if (!question.live || question.held) return;
  // A cue newer than the one this page saw, or the question just sent: from the start.
  if (was !== undefined || cue.seq === 0) {video.currentTime = 0; video.play().catch(() => {});}
}
export function avatar(src) {const img = element('img', undefined, 'avatar'); img.src = src; img.alt = ''; return img;}
// Leaderboard rows slide from their old position to the new one when the order changes.
export function renderBoard(container, teams) {
  const key = JSON.stringify(teams);
  if (container.dataset.board === key) return;
  container.dataset.board = key;
  const before = new Map([...container.children].map(li => [li.dataset.team, li.getBoundingClientRect().top]));
  container.replaceChildren(...teams.map(team => {
    const li = element('li'), name = element('span', `${team.rank}. ${team.name}`, 'team-name');
    if (team.photo) name.prepend(avatar(team.photo));
    li.append(name);
    // After a closest-wins reveal, each team's answer sits beside its score.
    if ('answer' in team) li.append(element('span', team.answer ?? '–', 'board-answer'));
    li.append(element('strong', team.score === null ? '' : `${team.score} pts`)); li.dataset.team = team.id; li.dataset.rank = team.rank; return li;
  }));
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (const li of container.children) {
    const old = before.get(li.dataset.team), now = li.getBoundingClientRect().top;
    if (old === undefined) li.animate([{opacity: 0, transform: 'translateX(-24px)'}, {opacity: 1, transform: 'none'}], {duration: 500, easing: 'ease-out'});
    else if (old !== now) li.animate([{transform: `translateY(${old - now}px)`}, {transform: 'none'}], {duration: 800, easing: 'cubic-bezier(.2,.8,.2,1)'});
  }
}
// The time left, and for a wager question the most a team can stake.
export const timeText = (question, offset = 0) => clockText(question, offset) + (question?.wager && !question.revealed && !question.held ? ' · ' + t('Wager: up to {n} points', {n: question.wager}) : '')
  + (question?.nowPlaying && question.live ? ' · ♪ ' + question.nowPlaying : '')
  + (question?.type === 'clues' && question.open && !question.wager ? ' · ' + t('Clue {n} of {total}: {p} points now', {n: question.cluesShown, total: question.clueCount, p: question.cluePoints}) : '');
// Progressive clues: those showing so far, the newest last (redrawn only when one more appears).
export function renderClues(list, question) {
  const clues = question?.type === 'clues' ? question.clues || [] : [], key = JSON.stringify([question?.id, clues]);
  if (list.dataset.clues === key) return;
  list.dataset.clues = key; list.replaceChildren(...clues.map(c => element('li', c)));
  list.lastElementChild?.classList.add('new');
}
function clockText(question, offset = 0) {
  if (!question) return t('Waiting for the quizmaster');
  if (question.type === 'bingo' || question.type === 'musicbingo') return t(question.paused ? 'Paused' : question.live ? 'Eyes down — game in progress' : 'Game over');
  if (question.held) return t('Get ready: the question is on its way');
  if (question.paused) return t('Paused · {n}s remaining', {n: Math.ceil(question.remaining / 1000)});
  // A team watching Sudden Death sees the clock too, though the question is never open to it.
  if (!(question.open || question.spectator && question.live) || question.deadline <= Date.now() + offset) return t('Answers closed');
  return t('{n}s remaining', {n: Math.max(0, Math.ceil((question.deadline - Date.now() - offset) / 1000))});
}
export const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
// onScreen: the TV, where a put-in-order list moves into the right order itself, so the box only says who got it right.
// A Number answer with the margin that also counted: "1969 (± 2)".
export const answerWithTolerance = q => q.answer && q.unit ? `${q.answer} ${q.unit}` : !q.answer || !q.tolerance ? q.answer : `${q.answer} (± ${q.tolerance}${q.tolerancePercent ? '%' : ''})`;
// A choice's label: "B. Mars", or for a two-button question (pair) just "True", in the quiz's language.
export const optionLabel = (q, i) => q.pair ? t(q.options[i]) : `${letters[i]}. ${q.options[i]}`;
export function renderSolution(container, question, {onScreen = false} = {}) {
  // Only rebuild when the reveal changes, so its entrance animation plays once.
  const key = question?.revealed ? JSON.stringify([question.id, question.answer, question.tally, question.scorers, question.answerNote]) : '';
  if (container.dataset.reveal === key) return;
  container.dataset.reveal = key; container.replaceChildren();
  if (!question?.revealed) return;
  container.classList.remove('reveal'); void container.offsetWidth; container.classList.add('reveal');
  container.append(element('h3', t(question.type === 'vote' ? 'Votes' : 'Answer reveal')));
  if (question.type === 'survey') {const list = element('ol', undefined, 'solution'); list.append(...(question.survey || []).map(([a, p]) => element('li', `${a.split('|')[0].trim()} — ${p === 1 ? t('1 point') : t('{n} points', {n: p})}`))); container.append(list);}
  else if (question.type === 'links') {const list = element('ul', undefined, 'solution'); list.append(...(question.linkGroups || []).map(g => element('li', `${g.link.split('|')[0].trim()}: ${g.items.join(', ')}`))); container.append(list);}
  else if (question.type === 'sort') {const list = element('ul', undefined, 'solution'); list.append(...(question.categories || []).map(c => element('li', `${c}: ${(question.sorting || []).filter(p => p[1] === c).map(p => p[0]).join(', ')}`))); container.append(list);}
  else if (question.type === 'pairs') {const list = element('ol', undefined, 'solution'); list.append(...(question.pairs || []).map(p => element('li', `${p[0]} — ${p[1]}`))); container.append(list);}
  else if (question.type === 'list') {const list = element('ol', undefined, 'solution'); list.append(...(question.accepted || []).map(a => element('li', a.split('|').map(x => x.trim()).filter(Boolean).join(' / ')))); container.append(list);}
  else if (question.type === 'sheet') container.append(...question.items.map((item, i) => element('p', `${i + 1}. ${item} — ${question.itemAnswers?.[i] || t('Marked by quizmaster')}`, 'solution')));
  else if (question.type === 'sequence' && onScreen) {}
  else if (question.type === 'sequence') {const list = element('ol', undefined, 'solution'); list.append(...question.items.map(item => element('li', item))); container.append(list);}
  else if (question.type === 'choice') {const i = question.options.indexOf(question.answer); container.append(element('p', i < 0 ? t('Marked by quizmaster') : optionLabel(question, i), 'solution'));}
  else if (question.type !== 'vote') container.append(element('p', answerWithTolerance(question) || (question.type === 'pinpoint' ? t('Circled on the picture') : t('Marked by quizmaster')), 'solution'));
  if (question.answerNote) container.append(element('p', question.answerNote, 'muted'));
  if (question.tally) {
    const keys = question.type === 'choice' || question.type === 'vote' ? question.options : Object.keys(question.tally).sort();
    const total = Object.values(question.tally).reduce((a, b) => a + b, 0) || 1, list = element('ul', undefined, 'tally');
    for (const [i, key] of keys.entries()) {
      const count = question.tally[key] || 0, li = element('li'), bar = element('span', undefined, 'bar');
      bar.style.width = `${Math.round(100 * count / total)}%`;
      li.append(element('span', question.options.length && question.type !== 'vote' && question.pair ? t(key) : question.options.length ? `${letters[i]}. ${key}` : key), bar, element('strong', String(count))); list.append(li);
    }
    container.append(list);
  }
  // Who scored, fastest answer first.
  if (question.type !== 'vote' && question.scorers) {
    const n = question.scorers.length;
    const nearest = question.type === 'nearest';
    container.append(element('p', question.tieBreaker ? t('Tie-breaker — closest first') : !n ? t('Nobody scored this time') : n === 1 ? t('1 team scored') : nearest ? t('{n} teams scored — closest first', {n}) : t('{n} teams scored — fastest first', {n}), 'muted scorers-title'));
    const list = element('ol', undefined, 'scorers');
    list.append(...question.scorers.map(s => {
      const li = element('li'); li.append(element('span', s.name, 'team-name'));
      const detail = [nearest ? s.answer : s.ms === null ? '' : t('{s}s', {s: (s.ms / 1000).toFixed(1)}), s.points === null ? '' : `+${s.points}`].filter(Boolean).join(' · ');
      if (detail) li.append(element('strong', detail));
      return li;
    }));
    if (n) container.append(list);
  }
}
// ---- Round-End Sudden Death (server.js suddenDeath) ----
// How far out an answer was: "Spot on!" or "12 away".
export const awayText = a => a.distance === 0 ? t('Spot on!') : t('{n} away', {n: a.distance});
// What happened, once the answer is revealed.
export const suddenResult = sd => sd.winner ? t('{team} wins the bonus point', {team: sd.winner.name}) : sd.tied?.length ? t('Equally close: {teams} play another tie-breaker', {teams: sd.tied.join(', ')}) : t('Nobody wins the point this time');
// What a team's phone says about it: the teams level for first play, the rest watch.
export const suddenNote = sd => !sd ? '' : ['won', 'tied', 'none'].includes(sd.status) ? suddenResult(sd) : sd.status === 'closed' ? t('Answers are in. Who was closest?')
  : !sd.playing ? t('The joint leaders ({teams}) are competing for one bonus point. Watch the TV!', {teams: sd.teams.map(x => x.name).join(', ')})
  : sd.status === 'ready' ? t('You’re level for first place! A tie-breaker is next: the closest answer wins one bonus point.') : t('The closest answer wins one bonus point');
// The quizmaster's panel, on the browser desk and the phone deck: who's level, the question and its answer, what came
// in, and the controls. `run(action, done)` asks the server.
export function renderSuddenDeath(box, sd, run, busy = false) {
  box.hidden = !sd; if (!sd) return;
  const key = JSON.stringify([sd, busy, document.documentElement.lang]); if (box.dataset.sudden === key) return; box.dataset.sudden = key;
  const live = sd.status && !['skipped', 'over'].includes(sd.status), withUnit = q => `${q.answer}${q.unit ? ' ' + q.unit : ''}`;
  const button = (label, action, done, cls = '', ask = '') => {const b = element('button', label, cls); b.type = 'button'; b.disabled = busy; b.dataset.sudden = action; b.onclick = () => {if (!ask || confirm(ask)) run(action, done);}; return b;};
  const short = sd.enabled && sd.pool.short && !live, out = [];
  box.classList.toggle('live', !!live);
  if (!live) out.push(element('p', sd.status === 'skipped' ? t('Sudden Death skipped') : sd.status === 'over' ? t('No longer a tie: the quiz carries on') : sd.enabled ? t('Sudden Death is on: {n} unused tie-breakers', {n: sd.pool.unused}) : t('Sudden Death is off for this quiz'), 'muted'));
  if (short) out.push(element('p', '⚠ ' + t('{n} tie-breakers is fewer than the {m} recommended (one a scored round, and two spare)', {n: sd.pool.count, m: sd.pool.recommended}), 'warning'));
  if (live) {
    out.push(element('p', `${t('SUDDEN DEATH')}${sd.round ? ' · ' + sd.round : ''}`, 'eyebrow'));
    const teams = element('p', undefined, 'sudden-teams'), playing = sd.status === 'ready' ? sd.teams : sd.eligible;
    teams.append(element('strong', t('Level for first place') + ': '), document.createTextNode(playing.map(x => x.name + (sd.status === 'answering' && x.answered ? ' ✓' : '')).join(', '))); out.push(teams);
    if (sd.status === 'answering') out.push(element('p', t('{n} of {total} teams answered', {n: sd.eligible.filter(x => x.answered).length, total: sd.eligible.length})));
    if (sd.question && !sd.question.voided) {
      out.push(element('p', sd.question.text, 'sudden-text'), element('p', t('Answer: {answer}', {answer: withUnit(sd.question)}), 'sudden-key'));
      if (sd.answers.length) {const list = element('ol', undefined, 'sudden-answers'); list.append(...sd.answers.map(a => {const li = element('li', undefined, a.points ? 'won' : ''); li.append(element('span', a.name, 'team-name'), element('span', a.value), element('span', awayText(a), 'muted'), element('strong', a.points ? '+1' : '')); return li;})); out.push(list);}
      if (sd.status === 'won') out.push(element('p', `🏆 ${suddenResult(sd)}: ${t('+1 POINT')}`, 'sudden-won'), element('p', t('Marked wrong? Give a team the point under its answer: it moves from the other team.'), 'muted'));
      if (sd.status === 'tied') out.push(element('p', suddenResult({tied: sd.teams.map(x => x.name)}), 'sudden-won'));
    }
    if (sd.status === 'none') out.push(element('p', t('Nobody has won it: ask again, use another tie-breaker, or skip.'), 'sudden-won'));
    if (sd.unmarked) out.push(element('p', '⚠ ' + t('{n} answers in this round haven’t been marked yet: mark them first, they could change the tie.', {n: sd.unmarked}), 'warning'));
    if (sd.can.start && sd.next) out.push(element('p', `${t('Next question: {question}', {question: sd.next.text})} (${withUnit(sd.next)})`, 'muted'));
    if (sd.exhausted && sd.blocking) out.push(element('p', '⚠ ' + t('No unused tie-breakers left: add more in Quizzes, or skip Sudden Death.'), 'warning'));
    const row = element('div', undefined, 'row sudden-controls');
    if (sd.can.start) row.append(button(sd.status === 'ready' ? t('Ask the tie-breaker') : t('Ask another tie-breaker'), 'start', t('Tie-breaker opened')));
    if (sd.can.retry) row.append(button(t('Ask it again'), 'retry', t('Tie-breaker opened'), 'subtle'));
    if (sd.can.replace && sd.status === 'ready') row.append(button(t('Use a different one'), 'replace', t('Another tie-breaker is ready'), 'subtle'));
    else if (sd.can.replace && ['answering', 'won'].includes(sd.status)) row.append(button(t('Replace this tie-breaker'), 'replace', t('Tie-breaker opened'), 'subtle', t('Replace this tie-breaker? Its answers are thrown away, and the point with them.')));
    if (sd.can.skip) row.append(button(t('Skip Sudden Death'), 'skip', t('Sudden Death skipped'), 'subtle', t('Skip Sudden Death? Nobody wins the bonus point, and the quiz carries on.')));
    if (row.children.length) out.push(row);
  }
  box.replaceChildren(...out);
}
export function selectOptions(select, entries, chosen) {
  const signature = JSON.stringify(entries);
  if (select.dataset.options !== signature) {
    select.dataset.options = signature;
    select.replaceChildren(...entries.map(([value, label]) => {const o = element('option', label); o.value = value; return o;}));
  }
  if (chosen !== undefined && [...select.options].some(o => o.value === String(chosen))) select.value = chosen;
}
// Live updates: a server-sent event nudges a refresh; a slow poll covers missed events and heartbeats.
// The stream's key goes as `param()`: 'key' (a team's or the desk's), or 'tv' (a TV signed in through the account).
export function live(refresh, key = () => '', slowPoll = 5000, param = () => 'key') {
  let source = null, currentKey = null, running = false, again = false;
  async function update() {
    if (running) {again = true; return;}
    running = true;
    try {await refresh();} finally {running = false; if (again) {again = false; update();}}
  }
  function connect() {
    const k = key();
    if (source && k === currentKey) return;
    source?.close(); currentKey = k;
    const address = '/api/events' + (k ? `?${param()}=` + encodeURIComponent(k) : '');
    // Online (https, through Cloudflare) the nudges come over a WebSocket: the tunnel holds server-sent events back.
    if (location.protocol === 'https:') {
      source = new WebSocket('wss://' + location.host + address);
      const mine = source; source.onmessage = update;
      source.onclose = () => {if (source === mine) {source = null; setTimeout(connect, 1000);}};
    } else {
      source = new EventSource(address);
      source.onmessage = update;
    }
  }
  async function loop() {connect(); await update(); setTimeout(loop, slowPoll);}
  loop();
  return {update, reconnect: () => {currentKey = null; connect();}};
}
let audio = null;
export function enableSound() {try {audio ||= new AudioContext(); return audio.resume().catch(() => {});} catch {return Promise.resolve();}}
// Buzzer sounds are files: BeerMat's own (Famous Moments) and the quizmaster's. A team's choice is numbered from
// FIRST_BUZZER (0–7 were synthesised sounds, retired; server.js SOUNDS).
export const FIRST_BUZZER = 8;
// The quizmaster's sound files: effects for moments in the quiz (slots) and the buzzer sounds. Nothing plays until
// the page has been clicked once (enableSound), as browsers require.
let pack = {slots: {}, buzzers: []};
const players = new Map();
export function useSounds(next) {
  if (!next) return;
  pack = next;
  // The final countdown's length must be known before it is due, so load it early.
  if (pack.slots?.countdown && !players.has(pack.slots.countdown)) {const player = new Audio(pack.slots.countdown); player.preload = 'auto'; players.set(pack.slots.countdown, player);}
}
export const buzzerNames = () => pack.buzzers.map(b => b.name);
function playFile(src, loop = false) {
  let player = players.get(src);
  if (!player) {player = new Audio(src); player.preload = 'auto'; players.set(src, player);}
  player.loop = loop; player.currentTime = 0; player.play().catch(() => {}); return player;
}
// Plays the file for a moment, if one was imported; returns false so callers can fall back to a built-in sound.
export function playSound(slot, loop = false) {
  const src = pack.slots?.[slot];
  if (!src || !audio || audio.state !== 'running') return false;
  playFile(src, loop); return true;
}
// Plays one file (not a moment's sound), if sound is on, cutting off the previous one so they never talk over each other.
let clip = null;
export function playClip(src) {if (src && audio?.state === 'running') {if (clip && clip.src !== new URL(src, location.href).href) clip.pause(); clip = playFile(src);}}
export function stopSound(slot) {players.get(pack.slots?.[slot])?.pause();}
// How long a moment's sound is, in ms (0 until it has loaded).
export function soundLength(slot) {const d = players.get(pack.slots?.[slot])?.duration; return Number.isFinite(d) ? d * 1000 : 0;}
// The wheel's pegs: a short wooden knock at each of `times` (ms from now), scheduled on the audio clock so they keep
// pace with the spin. A new spin, or stopWheelTicks, cancels any still to come.
let tick = null, ticks = [];
export function wheelTicks(times) {
  stopWheelTicks();
  if (!audio || audio.state !== 'running') return;
  if (!tick) {
    const rate = audio.sampleRate, buffer = audio.createBuffer(1, Math.round(rate * 0.03), rate), data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (rate * 0.003)) + Math.sin(i / rate * 2 * Math.PI * 1800) * Math.exp(-i / (rate * 0.006)) * 0.6;
    const filter = audio.createBiquadFilter(), gain = audio.createGain();
    filter.type = 'bandpass'; filter.frequency.value = 2200; filter.Q.value = 1.2; gain.gain.value = 0.6;
    filter.connect(gain).connect(audio.destination); tick = {buffer, input: filter};
  }
  const start = audio.currentTime + 0.02;
  ticks = times.map(ms => {
    const source = audio.createBufferSource(); source.buffer = tick.buffer; source.playbackRate.value = 0.92 + Math.random() * 0.16;
    source.connect(tick.input); source.start(start + ms / 1000); return source;
  });
}
export function stopWheelTicks() {for (const source of ticks) try {source.stop();} catch {} ticks = [];}
// Plays a countdown sound so that it reaches zero `ms` from now (starting part-way through if less time is left).
// Countdown files count down from ten: zero is 10 seconds in, and whatever follows is the
// ring-out after time's up. A file shorter than that reaches zero at its end. False if it cannot play: no file, sound
// not enabled, length unknown yet, or more time left than the count lasts.
export function playEnding(slot, ms) {
  const player = players.get(pack.slots?.[slot]);
  if (!player || !audio || audio.state !== 'running' || !Number.isFinite(player.duration)) return false;
  const zero = Math.min(10, player.duration);
  if (ms / 1000 > zero) return false;
  player.loop = false; player.currentTime = Math.max(0, zero - ms / 1000); player.play().catch(() => {}); return true;
}
// A team's buzzer: its chosen file, or (none chosen) one picked from its name, so each team keeps the same one.
export function buzzSound(name = '', sound = null) {
  const buzzers = pack.buzzers || [];
  if (!buzzers.length || !audio || audio.state !== 'running') return;
  const chosen = Number.isInteger(sound) && sound >= FIRST_BUZZER ? buzzers[sound - FIRST_BUZZER] : buzzers[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % buzzers.length];
  if (chosen) playFile(chosen.media);
}
// Picture with tap markers and, once known, the target circle. Coordinates are fractions of the picture.
export function renderPinpoint(container, question, taps = [], onTap = null) {
  const key = JSON.stringify([question.media, taps, question.targets ?? question.target ?? null, !!onTap]);
  if (container.dataset.pinpoint === key) return;
  delete container.dataset.media; container.dataset.pinpoint = key; container.replaceChildren();
  const frame = element('div', undefined, 'pinpoint'), img = element('img'); img.src = question.media; img.alt = 'Tap the picture'; frame.append(img);
  const dot = (point, className) => {const d = element('span', undefined, className); d.style.left = `${point[0] * 100}%`; d.style.top = `${point[1] * 100}%`; return d;};
  for (const t of question.targets || (question.target ? [question.target] : [])) {const ring = dot([t.x, t.y], 'target'); ring.style.width = `${t.r * 200}%`; ring.style.aspectRatio = '1'; frame.append(ring);}
  taps.forEach((point, i) => frame.append(dot(point, i && !question.targetCount && !question.targets ? 'tap wide' : 'tap')));
  if (onTap) frame.onclick = e => {const r = img.getBoundingClientRect(); onTap([Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))], img);};
  container.append(frame);
}
// Traditional UK bingo calls, shown with each number when bingo phrases are switched on.
const calls = ["Kelly's eye", 'One little duck', 'Cup of tea', 'Knock at the door', 'Man alive', 'Half a dozen', 'Lucky seven', 'Garden gate', "Doctor's orders", 'Cock and hen',
  'Legs eleven', 'One dozen', 'Unlucky for some', "Valentine's Day", 'Young and keen', 'Sweet sixteen', 'Dancing queen', 'Coming of age', 'Goodbye teens', 'One score',
  'Key of the door', 'Two little ducks', 'Thee and me', 'Two dozen', 'Duck and dive', 'Pick and mix', 'Gateway to heaven', 'Overweight', 'Rise and shine', 'Dirty Gertie',
  'Get up and run', 'Buckle my shoe', 'All the threes', 'Ask for more', 'Jump and jive', 'Three dozen', 'More than eleven', 'Christmas cake', 'Steps', 'Naughty forty',
  'Time for fun', 'Winnie the Pooh', 'Down on your knees', 'Droopy drawers', 'Halfway there', 'Up to tricks', 'Four and seven', 'Four dozen', 'PC', 'Half a century',
  'Tweak of the thumb', 'Danny La Rue', 'Stuck in the tree', 'Clean the floor', 'Snakes alive', 'Was she worth it?', 'Heinz varieties', 'Make them wait', 'Brighton line', 'Five dozen',
  "Baker's bun", 'Turn the screw', 'Tickle me sixty-three', 'Red raw', 'Old age pension', 'Clickety click', 'Stairway to heaven', 'Saving grace', 'Either way up', 'Three score and ten',
  'Bang on the drum', 'Six dozen', 'Queen bee', 'Candy store', 'Strive and strive', 'Trombones', 'Sunset strip', "Heaven's gate", 'One more time', 'Eight and blank',
  'Stop and run', 'Straight on through', 'Time for tea', 'Seven dozen', 'Staying alive', 'Between the sticks', 'Torquay in Devon', 'Two fat ladies', 'Nearly there', 'Top of the shop'];
export const bingoCall = n => calls[n - 1] ?? '';
// Same shuffle every time for a given seed, so a scrambled keypad stays put between refreshes.
export function seededOrder(length, seed) {
  let h = 2166136261; for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const order = Array.from({length}, (_, i) => i);
  for (let i = length - 1; i > 0; i--) {h = Math.imul(h ^ (h >>> 15), 2246822507) ^ i; const j = (h >>> 0) % (i + 1); [order[i], order[j]] = [order[j], order[i]];}
  return order;
}
export function fanfare() {
  if (playSound('applause') || !audio || audio.state !== 'running') return;
  [[523, 0], [659, 0.15], [784, 0.3], [1047, 0.45], [784, 0.7], [1047, 0.85]].forEach(([freq, offset]) => {
    const osc = audio.createOscillator(), gain = audio.createGain(), t = audio.currentTime + offset;
    osc.type = 'triangle'; osc.frequency.value = freq; gain.gain.setValueAtTime(0.15, t); gain.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    osc.connect(gain).connect(audio.destination); osc.start(t); osc.stop(t + 0.32);
  });
}
// Word trail grid. path: squares picked so far; shown: squares still visible after going wide (null = all).
export const adjacent = (a, b, size) => a !== b && Math.abs(Math.floor(a / size) - Math.floor(b / size)) <= 1 && Math.abs(a % size - b % size) <= 1;
export function renderSnake(container, grid, path = [], shown = null, onTap = null) {
  const key = JSON.stringify([grid.letters, path, shown, !!onTap]);
  if (container.dataset.snake === key) return;
  container.dataset.snake = key;
  const box = element('div', undefined, 'snake'); box.style.gridTemplateColumns = `repeat(${grid.size}, 1fr)`;
  box.append(...grid.letters.map((letter, i) => {
    const cell = element(onTap ? 'button' : 'span', letter); if (onTap) {cell.type = 'button'; cell.onclick = () => onTap(i);}
    cell.classList.toggle('picked', path.includes(i)); cell.classList.toggle('gone', !!shown && !shown.includes(i));
    if (path.includes(i)) cell.dataset.step = String(path.indexOf(i) + 1);
    return cell;
  }));
  container.replaceChildren(box);
}
// Tile answer pattern, e.g. "LION KI__" for word lengths [4, 4].
export function tileWord(letters, wordLengths) {
  const total = wordLengths.reduce((a, b) => a + b, 0), padded = letters.padEnd(total, '_');
  let at = 0; return wordLengths.map(n => padded.slice(at, at += n)).join(' ');
}
