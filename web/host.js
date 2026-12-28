import {qrMatrix} from './qr.js';
import {$, element, api, message, readStorage, writeStorage, download, renderMedia, renderSolution, timeText, selectOptions, letters, live, enableSound, useSounds, buzzSound, renderPinpoint, bingoCall, avatar, renderSuddenDeath} from './app.js';
import {slotFiles} from './soundnames.js';
let key = readStorage('beermat-host', true), state = null, library = null, editingId = null, tab = 'live', dirty = false, reviewId = '', reviewSignature = '', busy = false;
const uid = () => 'id-' + crypto.getRandomValues(new Uint32Array(4)).join('-');
const request = (p, body = {}) => api('host/' + p, body, key);
let offset = 0, selectedRoundId = '', lastBuzz = '', liveQuestion = null, pinTarget = null, clipItems = [], targetClip = 0, clipRun = null;
const speedTypes = ['text', 'choice', 'multi', 'letter', 'number', 'sequence', 'pinpoint', 'wordsnake', 'tiles', 'picture', 'audio', 'video', 'bingo', 'musicbingo', 'clips'];
// Formats marked right or wrong automatically (with a correct answer set): Risk It and a fixed bonus apply to these.
const markedTypes = ['text', 'choice', 'multi', 'letter', 'number', 'sequence', 'pinpoint', 'wordsnake', 'tiles', 'picture', 'audio', 'clues', 'list', 'pairs', 'sort', 'links', 'survey', 'video'];
const modes = {progressive: 'full game (line, two lines, full house)', line: 'one line', twoLines: 'two lines', fullHouse: 'full house'}, stageNames = {line: 'Line', twoLines: 'Two lines', fullHouse: 'Full house'};
const isBingoType = type => type === 'bingo' || type === 'musicbingo';
// The desk's summary of a bingo game: who won the latest prize, and what is being played for now.
const bingoWins = g => g.mode === 'progressive' ? `${stageNames[g.lastStage]}: ${g.winners.join(', ')}${g.over ? ' — game over, end it when ready' : ` · now playing for ${modes[g.playingFor]}`}` : `BINGO: ${g.winners.join(', ')} — end the game when ready`;
let actionQueue = Promise.resolve();
function action(fn, success = 'Saved') {
  const task = actionQueue.then(async () => {
    busy = true;
    const buttons = [...document.querySelectorAll('button')].map(button => [button, button.disabled]);
    buttons.forEach(([button]) => button.disabled = true);
    try {const result = await fn(); message(typeof result === 'string' ? result : success);} catch (e) {message(e.message, true);} finally {
      buttons.forEach(([button, disabled]) => button.disabled = disabled);
      busy = false;
      await refresh();
    }
  });
  actionQueue = task.catch(() => {});
  return task;
}
// Settings shows one group at a time (General, Joining, Screens…), remembered on this laptop. A group whose
// sections are all hidden (the laptop controls, in a plain browser) drops out of the menu.
let settingsGroup = readStorage('beermat-settings-group') || 'general';
function showSettings(chosen) {
  if (chosen) {settingsGroup = chosen; writeStorage('beermat-settings-group', chosen);}
  const sections = [...document.querySelectorAll('.settings-body > section')];
  const available = new Set(sections.filter(s => !s.hidden).map(s => s.dataset.group));
  const group = available.has(settingsGroup) ? settingsGroup : 'general';
  sections.forEach(s => s.classList.toggle('other-group', s.dataset.group !== group));
  document.querySelectorAll('.settings-nav button').forEach(b => {b.hidden = !available.has(b.dataset.group); b.classList.toggle('selected', b.dataset.group === group);});
}
document.querySelectorAll('.settings-nav button').forEach(b => b.onclick = () => showSettings(b.dataset.group));
// The laptop's sections appear once its status has loaded: the menu follows.
new MutationObserver(() => showSettings()).observe(document.querySelector('.settings-body'), {subtree: true, attributeFilter: ['hidden']});
// A tab, or a Settings group as 'settings:joining'.
function chooseTab(name) {
  if (name.startsWith('settings:')) {showSettings(name.slice(9)); name = 'settings';}
  tab = name;
  document.querySelectorAll('[data-pane]').forEach(el => el.hidden = el.dataset.pane !== name);
  document.querySelectorAll('[data-tab]').forEach(el => el.classList.toggle('selected', el.dataset.tab === name));
  if (name === 'live') loadReview().catch(e => message(e.message, true));
  if (name === 'build' || name === 'settings') loadSpotify();
  if (name === 'venue') loadVenue();
}
// Spotify: optional, for private quizzes. The server talks to Spotify; the desk only shows status and starts sign-in.
let spotify = null;
async function loadSpotify() {
  try {spotify = await request('spotify/status');} catch (e) {$('spotifyStatus').textContent = e.message; return;}
  // On BeerMat Free the panel shows only that Spotify comes with Pro.
  $('spotifyPanel').classList.toggle('locked', spotify.locked);
  for (const id of ['spotifySongs', 'spotifyClips']) $(id).closest('.row').hidden = spotify.locked;
  if (spotify.locked) {$('spotifyStatus').textContent = 'Spotify music rounds come with BeerMat Pro (Settings → Plan).'; return;}
  $('spotifyRedirect').textContent = spotify.redirectUri;
  if (document.activeElement !== $('spotifyClientId')) $('spotifyClientId').value = spotify.clientId;
  $('spotifyStatus').textContent = spotify.connected ? `✓ Connected${spotify.user ? ' as ' + spotify.user : ''}${spotify.devices.length ? '' : ' · no player found: open the Spotify app on this laptop and play any song once, then Refresh players'}` : 'Not connected';
  $('spotifyDisconnect').disabled = !spotify.connected; $('spotifyDevice').disabled = $('spotifyRefresh').disabled = $('spotifyFullVolume').disabled = !spotify.connected;
  $('spotifyFullVolume').checked = spotify.fullVolume !== false;
  selectOptions($('spotifyDevice'), [['', 'Whichever Spotify player is active'], ...spotify.devices.map(d => [d.id, `${d.name} (${d.type})${d.active ? ' — active' : ''}`])], spotify.device);
  for (const id of ['spotifySongs', 'spotifyClips']) $(id).disabled = !spotify.connected;
  $('spotifyStartPlayer').disabled = !spotify.deskPlayer; showDeskPlayer();
}
$('spotifyForm').onsubmit = e => {e.preventDefault(); const clientId = $('spotifyClientId').value.trim(); action(async () => {
  const {url} = await request('spotify/connect', {clientId});
  if (!window.open(url, '_blank')) location.assign(url);
  return 'Finish signing in to Spotify in the new tab, then come back here';
});};
// Web Playback SDK: makes this desk tab a Spotify player called "BeerMat desk". Spotify's script is only fetched when
// the quizmaster presses Start, and the click also unlocks audio in the browser.
let deskPlayer = null, deskReady = false;
function startDeskPlayer() {
  if (!spotify?.connected) return message('Connect Spotify first (Settings → Spotify)', true);
  if (!spotify.deskPlayer) return message('Press Connect Spotify again to allow playing on this desk (a permission was added)', true);
  if (deskPlayer) {deskPlayer.activateElement?.(); deskPlayer.connect(); return;}
  window.onSpotifyWebPlaybackSDKReady = () => {
    deskPlayer = new window.Spotify.Player({name: 'BeerMat desk', volume: 1,
      getOAuthToken: done => request('spotify/token').then(t => done(t.accessToken)).catch(e => message(e.message, true))});
    deskPlayer.addListener('ready', ({device_id: id}) => {deskReady = true; request('spotify/device', {id}).then(loadSpotify).then(() => message('🎵 Spotify is playing through this desk')).catch(e => message(e.message, true)); showDeskPlayer();});
    deskPlayer.addListener('not_ready', () => {deskReady = false; showDeskPlayer(); message('The Spotify desk player went offline — check this laptop’s internet', true);});
    deskPlayer.addListener('initialization_error', () => message('This browser cannot play Spotify (it needs protected-media support). Use Chrome, Firefox or Edge, or the Spotify app.', true));
    deskPlayer.addListener('authentication_error', ({message: text}) => message(`Spotify sign-in problem: ${text}. Press Connect Spotify again.`, true));
    deskPlayer.addListener('account_error', () => message('Playing on the desk needs Spotify Premium.', true));
    deskPlayer.addListener('playback_error', ({message: text}) => message(`Spotify could not play: ${text}`, true));
    deskPlayer.activateElement?.(); deskPlayer.connect();
  };
  const script = element('script'); script.src = 'https://sdk.scdn.co/spotify-player.js';
  script.onerror = () => {window.onSpotifyWebPlaybackSDKReady = null; message('Could not load Spotify’s player. Is this laptop online?', true);};
  document.head.append(script); $('spotifyPlayerState').textContent = 'Starting…';
}
function showDeskPlayer() {
  $('spotifyPlayerState').textContent = deskReady ? '✓ Ready — playing through this desk' : '';
  const q = state?.question, wanted = spotify?.deskPlayer && !deskReady && q?.live && [...(q.songs || []), ...(q.clips || []), ...(q.clip ? [q.clip] : [])].some(x => x.spotify);
  $('spotifyStartLive').hidden = !wanted;
}
$('spotifyStartPlayer').onclick = $('spotifyStartLive').onclick = startDeskPlayer;
$('spotifyDisconnect').onclick = () => action(async () => {await request('spotify/disconnect'); await loadSpotify();}, 'Spotify disconnected');
$('spotifyRefresh').onclick = () => action(loadSpotify, 'Spotify players refreshed');
$('spotifyFullVolume').onchange = () => action(() => request('spotify/full-volume', {on: $('spotifyFullVolume').checked}).then(loadSpotify), $('spotifyFullVolume').checked ? 'Clips play at full Spotify volume' : 'Clips play at Spotify\'s own volume');
$('spotifyDevice').onchange = () => {const id = $('spotifyDevice').value; action(() => request('spotify/device', {id}), 'Spotify player chosen');};
window.addEventListener('focus', () => {if (tab === 'build') loadSpotify();});
const spotifyLinks = id => $(id).value.split('\n').map(s => s.trim()).filter(Boolean);
$('spotifySongs').onclick = () => {const links = spotifyLinks('spotifySongLinks'); action(async () => {
  const {songs} = await request('spotify/import', {links});
  $('qSongs').value = [$('qSongs').value.trim(), ...songs.map(s => `${s.title} | ${s.spotify}`)].filter(Boolean).join('\n'); $('spotifySongLinks').value = ''; editorChanged();
  return `${songs.length} songs added from Spotify — save the question to keep them`;
});};
$('spotifyClips').onclick = () => {const links = spotifyLinks('spotifyClipLinks'), start = Number($('spotifyClipStart').value); action(async () => {
  const {songs} = await request('spotify/import', {links});
  clipItems.push(...songs.map(s => ({spotify: s.spotify, start, label: s.title}))); $('spotifyClipLinks').value = ''; renderClipList(); editorChanged();
  return `${songs.length} Spotify clips added — pick the right one, then save the question`;
});};
document.querySelectorAll('[data-tab]').forEach(el => el.onclick = () => chooseTab(el.dataset.tab));
function round() {return library?.rounds.find(r => r.id === $('roundSelect').value);}
function savedQuestion() {return round()?.questions.find(q => q.id === editingId);}
function editorChanged() {dirty = true; $('editorStatus').textContent = 'Unsaved changes';}
function formTypes() {
  const type = $('qType').value, show = (id, on) => {$(id).hidden = !on;};
  show('choiceFields', ['choice', 'vote', 'multi'].includes(type)); show('multiFields', type === 'multi'); show('sheetFields', type === 'sheet'); show('sequenceFields', type === 'sequence');
  show('nearestFields', type === 'nearest'); show('cluesFields', type === 'clues'); show('listFields', type === 'list'); show('pairsFields', type === 'pairs'); show('sortFields', type === 'sort'); show('linksFields', type === 'links'); show('surveyFields', type === 'survey'); show('pairFields', type === 'choice'); show('numberFields', type === 'number'); show('buzzerFields', type === 'buzzer'); show('pinpointFields', type === 'pinpoint'); show('goWideFields', type === 'pinpoint' || type === 'wordsnake');
  show('fiftyFields', type === 'choice'); $('goWidePointsText').textContent = type === 'wordsnake' ? 'Points with the hint' : 'Points for a second guess';
  $('goWideText').textContent = type === 'wordsnake' ? 'Hint: teams can hide the decoy letters, for fewer points' : 'Second guess: a second tap scores if the first misses'; show('bingoFields', type === 'bingo' || type === 'musicbingo'); show('stagePointsFields', (type === 'bingo' || type === 'musicbingo') && $('qMode').value === 'progressive');
  const songs = $('qSongs').value.split('\n').filter(l => l.trim()).length; $('songCount').textContent = `${songs} songs${songs < 30 ? ' — add at least 30 so each team gets a different mix (a ticket holds 15)' : ''}`; show('musicFields', type === 'musicbingo'); show('clipsFields', type === 'clips' || type === 'sequence');
  show('mediaFields', !['bingo', 'musicbingo', 'clips'].includes(type)); show('audioClipFields', type === 'audio' || type === 'sheet'); show('answerFields', !['sheet', 'vote', 'sequence', 'multi', 'pinpoint', 'bingo', 'musicbingo', 'clips', 'list', 'pairs', 'sort', 'links', 'survey'].includes(type)); show('aliasesLabel', ['text', 'picture', 'audio', 'clues', 'video'].includes(type)); show('noteLabel', type !== 'sheet');
  // Speed bonus settings only appear once fastest fingers first is ticked.
  const fastest = speedTypes.includes(type) && $('qFastest').checked;
  show('pointsLabel', (type !== 'sheet' || $('qPartScoring').value !== 'each') && !(isBingoType(type) && $('qMode').value === 'progressive')); show('fastestLabel', speedTypes.includes(type)); show('speedLabel', fastest);
  show('bingoExtras', type === 'bingo');
  show('hideTextLabel', !['bingo', 'musicbingo', 'clips'].includes(type)); show('revealLabel', type === 'picture'); show('revealSecondsLabel', type === 'picture' && !!$('qReveal').value);
  show('bonusModeLabel', fastest && markedTypes.includes(type)); show('bonusPlacesLabel', fastest && markedTypes.includes(type) && $('qBonusMode').value === 'fixed'); show('evilLabel', markedTypes.includes(type)); show('wagerLabel', markedTypes.includes(type));
  $('answerLabel').textContent = {choice: 'Correct choice (copy one line from above; blank for manual marking)', letter: 'Correct letter (A–Z)', wordsnake: 'Answer word (letters only, 3–20; spaces are removed)', tiles: 'Answer (4–40 letters; spaces mark separate words)', number: 'Correct number', nearest: 'Correct number', buzzer: 'Expected answer (shown only to you)'}[type] || 'Correct answer (blank for manual marking)';
  $('pointsText').textContent = {nearest: 'Points for the closest team', buzzer: 'Points for a correct buzz', vote: 'Points (votes score nothing)', multi: 'Points for every right tick', pinpoint: 'Points for a first-tap hit', bingo: 'Points for a valid bingo', musicbingo: 'Points for a valid bingo', clips: 'Points for tapping the right clip'}[type] || 'Correct answer points';
  $('speedText').textContent = type === 'bingo' || type === 'musicbingo' ? 'Bonus for the first claim' : 'Maximum speed bonus';
  $('mediaLabel').textContent = type === 'picture' || type === 'pinpoint' ? 'Picture file (required)' : type === 'audio' ? 'Audio file (required)' : type === 'video' ? 'Video file (required): MP4 or WebM, up to 100 MB; it plays on the TV' : 'Optional picture or audio clip';
  renderPinTarget();
  document.querySelectorAll('.advanced-only').forEach(el => {el.hidden = $('qVariation').value !== 'advanced';});
  $('sheetItems').querySelectorAll('input').forEach(input => input.disabled = type !== 'sheet');
  $('mediaUpload').accept = type === 'picture' || type === 'pinpoint' ? 'image/png,image/jpeg,image/webp' : type === 'audio' ? 'audio/mpeg,audio/ogg,audio/wav' : type === 'video' ? 'video/mp4,video/webm' : 'image/png,image/jpeg,image/webp,audio/mpeg,audio/ogg,audio/wav';
}
// "Title | /media/file.mp3" plays an uploaded file; "Title | spotify:track:…" (or a Spotify song link) plays on
// Spotify. "| start | seconds" after it gives that song its own start point and play time.
function songLine(line) {
  const [title, rest = ''] = line.split(/\s*\|\s*(?=\/media\/|spotify:track:|https:\/\/open\.spotify\.com\/)/), [file = '', start = '', seconds = ''] = rest.split('|').map(s => s.trim());
  return {title: title.trim(), media: file.startsWith('/media/') ? file : null, ...(/^(spotify:|https:)/.test(file) ? {spotify: file} : {}), ...(start !== '' && {start: Number(start)}), ...(seconds !== '' && {seconds: Number(seconds)})};
}
// Quizzes previews, heard only at the desk: a Spotify track plays on the chosen Spotify player from its start
// point, an uploaded song plays here; either stops after its play time (or on Stop).
let previewing = null;
function stopPreview() {
  const was = previewing; previewing = null; if (!was) return;
  clearTimeout(was.timer); was.audio?.pause();
  if (was.spotify) return request('spotify/pause').catch(() => {});
}
async function preview({spotify: link, media, start = 0, seconds = 0, title = ''}) {
  await stopPreview();
  if (link) {
    if (!spotify?.connected) throw Error('Connect Spotify first (Settings → Spotify)');
    await request('spotify/preview', {link, start});
    previewing = {spotify: true};
  } else if (media) {
    const audio = new Audio(media); audio.currentTime = start; await audio.play();
    previewing = {audio};
  } else throw Error('Nothing to preview: add a Spotify link or a song file first');
  const mine = previewing;
  if (seconds > 0) mine.timer = setTimeout(() => {if (previewing === mine) stopPreview();}, seconds * 1000);
  return `▶ Previewing${title ? ' ' + title : ''}${link ? ' on Spotify' : ''}${seconds > 0 ? ` for ${seconds} s` : ''}`;
}
document.querySelectorAll('.stop-preview').forEach(b => b.onclick = () => action(async () => {await stopPreview(); return 'Preview stopped';}));
$('previewClip').onclick = () => action(() => preview({spotify: $('qClipLink').value.trim() || null, start: Number($('qClipStart').value), seconds: Number($('qClipPlay').value)}));
$('previewSong').onclick = () => action(() => {
  const box = $('qSongs'), before = box.value.slice(0, box.selectionStart), line = box.value.split('\n')[before.split('\n').length - 1] || '';
  if (!line.trim()) throw Error('Click on a song line first');
  const song = songLine(line);
  return preview({...song, start: song.start ?? Number($('qStartAt').value), seconds: song.seconds ?? Number($('qSongSeconds').value)});
});
function renderClipList() {
  $('clipList').replaceChildren(...clipItems.map((clip, i) => {
    const li = element('li', undefined, 'clip-row'), pick = element('input'), name = element('input'), remove = element('button', 'Remove', 'subtle');
    // Uploaded clips get a player; Spotify clips get their start time.
    const play = clip.spotify ? element('label', 'Spotify · start (s)') : element('audio');
    pick.type = 'radio'; pick.name = 'targetClip'; pick.checked = i === targetClip; pick.hidden = $('qType').value === 'sequence'; pick.title = 'The right clip'; pick.onchange = () => {targetClip = i; editorChanged();};
    name.value = clip.label; name.maxLength = 100; name.oninput = () => {clip.label = name.value;}; name.setAttribute('aria-label', `Clip ${i + 1} name`);
    if (clip.spotify) {
      const start = element('input'), listen = element('button', '▶', 'subtle'); start.type = 'number'; start.min = '0'; start.max = '3600'; start.value = clip.start ?? 0; start.oninput = () => {clip.start = Number(start.value);};
      listen.type = 'button'; listen.title = 'Preview this clip'; listen.onclick = () => action(() => preview({spotify: clip.spotify, start: clip.start ?? 0, seconds: clip.seconds ?? Number($('qClipSeconds').value), title: clip.label}));
      play.append(start, listen);
    }
    else {play.src = clip.media; play.controls = true; play.preload = 'none';}
    remove.type = 'button'; remove.onclick = () => {clipItems.splice(i, 1); targetClip = Math.min(targetClip, Math.max(0, clipItems.length - 1)); renderClipList(); editorChanged();};
    li.append(pick, name, play, remove); return li;
  }));
}
$('songUpload').onchange = () => action(async () => {
  const added = [];
  for (const file of $('songUpload').files) added.push(`${file.name.replace(/\.[^.]+$/, '').replace(/[_|]+/g, ' ').trim().slice(0, 100)} | ${await uploadMedia(file)}`);
  $('songUpload').value = ''; $('qSongs').value = [$('qSongs').value.trim(), ...added].filter(Boolean).join('\n'); editorChanged();
  return `${added.length} songs uploaded — check the titles, then save the question`;
});
$('clipUpload').onchange = () => action(async () => {
  for (const file of $('clipUpload').files) clipItems.push({media: await uploadMedia(file), label: file.name.replace(/\.[^.]+$/, '').slice(0, 100)});
  $('clipUpload').value = ''; renderClipList(); editorChanged();
}, 'Clips uploaded — pick the right one, then save the question');
// Several places to find (pinTargets): each click adds one; otherwise a click moves the one target.
let pinTargets = null;
function renderPinTarget() {
  const media = $('qMedia').value;
  $('clearTargets').hidden = !pinTargets?.length;
  if ($('qType').value !== 'pinpoint' || !media || /\.(mp3|ogg|wav)$/i.test(media)) return $('pinTarget').replaceChildren();
  renderPinpoint($('pinTarget'), {media, ...(pinTargets ? {targets: pinTargets} : {target: pinTarget})}, [], (point, img) => {
    const area = {x: point[0], y: point[1], r: Number($('qRadius').value) / 100, aspect: Math.round(1000 * img.naturalHeight / img.naturalWidth) / 1000 || 1};
    if (pinTargets) {if (pinTargets.length < 10) pinTargets = [...pinTargets, area];} else pinTarget = area;
    editorChanged(); renderPinTarget();
  });
}
$('qRadius').oninput = () => {
  const r = Number($('qRadius').value) / 100;
  if (pinTargets) pinTargets = pinTargets.map(t => ({...t, r})); else if (pinTarget) pinTarget = {...pinTarget, r};
  renderPinTarget();
};
$('qSeveral').onchange = () => {pinTargets = $('qSeveral').checked ? (pinTarget ? [pinTarget] : []) : null; if (!pinTargets && !pinTarget) pinTarget = null; editorChanged(); renderPinTarget();};
$('clearTargets').onclick = () => {pinTargets = []; editorChanged(); renderPinTarget();};
function addSheetItem(text = '', answer = '') {
  const row = element('div', undefined, 'sheet-row');
  const label = element('label', 'Question'); const input = element('input'); input.maxLength = 500; input.value = text; input.required = true; label.append(input);
  const marking = element('label', 'Correct answer (optional; alternatives after “ / ”)'); const key = element('input'); key.maxLength = 2000; key.value = answer; marking.append(key);
  const remove = element('button', 'Remove', 'subtle'); remove.type = 'button'; remove.onclick = () => {row.remove(); editorChanged();};
  row.append(label, marking, remove); $('sheetItems').append(row);
}
function fillQuestion(q = null) {
  editingId = q?.id || null;
  $('qText').value = q?.text || ''; $('qType').value = q?.type || 'text'; $('qSeconds').value = q?.seconds ?? 30; $('qPoints').value = q?.points ?? 1; $('qSpeed').value = q?.speedBonus || 0;
  $('qAnswer').value = q?.answer || ''; $('qAliases').value = (q?.aliases || []).join('\n'); $('qOptions').value = (q?.options || []).join('\n'); $('qMedia').value = q?.media || '';
  $('qNote').value = q?.answerNote || ''; $('qItems').value = q?.type === 'sequence' ? q.items.join('\n') : ''; $('qPlaces').value = q?.places ?? 1; $('qClues').value = (q?.clues || []).join('\n'); $('qClueSeconds').value = q?.clueSeconds ?? 10; $('qAccepted').value = (q?.accepted || []).join('\n'); $('qSlots').value = q?.slots ?? 5; $('qPairs').value = (q?.pairs || []).map(p => `${p[0]} = ${p[1]}`).join('\n'); $('qSorting').value = (q?.sorting || []).map(p => `${p[0]} = ${p[1]}`).join('\n'); $('qLinkGroups').value = (q?.linkGroups || []).map(g => `${g.link}: ${g.items.join(', ')}`).join('\n'); $('qLinkPoints').value = q?.linkPoints ?? 1; $('qSurvey').value = (q?.survey || []).map(s => `${s[0]} = ${s[1]}`).join('\n'); $('qPair').value = q?.pair || ''; $('qNotOver').checked = !!q?.notOver; $('qTolerance').value = q?.tolerance ?? 0; $('qTolerancePercent').checked = !!q?.tolerancePercent; $('qPartScoring').value = q?.partScoring || 'each'; $('qTieBreaker').checked = !!q?.tieBreaker;
  $('qClipLink').value = q?.clip?.spotify || ''; $('qClipStart').value = q?.clip?.start ?? 0; $('qClipPlay').value = q?.clip?.seconds ?? 30;
  $('qCorrect').value = (q?.correct || []).join('\n'); pinTarget = q?.targets ? null : q?.target || null; pinTargets = q?.targets || null; $('qSeveral').checked = !!q?.targets; $('qRadius').value = Math.round((q?.targets?.[0]?.r ?? q?.target?.r ?? 0.08) * 100);
  $('qSongs').value = (q?.songs || []).map(s => s.media || s.spotify ? `${s.title} | ${s.media || s.spotify}${s.start !== undefined || s.seconds !== undefined ? ` | ${s.start ?? ''} | ${s.seconds ?? ''}` : ''}` : s.title).join('\n'); $('qStartAt').value = q?.startAt ?? 0; $('qSongSeconds').value = q?.songSeconds ?? 0; $('qAutoNext').checked = !!q?.autoNext; $('qClipSeconds').value = q?.clipSeconds ?? 15; $('qRevealNow').checked = !!q?.revealNow;
  clipItems = structuredClone(q?.clips || []); targetClip = q?.targetClip ?? 0; renderClipList();
  $('qFastest').checked = !!q?.fastestFingers; $('qBonusMode').value = q?.bonusMode || 'sliding'; $('qBonusPlaces').value = q?.bonusPlaces ?? 1; $('qEvil').checked = !!q?.evil; $('qWager').value = q?.wager ?? 0;
  $('qHideText').checked = !!q?.hideText; $('qReveal').value = q?.reveal || ''; $('qRevealSeconds').value = q?.revealSeconds || 0; $('qWipeout').checked = !!q?.wipeout;
  $('qPerCall').value = String(q?.perCall || 1); $('qSpeedBingo').checked = !!q?.speed; $('qReactions').checked = !!q?.reactions; $('qReactionPoints').value = q?.reactionPoints ?? 0;
  $('qGoWide').checked = !!q?.goWide; $('qGoWidePoints').value = q?.goWidePoints ?? 0; $('qFifty').checked = !!q?.fiftyFifty; $('qFiftyPoints').value = q?.fiftyPoints ?? 0; $('qMode').value = q?.mode || 'progressive';
  [$('qLinePoints').value, $('qTwoLinePoints').value, $('qHousePoints').value] = q?.stagePoints || [1, 2, 3];
  $('qVariation').value = q?.variation || 'classic'; $('qPenalty').value = q?.penalty ?? 0; $('qPassPenalty').value = q?.passPenalty ?? 0; $('qAgreePoints').value = q?.agreePoints ?? 1; $('qAgreeSeconds').value = q?.agreeSeconds ?? 10;
  $('sheetItems').replaceChildren(); (q?.type === 'sheet' ? q.items : ['']).forEach((item, i) => addSheetItem(item, [q?.itemAnswers?.[i] || '', ...(q?.itemAliases?.[i] || [])].filter(Boolean).join(' / ')));
  $('mediaUpload').value = ''; renderMedia($('mediaPreview'), q); formTypes(); dirty = false;
  $('editorStatus').textContent = q ? 'Saved question loaded' : 'New question — save it to a round';
  $('playSelected').disabled = !q; $('deleteQuestion').disabled = !q;
  renderOutline();
}
// The quiz at a glance beside the editor: every round and its questions; click one to edit it.
function renderOutline() {
  if (!library) return;
  const played = new Set(state?.history.map(q => q.sourceId) || []);
  $('outline').replaceChildren(...library.rounds.map(r => {
    const block = element('div', undefined, 'outline-round' + (r.id === $('roundSelect').value ? ' current' : ''));
    const head = element('button', `${r.title}${r.secret ? ' 🤫' : ''}`, 'outline-title'); head.type = 'button';
    head.onclick = () => {if (r.id !== $('roundSelect').value && guardEditor()) roundOptions(r.id);};
    const list = element('ol');
    list.append(...r.questions.map(q => {
      const li = element('li'), b = element('button', q.text || '(untitled)'); b.type = 'button';
      b.className = (q.id === editingId ? 'current' : '') + (played.has(q.id) ? ' played' : '');
      b.title = `${q.type}${played.has(q.id) ? ' · played tonight' : ''}`;
      b.onclick = () => {if (q.id === editingId || !guardEditor()) return; if (r.id !== $('roundSelect').value) roundOptions(r.id, q.id); else {$('questionSelect').value = q.id; fillQuestion(q);}};
      li.append(b); return li;
    }));
    block.append(head, list); return block;
  }));
  if (!library.rounds.length) $('outline').append(element('p', 'No rounds yet: add one above.', 'muted'));
}
function guardEditor() {return !dirty || confirm('Discard unsaved question changes?');}
function roundOptions(preferredRound, preferredQuestion) {
  selectOptions($('roundSelect'), library.rounds.map(r => [r.id, r.title]), preferredRound);
  selectedRoundId = $('roundSelect').value;
  const r = round();
  $('secretRound').checked = !!r?.secret; $('secretRound').disabled = !r;
  if (document.activeElement !== $('roundIntro')) $('roundIntro').value = r?.intro || ''; $('roundIntro').disabled = !r;
  selectOptions($('questionSelect'), [['', 'New question'], ...(r?.questions || []).map((q, i) => [q.id, `${i + 1}. ${q.text}`])], preferredQuestion ?? '');
  fillQuestion(r?.questions.find(q => q.id === $('questionSelect').value));
  $('libraryStatus').textContent = `${library.rounds.length} ${library.rounds.length === 1 ? 'round' : 'rounds'} · ${library.rounds.reduce((n, r) => n + r.questions.length, 0)} questions · saved on this laptop`;
}
// ---- Round-End Sudden Death: its switch, its time and its own number questions, kept apart from the rounds ----
// Edited here as a copy, and saved together.
let pool = null, poolDirty = false;
const poolChanged = () => {poolDirty = true; $('suddenStatus').textContent = 'Unsaved Sudden Death changes'; renderPoolWarning();};
function fillPool() {
  pool = structuredClone(library.suddenDeath || {enabled: false, seconds: 30, questions: []}); poolDirty = false;
  $('suddenEnabled').checked = pool.enabled; $('suddenSeconds').value = pool.seconds; $('suddenStatus').textContent = ''; renderPool(); renderPoolWarning();
}
// One for each scored round and two spare, as the server counts them (suddenDeathPool in model.js).
function renderPoolWarning() {
  const scores = q => !q.tieBreaker && q.type !== 'vote' && ['points', 'speedBonus', 'linkPoints', 'goWidePoints', 'fiftyPoints', 'penalty', 'passPenalty', 'agreePoints', 'reactionPoints'].some(k => q[k] > 0);
  const rounds = library.rounds.filter(r => r.questions.some(scores)).length, n = pool.questions.length;
  $('suddenCount').textContent = `${n} ${n === 1 ? 'tie-breaker' : 'tie-breakers'}`;
  $('suddenWarning').textContent = $('suddenEnabled').checked && n < rounds + 2 ? `⚠ ${rounds + 2} tie-breakers are recommended: one for each of your ${rounds} scored ${rounds === 1 ? 'round' : 'rounds'}, and two spare. The quiz still works with fewer.` : '';
}
function renderPool() {
  $('suddenList').replaceChildren(...pool.questions.map((q, i) => {
    const row = element('div', undefined, 'sudden-row'); row.dataset.id = q.id;
    const field = (label, key, max, extra = {}) => {const l = element('label', label), input = element(key === 'text' ? 'textarea' : 'input'); input.maxLength = max; input.value = q[key] || ''; input.dataset.field = key; Object.assign(input, extra);
      const check = () => {if (key === 'answer') input.setCustomValidity(/^-?\d{1,15}(\.\d{1,6})?$/.test(input.value.trim()) ? '' : 'A plain number, such as 330: its units go in Units');}; check();
      input.oninput = () => {q[key] = input.value; check(); poolChanged(); preview();}; l.append(input); return l;};
    const grid = element('div', undefined, 'grid'); grid.append(field('Answer (a number)', 'answer', 23, {inputMode: 'decimal', required: true}), field('Units (optional)', 'unit', 30, {placeholder: 'e.g. metres'}));
    const card = element('div', undefined, 'sudden-preview'); card.hidden = true;
    const preview = () => card.replaceChildren(element('p', 'SUDDEN DEATH', 'eyebrow'), element('h3', q.text || '(no question yet)'), element('p', `${$('suddenSeconds').value}s · The closest answer wins one bonus point`, 'muted'), element('p', `Answer: ${[q.answer, q.unit].filter(Boolean).join(' ')}`, 'sudden-key'), element('p', q.answerNote || '', 'muted'));
    const tool = (label, title, fn, cls = 'subtle') => {const b = element('button', label, cls); b.type = 'button'; b.title = title; b.setAttribute('aria-label', title); b.onclick = fn; return b;};
    const move = to => () => {if (to < 0 || to >= pool.questions.length) return; pool.questions.splice(to, 0, ...pool.questions.splice(i, 1)); renderPool(); poolChanged();};
    const tools = element('div', undefined, 'row'); tools.append(tool('↑', 'Move up', move(i - 1)), tool('↓', 'Move down', move(i + 1)), tool('Preview', 'Preview', () => {preview(); card.hidden = !card.hidden;}),
      tool('Delete', 'Delete', () => {pool.questions.splice(i, 1); renderPool(); poolChanged();}, 'danger'));
    row.append(field(`Tie-breaker ${i + 1}`, 'text', 1000, {rows: 2, required: true}), grid, field('Note shown with the answer (optional)', 'answerNote', 300), tools, card);
    return row;
  }));
}
$('suddenEnabled').onchange = $('suddenSeconds').oninput = poolChanged;
$('suddenAdd').onclick = () => {pool.questions.push({id: uid(), text: '', answer: ''}); renderPool(); poolChanged(); $('suddenList').lastElementChild.querySelector('textarea').focus();};
$('suddenForm').onsubmit = e => {e.preventDefault(); action(async () => {
  if (!guardEditor()) return;
  const next = cloneLibrary();
  next.suddenDeath = {enabled: $('suddenEnabled').checked, seconds: Number($('suddenSeconds').value), questions: pool.questions.map(q => ({...q, answer: (q.answer || '').trim()}))};
  // Off and empty: the quiz has no Sudden Death at all, as before it was tried.
  if (!next.suddenDeath.enabled && !next.suddenDeath.questions.length) delete next.suddenDeath;
  poolDirty = false; try {await saveLibrary(next, round()?.id, editingId ?? undefined);} catch (e) {poolDirty = true; throw e;}
}, 'Sudden Death saved');};
async function loadLibrary() {library = await request('library'); $('quizTitle').value = library.title; roundOptions(); fillPool();}
async function saveLibrary(next, roundId, questionId) {
  library = await request('library/save', {revision: library.revision, quiz: next});
  $('quizTitle').value = library.title; roundOptions(roundId, questionId); if (!poolDirty) fillPool(); else renderPoolWarning();
}
const cloneLibrary = () => structuredClone(library);
function readQuestion() {
  const type = $('qType').value, rows = [...$('sheetItems').children], lines = id => $(id).value.split('\n').map(s => s.trim()).filter(Boolean);
  const q = {id: editingId || uid(), text: $('qText').value.trim(), type, seconds: Number($('qSeconds').value), points: Number($('qPoints').value),
    speedBonus: speedTypes.includes(type) ? Number($('qSpeed').value) : 0, fastestFingers: speedTypes.includes(type) && $('qFastest').checked, answer: $('qAnswer').value.trim(), answerNote: $('qNote').value.trim(), aliases: lines('qAliases'), media: $('qMedia').value};
  if (markedTypes.includes(type)) Object.assign(q, {evil: $('qEvil').checked, bonusMode: $('qBonusMode').value, bonusPlaces: Number($('qBonusPlaces').value)});
  if (markedTypes.includes(type) && Number($('qWager').value) > 0) q.wager = Number($('qWager').value);
  if (['choice', 'vote', 'multi'].includes(type)) q.options = lines('qOptions');
  // Two big buttons: the server sets their choices (True/False, Before/After).
  if (type === 'choice' && $('qPair').value) Object.assign(q, {pair: $('qPair').value, options: {trueFalse: ['True', 'False'], beforeAfter: ['Before', 'After']}[$('qPair').value]});
  if (type === 'multi') Object.assign(q, {correct: lines('qCorrect'), wipeout: $('qWipeout').checked});
  if (!['bingo', 'musicbingo', 'clips'].includes(type) && $('qHideText').checked) q.hideText = true;
  if ($('qReveal').value && type === 'picture') q.reveal = $('qReveal').value;
  if (q.reveal && Number($('qRevealSeconds').value) > 0) q.revealSeconds = Number($('qRevealSeconds').value);
  if (type === 'pinpoint') {if (pinTargets) q.targets = pinTargets; else q.target = pinTarget;}
  if (type === 'choice') Object.assign(q, {fiftyFifty: $('qFifty').checked, fiftyPoints: Number($('qFiftyPoints').value)});
  if (type === 'pinpoint' || type === 'wordsnake') Object.assign(q, {goWide: $('qGoWide').checked, goWidePoints: Number($('qGoWidePoints').value)});
  const stagePoints = $('qMode').value === 'progressive' ? {stagePoints: [Number($('qLinePoints').value), Number($('qTwoLinePoints').value), Number($('qHousePoints').value)]} : {};
  if (type === 'bingo') Object.assign(q, {mode: $('qMode').value, media: '', perCall: Number($('qPerCall').value), speed: $('qSpeedBingo').checked, ...stagePoints});
  if (type === 'musicbingo') Object.assign(q, {...stagePoints, reactions: $('qReactions').checked, reactionPoints: Number($('qReactionPoints').value), mode: $('qMode').value, revealNow: $('qRevealNow').checked, startAt: Number($('qStartAt').value), songSeconds: Number($('qSongSeconds').value), autoNext: $('qAutoNext').checked, media: '', songs: lines('qSongs').map(songLine)});
  // Ordering audio clips: a clip for each item (optional), played in the order phones show the items.
  if (type === 'sequence' && clipItems.length) Object.assign(q, {clipSeconds: Number($('qClipSeconds').value), clips: clipItems.map(c => c.spotify ? {spotify: c.spotify, start: c.start ?? 0, ...(c.seconds !== undefined && {seconds: c.seconds}), label: c.label.trim()} : {media: c.media, label: c.label.trim()})});
  if (type === 'clips') Object.assign(q, {clips: clipItems.map(c => c.spotify ? {spotify: c.spotify, start: c.start ?? 0, ...(c.seconds !== undefined && {seconds: c.seconds}), label: c.label.trim()} : {media: c.media, label: c.label.trim()}), targetClip, clipSeconds: Number($('qClipSeconds').value), media: ''});
  if (type === 'sequence') q.items = lines('qItems');
  if (type === 'clues') Object.assign(q, {clues: lines('qClues'), clueSeconds: Number($('qClueSeconds').value)});
  if (type === 'list') Object.assign(q, {accepted: lines('qAccepted'), slots: Number($('qSlots').value)});
  if (type === 'survey') q.survey = lines('qSurvey').filter(l => /=\s*\d+\s*$/.test(l)).map(l => {const at = l.lastIndexOf('='); return [l.slice(0, at).trim(), Number(l.slice(at + 1))];});
  if (type === 'links') Object.assign(q, {linkPoints: Number($('qLinkPoints').value), linkGroups: lines('qLinkGroups').filter(l => l.includes(':')).map(l => {const at = l.indexOf(':'); return {link: l.slice(0, at).trim(), items: l.slice(at + 1).split(',').map(i => i.trim()).filter(Boolean)};})});
  if (type === 'sort') q.sorting = lines('qSorting').filter(l => l.includes('=')).map(l => {const at = l.indexOf('='); return [l.slice(0, at).trim(), l.slice(at + 1).trim()];});
  if (type === 'pairs') q.pairs = lines('qPairs').filter(l => l.includes('=')).map(l => {const at = l.indexOf('='); return [l.slice(0, at).trim(), l.slice(at + 1).trim()];});
  // A sheet answer can list alternatives after the answer: "Shakespeare / William Shakespeare".
  const keys = rows.map(row => row.querySelectorAll('input')[1].value.split(' / ').map(s => s.trim()).filter(Boolean));
  if (type === 'sheet') Object.assign(q, {items: rows.map(row => row.querySelectorAll('input')[0].value.trim()), itemAnswers: keys.map(k => k[0] || ''), itemAliases: keys.map(k => k.slice(1)), partScoring: $('qPartScoring').value, answerNote: ''});
  if (type === 'nearest') Object.assign(q, {places: Number($('qPlaces').value), tieBreaker: $('qTieBreaker').checked, ...($('qNotOver').checked && {notOver: true})});
  if (type === 'number' && Number($('qTolerance').value) > 0) Object.assign(q, {tolerance: Number($('qTolerance').value), ...($('qTolerancePercent').checked && {tolerancePercent: true})});
  if ((type === 'audio' || type === 'sheet') && $('qClipLink').value.trim()) q.clip = {spotify: $('qClipLink').value.trim(), start: Number($('qClipStart').value), seconds: Number($('qClipPlay').value)};
  if (type === 'buzzer') Object.assign(q, {variation: $('qVariation').value, penalty: Number($('qPenalty').value), passPenalty: Number($('qPassPenalty').value), agreePoints: Number($('qAgreePoints').value), agreeSeconds: Number($('qAgreeSeconds').value)});
  return q;
}
$('questionForm').oninput = editorChanged;
$('qType').onchange = $('qReveal').onchange = $('qVariation').onchange = $('qBonusMode').onchange = $('qFastest').onchange = $('qMode').onchange = $('qSongs').onchange = $('qPartScoring').onchange = () => {formTypes(); editorChanged();};
$('clearMedia').onclick = () => {$('qMedia').value = ''; renderMedia($('mediaPreview'), null); pinTarget = null; renderPinTarget(); editorChanged();};
$('addSheetItem').onclick = () => {addSheetItem(); editorChanged();};
$('questionForm').onsubmit = e => {e.preventDefault(); action(async () => {
  if (!round()) throw Error('Add a round first');
  const q = readQuestion(), next = cloneLibrary(), r = next.rounds.find(r => r.id === round().id), index = r.questions.findIndex(old => old.id === q.id);
  if (index < 0) r.questions.push(q); else r.questions[index] = q;
  await saveLibrary(next, r.id, q.id);
}, 'Question saved');};
$('roundSelect').onchange = () => {if (!guardEditor()) {$('roundSelect').value = selectedRoundId; return;} roundOptions($('roundSelect').value);};
$('questionSelect').onchange = () => {if (!guardEditor()) {$('questionSelect').value = editingId || ''; return;} fillQuestion(round()?.questions.find(q => q.id === $('questionSelect').value));};
$('newQuestion').onclick = () => {if (guardEditor()) {$('questionSelect').value = ''; fillQuestion();}};
$('addRound').onclick = () => action(async () => {
  if (!guardEditor()) return; const title = prompt('Round name', `Round ${library.rounds.length + 1}`); if (!title?.trim()) return;
  const next = cloneLibrary(), id = uid(); next.rounds.push({id, title, questions: []}); await saveLibrary(next, id);
});
$('renameRound').onclick = () => action(async () => {const r = round(); if (!r || !guardEditor()) return; const title = prompt('Round name', r.title); if (!title?.trim()) return; const next = cloneLibrary(); next.rounds.find(x => x.id === r.id).title = title; await saveLibrary(next, r.id, editingId);});
$('roundIntro').onchange = () => action(async () => {const r = round(); if (!r || !guardEditor()) {$('roundIntro').value = r?.intro || ''; return;} const next = cloneLibrary(), x = next.rounds.find(x => x.id === r.id), intro = $('roundIntro').value.trim(); if (intro) x.intro = intro; else delete x.intro; await saveLibrary(next, r.id, editingId);});
$('secretRound').onchange = () => action(async () => {const r = round(); if (!r || !guardEditor()) {$('secretRound').checked = !!r?.secret; return;} const next = cloneLibrary(), x = next.rounds.find(x => x.id === r.id); if ($('secretRound').checked) x.secret = true; else delete x.secret; await saveLibrary(next, r.id, editingId);});
$('deleteRound').onclick = () => action(async () => {const r = round(); if (!r || !confirm(`Delete ${r.title} and its saved questions? Played history is retained.`)) return; const next = cloneLibrary(); next.rounds = next.rounds.filter(x => x.id !== r.id); await saveLibrary(next);});
$('deleteQuestion').onclick = () => action(async () => {if (!savedQuestion() || !confirm('Delete this saved question? Played history is retained.')) return; const next = cloneLibrary(); next.rounds.find(r => r.id === round().id).questions = round().questions.filter(q => q.id !== editingId); await saveLibrary(next, round().id);});
for (const [id, delta] of [['moveUp', -1], ['moveDown', 1]]) $(id).onclick = () => action(async () => {
  if (!savedQuestion() || !guardEditor()) return; const next = cloneLibrary(), r = next.rounds.find(r => r.id === round().id), i = r.questions.findIndex(q => q.id === editingId), to = i + delta;
  if (to < 0 || to >= r.questions.length) return; [r.questions[i], r.questions[to]] = [r.questions[to], r.questions[i]]; await saveLibrary(next, r.id, editingId);
});
$('saveTitle').onclick = () => action(async () => {if (!guardEditor()) return; const next = cloneLibrary(); next.title = $('quizTitle').value; await saveLibrary(next, round()?.id, editingId);});
$('reloadLibrary').onclick = () => action(async () => {if (guardEditor() && (!poolDirty || confirm('Discard unsaved Sudden Death changes?'))) await loadLibrary();});
// Quiz files can carry their pictures and sounds inside them as data: URLs, so a quiz moves between laptops in one
// file. Importing uploads each one (once, even if used twice) and swaps in its new /media/ path.
const mediaTypes = {'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'audio/mpeg': '.mp3', 'audio/ogg': '.ogg', 'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/wave': '.wav'};
// A picture's or sound's extension from what it is (its first bytes), as the quiz server checks it: a quiz file may
// label a WebP picture image/jpeg. The declared type when the bytes say nothing known.
function mediaExtension(b, declared) {
  const text = (from, to) => String.fromCharCode(...b.subarray(from, to));
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((x, i) => b[i] === x)) return '.png';
  if (b[0] === 255 && b[1] === 216) return '.jpg';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return '.webp';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WAVE') return '.wav';
  if (text(0, 4) === 'OggS') return '.ogg';
  if (text(0, 3) === 'ID3' || (b[0] === 255 && (b[1] & 224) === 224)) return '.mp3';
  return mediaTypes[declared];
}
async function unpackMedia(quiz) {
  const done = new Map();
  const unpack = async value => {
    const match = typeof value === 'string' && /^data:([^;,]+);base64,(.*)$/s.exec(value);
    if (!match) return value;
    if (!done.has(value)) {
      if (!mediaTypes[match[1]]) throw Error(`Embedded ${match[1]} files are not supported`);
      const bytes = Uint8Array.from(atob(match[2]), c => c.charCodeAt(0));
      done.set(value, await uploadMedia(new File([bytes], `embedded${mediaExtension(bytes, match[1])}`, {type: match[1]})));
    }
    return done.get(value);
  };
  for (const round of quiz?.rounds || []) for (const q of round.questions || []) {
    q.media = await unpack(q.media);
    for (const item of [...(q.clips || []), ...(q.songs || [])]) item.media = await unpack(item.media);
  }
  return quiz;
}
async function readQuizFile(file) {
  if (file.size > 50 * 1024 * 1024) throw Error('Quiz files must be under 50 MB');
  let quiz; try {quiz = JSON.parse(await file.text());} catch {throw Error('That file is not a quiz JSON file');}
  return unpackMedia(quiz);
}
async function packMedia(quiz) {
  const copy = structuredClone(quiz), done = new Map();
  const pack = async path => {
    if (typeof path !== 'string' || !path.startsWith('/media/')) return path;
    if (!done.has(path)) {
      const blob = await (await fetch(path)).blob();
      done.set(path, await new Promise(resolve => {const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsDataURL(blob);}));
    }
    return done.get(path);
  };
  delete copy.revision;
  for (const round of copy.rounds) for (const q of round.questions) {
    q.media = await pack(q.media);
    for (const item of [...(q.clips || []), ...(q.songs || [])]) item.media = await pack(item.media);
  }
  return copy;
}
// Loading a quiz file starts a fresh quiz: the current one's results are saved (and downloaded if anything was
// played), then teams and scores are cleared, as with End quiz & start next.
async function loadQuiz(read) {
  const played = state.history.length || state.teams.length;
  if (played && !confirm('Start a fresh quiz with this file? The current quiz ends: its results are saved and downloaded, and all teams and scores are cleared.')) return;
  const result = await request('new-event', {questions: 'load', quiz: await read()});
  if (played && result.saved) download(`beermat-results-${result.saved.replace(/^results\//, '')}`, result.results);
  await loadLibrary(); reviewId = '';
  return `New quiz loaded: ${library.title}${played && result.saved ? ` — last quiz's results saved in ${result.saved}` : ''}`;
}
$('importQuiz').onchange = () => {const file = $('importQuiz').files[0]; $('importQuiz').value = ''; if (file) action(() => loadQuiz(() => readQuizFile(file)));};
// The example quiz BeerMat comes with, from the quiz server.
$('loadExample').onclick = () => action(() => loadQuiz(async () => unpackMedia((await request('example-quiz')).quiz)));
// A share link from Google Drive: the laptop downloads the file (it must be shared as "Anyone with the link").
$('loadDrive').onclick = () => action(async () => {
  const url = $('driveLink').value.trim(); if (!url) throw Error('Paste the quiz file’s Google Drive link first');
  const loaded = await loadQuiz(async () => unpackMedia((await request('drive', {url})).quiz));
  if (loaded) $('driveLink').value = '';
  return loaded;
});
$('exportQuiz').onclick = () => download('beermat-questions.json', library);
$('exportQuizMedia').onclick = () => action(async () => download(`${library.title.replace(/[^a-zA-Z0-9]+/g, '-') || 'quiz'}-with-media.json`, await packMedia(library)), 'Quiz downloaded with its pictures and sounds');
async function uploadMedia(file) {
  if (file.size > 20 * 1024 * 1024) throw Error(`${file.name}: maximum media file size is 20 MB`);
  const response = await fetch('/api/host/media?name=' + encodeURIComponent(file.name), {method: 'POST', headers: {Authorization: 'Bearer ' + key, 'Content-Type': 'application/octet-stream'}, body: file, signal: AbortSignal.timeout(60000)});
  const data = await response.json(); if (!response.ok) throw Error(`${file.name}: ${data.error}`);
  return data.media;
}
$('mediaUpload').onchange = () => action(async () => {
  const file = $('mediaUpload').files[0]; if (!file) return;
  $('qMedia').value = await uploadMedia(file); renderMedia($('mediaPreview'), {media: $('qMedia').value}); pinTarget = null; renderPinTarget(); editorChanged();
}, 'Media uploaded — save the question to keep it in your quiz');
$('playSelected').onclick = () => action(async () => {
  if (dirty) throw Error('Save the question before playing it');
  const played = state.history.some(q => q.sourceId === editingId);
  if (played && !confirm('This question has already played. Open a fresh copy?')) return;
  await request('start', {id: editingId, expectedQuestion: state.question?.id || null, repeat: played}); chooseTab('live');
}, 'Question opened');
// Once every saved question has been played, Next finishes the quiz instead.
const allPlayed = s => {const played = new Set(s.history.map(q => q.sourceId)), all = library?.rounds.flatMap(r => r.questions).filter(q => !q.tieBreaker) || []; return all.length > 0 && all.every(q => played.has(q.id));};
// Next walks through the quiz: each question, the leaderboard at the end of a round (shown, then revealed position by
// position from the bottom), and finishing, which reveals the final standings the same way.
function nextStep(s) {
  const b = s.board;
  if (b?.active && !b.done) return b.shown === b.rest ? 'revealFirst' : b.second ? 'revealSecond' : 'reveal';
  if (s.settings.ended) return null;
  // After a secret round: back through its answers, then its results (recapState in server.js).
  const r = s.recap;
  if (r?.active && !r.done) return r.shown + 1 >= r.count ? 'recapResults' : 'recapAnswer';
  if (r?.available) return 'recap';
  // Teams level for first place at the end of a round (suddenDeath in server.js).
  if (s.suddenDeath?.blocking) return s.suddenDeath.next ? 'suddenDeath' : 'suddenDeathSkip';
  if (b?.canShow) return 'show';
  if (allPlayed(s)) return 'finish';
  return b?.roundOver ? 'round' : 'question';
}
const nextLabels = {suddenDeath: 'Sudden Death: ask the tie-breaker', suddenDeathSkip: 'Skip Sudden Death', recap: 'Reveal the secret round', recapAnswer: 'Reveal the next secret answer', recapResults: 'Show the round’s results', reveal: 'Reveal next position', revealFirst: 'Reveal the leader', revealSecond: 'Reveal second place', show: 'Show leaderboard', finish: 'Finish quiz & reveal leaderboard', round: 'Start next round', question: 'Start next question'};
$('next').onclick = () => {
  const step = nextStep(state);
  if (step === 'finish') finishQuiz();
  else if (step === 'suddenDeath') suddenDeath('start', 'Tie-breaker opened');
  else if (step === 'suddenDeathSkip') {if (confirm('Skip Sudden Death? Nobody wins the bonus point, and the quiz carries on.')) suddenDeath('skip', 'Sudden Death skipped');}
  else if (step === 'show') action(() => request('board', {action: 'show'}), 'Leaderboard on the TV');
  else if (step === 'recap') action(() => request('recap', {action: 'start'}), 'The secret round’s first answer is on the TV');
  else if (step === 'recapAnswer' || step === 'recapResults') action(() => request('recap', {action: 'next'}), step === 'recapResults' ? 'The round’s results are on the TV' : 'Next secret answer revealed');
  else if (['reveal', 'revealFirst', 'revealSecond'].includes(step)) action(() => request('board', {action: 'next'}), step === 'revealFirst' ? 'The leader revealed' : step === 'revealSecond' ? 'Second place revealed: the full board' : 'Next position revealed');
  else if (step) action(() => request('next', {expectedQuestion: state.question?.id || null}), 'Next question opened');
};
const suddenDeath = (act, done) => action(() => request('sudden-death', {action: act, expectedQuestion: state.question?.id || null}), done);
// Level for first place after the last question: the desk offers the tie-breaker (Next never opens one).
// Phones hosting this quiz (Run the night in the BeerMat app): each can be taken off. No app: the same page in the
// phone's browser, at the address players join + /deck.
function renderDecks(s) {
  const address = s.settings.joinUrl ? s.settings.joinUrl.replace(/\/$/, '') + '/deck' : '';
  $('webDeck').hidden = !address;
  if (address && $('webDeck').dataset.address !== address) {
    $('webDeck').dataset.address = address;
    $('webDeckAddress').textContent = `No app? Scan this, or open ${address} in the phone’s browser, and type the code.`;
    const m = qrMatrix(address), n = m.length, ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
    svg.setAttribute('viewBox', `-4 -4 ${n + 8} ${n + 8}`); svg.setAttribute('shape-rendering', 'crispEdges'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'QR code: ' + address);
    path.setAttribute('d', m.flatMap((row, y) => row.map((dark, x) => dark ? `M${x} ${y}h1v1h-1z` : '')).join(''));
    svg.append(path); $('webDeckQr').replaceChildren(svg);
  }
  const list = $('deckList'), decks = s.decks || [];
  const signature = JSON.stringify(decks);
  if (list.dataset.signature === signature) return;
  list.dataset.signature = signature;
  list.replaceChildren(...decks.map(d => {
    const item = element('li', `${d.name} is hosting (${d.how === 'code' ? 'signed in with a code' : d.how === 'admin' ? 'BeerMat admin' : 'venue account'}) `), off = element('button', 'Disconnect', 'subtle');
    off.type = 'button'; off.onclick = () => action(() => request('deck/disconnect', {id: d.id}), 'That phone can’t host any more');
    item.append(off); return item;
  }));
}
$('deckCodeButton').onclick = () => action(async () => {
  const {code} = await request('deck-code');
  $('deckCodeShown').textContent = `${code.slice(0, 3)} ${code.slice(3)} (works once, for five minutes)`;
  $('deckCodeButton').textContent = 'New code';
  return 'Type the code into the phone';
});
function renderTie(s) {
  const tie = s.tie; $('tiePrompt').hidden = !tie || s.settings.ended; if (!tie) return;
  $('tieText').textContent = `🎯 ${tie.teams.length} teams are tied for first on ${tie.points} ${tie.points === 1 ? 'point' : 'points'}: ${tie.teams.join(', ')}.` +
    (tie.breaker ? '' : ' No tie-breaker is saved: add a Nearest wins question with Tie-breaker ticked in Quizzes.');
  $('playTie').hidden = !tie.breaker; if (tie.breaker) $('playTie').textContent = `Play the tie-breaker: ${tie.breaker.text}`;
}
$('playTie').onclick = () => action(() => request('start', {id: state.tie.breaker.id, expectedQuestion: state.question?.id || null}), 'Tie-breaker opened');
for (const id of ['close', 'pause', 'resume']) $(id).onclick = () => action(() => request(id, {expectedQuestion: state.question?.id || null}), id === 'close' ? 'Answers closed' : id === 'pause' ? 'Timer paused' : 'Timer resumed');
for (const [id, act, done] of [['buzzCorrect', 'correct', 'Marked correct'], ['buzzWrong', 'wrong', 'Marked wrong'], ['buzzPass', 'pass', 'Passed to the next buzzer'], ['startAgree', 'agree', 'Agree countdown started']]) {
  $(id).onclick = () => action(() => request('buzz', {question: state.question.id, action: act, announced: $('announced').value}), done);
}
// The desk plays the clips in order (or just one: `only`) and tells the server when each one starts and ends.
function stopClips() {
  $('clipAudio').pause();
  if (clipRun?.spotify) request('spotify/pause').catch(() => {});
  if (clipRun) request('clip', {question: clipRun.question, clip: -1}).catch(() => {});
  clipRun = null; if (state) renderClipsPanel(state.question);
}
// The order the desk plays a question's clips in: a sound clips game's as listed; ordering audio clips (a put in order
// question with a clip per item) in the order phones show the items, never the right one.
const clipOrder = q => q?.type === 'clips' ? q.clips.map((_, i) => i) : q?.type === 'sequence' && q.clips?.length ? (q.order || q.clips.map((_, i) => i)) : [];
function playClip(i, only = false) {
  const q = state.question, order = clipOrder(q);
  if (!q?.live || i >= order.length) return stopClips();
  const k = order[i], clip = q.clips[k];
  // A Spotify clip plays on the laptop's Spotify app for the question's clip length; the server logs its start.
  if (clip.spotify) {
    const run = clipRun = {question: q.id, index: i, spotify: true};
    request('spotify/play', {question: q.id, clip: k}).then(() => setTimeout(async () => {
      if (clipRun !== run) return;
      await request('spotify/pause').catch(() => {}); await request('clip', {question: q.id, clip: -1}).catch(() => {});
      if (only) return stopClips();
      setTimeout(() => {if (clipRun === run) playClip(i + 1);}, 1500);
    }, (clip.seconds ?? q.clipSeconds) * 1000)).catch(e => {message(e.message, true); if (clipRun === run) stopClips();});
    return renderClipsPanel(q);
  }
  const run = clipRun = {question: q.id, index: i}, audio = $('clipAudio'); let started = false, ended = false;
  audio.src = clip.media;
  // An uploaded clip plays for the question's clip length too (or to its end, if that's sooner).
  audio.onplaying = () => {if (!started && clipRun === run) {started = true; request('clip', {question: q.id, clip: k}).catch(e => message(e.message, true)); setTimeout(() => {if (clipRun === run && !ended) {audio.pause(); audio.onended();}}, (q.clipSeconds ?? 15) * 1000);}};
  audio.onended = async () => {
    if (clipRun !== run || ended) return;
    ended = true;
    if (only) return stopClips();
    await request('clip', {question: q.id, clip: -1}).catch(() => {});
    setTimeout(() => {if (clipRun === run) playClip(i + 1);}, 1500);
  };
  audio.play().catch(() => message('The browser blocked audio — press Play clips again', true));
  renderClipsPanel(q);
}
// An audio question with a Spotify clip: the desk starts it as the question opens (not when the desk is reloaded
// later) and pauses it after its play time; the button plays it again.
let audioClipFor = null, audioClipTimer = null;
async function playAudioClip(q) {
  clearTimeout(audioClipTimer);
  const {seconds} = await request('spotify/play', {question: q.id});
  audioClipTimer = setTimeout(() => request('spotify/pause').catch(() => {}), seconds * 1000);
}
function audioClipCue(q) {
  const ready = !!q?.clip && !!q.live;
  $('replayClip').hidden = !ready;
  if (!ready || audioClipFor === q.id) return;
  audioClipFor = q.id;
  if (q.seconds * 1000 - q.remaining < 5000) playAudioClip(q).catch(e => message(e.message, true));
}
$('replayClip').onclick = () => action(() => playAudioClip(state.question), 'Playing the clip on Spotify');
// A video question: it plays on the TVs, which follow these.
$('videoPlay').onclick = () => action(() => request('video', {question: state.question.id, action: 'play'}), 'The video plays again on the TV');
$('videoStop').onclick = () => action(() => request('video', {question: state.question.id, action: 'stop'}), 'The video stopped on the TV');
function renderClipsPanel(q) {
  const c = q?.clipGame, ordering = q?.type === 'sequence' && !!q.clips?.length; $('clipsPanel').hidden = !(c || ordering) || !q.live;
  if (!c && !ordering) return;
  const i = clipRun?.question === q.id ? clipRun.index : null, order = clipOrder(q);
  $('clipInfo').textContent = ordering ? (i === null ? `${order.length} clips ready, played in the order phones show the items` : `Playing: ${q.items[order[i]]}`)
    : i === null ? `${c.count} clips ready · ${c.taps} taps` : `Playing clip ${i + 1}: ${q.clips[i].label || '(unnamed)'}${i === q.targetClip ? ' — ✓ the right clip' : ''} · ${c.taps} taps`;
  $('playClips').disabled = i !== null || busy; $('stopClips').disabled = i === null;
  // Or just one: to play it again, or out of order. ✓ marks the clip teams should tap for.
  if ($('clipOne').dataset.question !== String(q.id)) {
    $('clipOne').dataset.question = q.id;
    $('clipOne').replaceChildren(...order.map((k, n) => {
      const clip = q.clips[k], b = element('button', ordering ? `▶ ${q.items[k]}` : `▶ ${n + 1}${clip.label ? ` · ${clip.label}` : ''}${n === q.targetClip ? ' ✓' : ''}`, 'subtle'); b.type = 'button';
      b.onclick = () => {enableSound(); if (clipRun) stopClips(); playClip(n, true);};
      return b;
    }));
  }
}
$('playClips').onclick = () => {enableSound(); playClip(0);};
$('stopClips').onclick = stopClips;
// Music bingo song timer: each song stops after the question's play time, and with auto-next the next one follows
// after a short gap, unless someone has called bingo or the game is paused or over. songRun cancels stale timers.
let songTimer = null, songRun = 0;
function stopSongTimer() {clearTimeout(songTimer); songTimer = null; songRun++;}
function timeSong(q, song) {
  const run = songRun, claims = state.question?.bingo?.claims ?? 0, seconds = song.seconds ?? q.songSeconds;
  if (!seconds) return;
  songTimer = setTimeout(async () => {
    if (run !== songRun) return;
    $('songAudio').pause(); if (song.spotify) await request('spotify/pause').catch(() => {});
    const live = state.question;
    // A claim during the song pauses the auto-play so the quizmaster can check it.
    if (!q.autoNext || run !== songRun || live?.id !== q.id || !live.live || live.paused || live.bingo.over || live.bingo.claims > claims || live.bingo.pending > 0 || live.bingo.played >= q.songs.length) return;
    songTimer = setTimeout(() => {if (run === songRun && !$('callNumber').disabled) $('callNumber').click();}, 2000);
  }, seconds * 1000);
}
// --- Sounds & bingo calls ---------------------------------------------------------------------------------------
// Sound files are matched to moments by name (soundnames.js; first match wins).
const soundSlotInfo = Object.entries({startRound: 'Round starts', questionStart: 'Question opens', timerMusic: 'Music while answering (loops)', countdown: 'Final countdown (hits zero at time up)', timeUp: "Time's up",
  endRound: 'Round ends (leaderboard)', correct: 'Correct buzzer answer', wrong: 'Wrong buzzer answer', reveal: 'Answer reveal', bingoCall: 'Bingo number called',
  bingo: 'Someone calls BINGO', applause: 'Winner'}).map(([slot, label]) => [slot, label, slotFiles[slot]]);
const audioFile = file => /\.(mp3|ogg|wav)$/i.test(file.name);
const fileKey = file => (file.webkitRelativePath || file.name).toLowerCase().replace(/\.(mp3|ogg|wav)$/, '');
let soundsSignature = '';
function renderSounds(s) {
  const signature = JSON.stringify([s.sounds, s.bingoCalls?.length, s.soundThemes, s.settings.soundTheme, s.soundThemesByType, s.soundThemeNow]); if (signature === soundsSignature) return; soundsSignature = signature;
  // Themes come from the sound pack's Themes folder; a theme only replaces the moments it has sounds for.
  // A fixed theme, a random one for each question, or one per question type.
  const themeName = name => name || 'Standard sounds';
  selectOptions($('soundTheme'), [['', 'Standard sounds'], ...s.soundThemes.map(name => [name, name]), ...(s.soundThemes.length ? [['@random', 'Random theme for each question'], ['@type', 'Theme by question type']] : [])], s.settings.soundTheme);
  $('soundTheme').disabled = !s.soundThemes.length;
  const mode = s.settings.soundTheme, perQuestion = mode === '@random' || mode === '@type';
  $('themeHint').textContent = !s.soundThemes.length ? 'No themes found. Themes come from a sound pack (soundpack/Themes/<name>/).'
    : `A theme replaces the moments it has a sound for; the rest use the standard sounds. Changing theme resets the moments below to it (added buzzer sounds stay).${perQuestion ? ` Current question: ${themeName(s.soundThemeNow)}.` : ''}`;
  $('themeByType').hidden = mode !== '@type';
  if (mode === '@type') $('themeByType').replaceChildren(...[...$('qType').options].map(option => {
    const label = element('label', option.textContent), select = element('select');
    selectOptions(select, [['', 'Standard sounds'], ...s.soundThemes.map(name => [name, name])], s.soundThemesByType[option.value] ?? '');
    select.onchange = () => {const theme = select.value; action(() => request('settings', {soundThemeByType: {[option.value]: theme}}), `${option.textContent}: ${themeName(theme)}`);};
    label.append(select); return label;
  }));
  $('soundSlots').replaceChildren(...soundSlotInfo.map(([slot, label]) => {
    const row = element('div', undefined, 'sound-slot'), media = s.sounds.slots[slot], pick = element('input'), play = element('button', '▶', 'subtle'), remove = element('button', 'Remove', 'subtle');
    pick.type = 'file'; pick.accept = 'audio/mpeg,audio/ogg,audio/wav'; pick.setAttribute('aria-label', `File for ${label}`);
    pick.onchange = () => {const file = pick.files[0]; if (file) action(async () => {await request('sounds', {slots: {[slot]: await uploadMedia(file)}});}, `${label}: sound saved`);};
    play.type = remove.type = 'button'; play.disabled = remove.disabled = !media; play.title = 'Play here';
    play.onclick = () => {new Audio(media).play().catch(() => {});};
    remove.onclick = () => action(() => request('sounds', {slots: {[slot]: null}}), `${label}: sound removed`);
    row.append(element('strong', label), element('span', !media ? 'none (built-in beep or silent)' : media.startsWith('/sounds/') ? 'BeerMat default' : media.startsWith('/pack/') ? 'from your sound pack' : 'your file', 'muted'), pick, play, remove); return row;
  }));
  $('buzzerStatus').textContent = s.sounds.buzzers.length ? `${s.sounds.buzzers.length} buzzer sounds: ${s.sounds.buzzers.slice(0, 8).map(b => b.name).join(', ')}${s.sounds.buzzers.length > 8 ? '…' : ''}` : 'No buzzer sounds: teams buzz in silence until you add some';
  $('clearBuzzers').disabled = !s.sounds.buzzers.length;
  $('callsStatus').textContent = s.bingoCalls ? `Your own bingo calls are in use (e.g. 4: “${s.bingoCalls[3] || bingoCall(4)}”)` : 'Built-in bingo calls';
  $('defaultCalls').disabled = !s.bingoCalls;
}
// The TV and phones' look: one look, a random one for each question, or one per question type. The looks are the
// themes found in themes/ (the server lists them).
let looks = [];
const lookName = id => looks.find(([value]) => value === id)?.[1] || id;
let looksSignature = '';
function renderLooks(s) {
  const signature = JSON.stringify([s.settings.look, s.looksByType, s.look, s.looks]); if (signature === looksSignature) return; looksSignature = signature;
  looks = s.looks || [];
  if (document.activeElement !== $('look')) selectOptions($('look'), [...looks, ['@random', 'Random look for each question'], ['@type', 'Look by question type']], s.settings.look);
  $('lookNow').textContent = s.settings.look.startsWith('@') ? `(now: ${lookName(s.look)})` : '';
  $('lookByType').hidden = s.settings.look !== '@type';
  if (s.settings.look === '@type' && !$('lookByType').contains(document.activeElement)) $('lookByType').replaceChildren(...[...$('qType').options].map(option => {
    const label = element('label', option.textContent), select = element('select');
    selectOptions(select, looks, s.looksByType[option.value] ?? 'stage');
    select.onchange = () => {const look = select.value; action(() => request('settings', {lookByType: {[option.value]: look}}), `${option.textContent}: ${lookName(look)}`);};
    label.append(select); return label;
  }));
}
$('look').onchange = () => {const look = $('look').value; action(() => request('settings', {look}), look === '@random' ? 'Each question now gets a random look' : look === '@type' ? 'Each question type now has its own look — change them below' : `Look: ${lookName(look)}`);};
$('soundTheme').onchange = () => {const soundTheme = $('soundTheme').value; action(() => request('settings', {soundTheme}), soundTheme ? `Sound theme: ${soundTheme}` : 'Standard sounds');};
$('soundFolder').onchange = () => {const files = [...$('soundFolder').files].filter(audioFile); action(async () => {
  const slots = {};
  for (const [slot, , names] of soundSlotInfo) {
    const file = names.map(name => files.find(f => fileKey(f).endsWith(name) && (fileKey(f) === name || fileKey(f).endsWith('/' + name)))).find(Boolean);
    if (file) slots[slot] = await uploadMedia(file);
  }
  $('soundFolder').value = '';
  if (!Object.keys(slots).length) throw Error('No sound files with recognised names in that folder — pick a file for each moment instead');
  await request('sounds', {slots});
  return `${Object.keys(slots).length} sound effects set: ${soundSlotInfo.filter(([slot]) => slots[slot]).map(([, label]) => label).join(', ')}`;
});};
async function addBuzzers(files) {
  const current = state.sounds.buzzers, names = new Set(current.map(b => b.name.toLowerCase())), added = [];
  for (const file of files.filter(audioFile)) {
    const name = file.name.replace(/\.(mp3|ogg|wav)$/i, '').replace(/[_]+/g, ' ').trim().slice(0, 60);
    if (!name || names.has(name.toLowerCase()) || current.length + added.length >= 200) continue;
    names.add(name.toLowerCase()); added.push({name, media: await uploadMedia(file)});
  }
  await request('sounds', {buzzers: [...current, ...added]});
  return `${added.length} buzzer sounds added — teams can pick them in their phone menu`;
}
$('buzzerFolder').onchange = () => {const files = [...$('buzzerFolder').files]; $('buzzerFolder').value = ''; action(() => addBuzzers(files));};
$('buzzerFiles').onchange = () => {const files = [...$('buzzerFiles').files]; $('buzzerFiles').value = ''; action(() => addBuzzers(files));};
// The shared buzzer library (BeerMat Online): everyone sees what's in it; BeerMat Pro plays, adds and shares clips.
let libraryClip = null;
async function loadBuzzerLibrary() {
  const {buzzers, pro, shared} = await request('buzzer-library', {q: $('librarySearch').value});
  $('libraryNote').textContent = pro ? 'Buzzers other BeerMat venues have shared. Play one, then add it to this laptop’s buzzer sounds. Report anything that shouldn’t be here.'
    : 'Buzzers BeerMat venues have shared. Playing, adding and sharing them is part of BeerMat Pro.';
  $('libraryShare').hidden = !pro;
  const button = (label, fn, cls = 'subtle') => {const b = element('button', label, cls); b.type = 'button'; b.onclick = fn; return b;};
  $('libraryList').replaceChildren(...buzzers.map(b => {
    const li = element('li', `${b.name} · ${b.seconds}s `);
    if (pro) li.append(button('▶ Play', () => request('buzzer-library/play', {id: b.id}).then(clip => {
      libraryClip?.pause();
      libraryClip = new Audio(URL.createObjectURL(new Blob([Uint8Array.from(atob(clip.audio), c => c.charCodeAt(0))], {type: 'audio/mpeg'})));
      return libraryClip.play();
    }).catch(e => message(e.message, true))),
    button('Add', () => action(async () => `“${(await request('buzzer-library/add', {id: b.id})).name}” added: teams can pick it in their phone menu`)),
    button('Report', () => {const reason = prompt(`What’s wrong with “${b.name}”? (For example: it’s offensive, or it’s copied from somewhere without permission.)`); if (reason?.trim()) action(() => request('buzzer-library/report', {id: b.id, reason}), 'Reported: thanks. BeerMat will look at it.');}));
    if (shared.includes(b.id)) li.append(button('Take it out', () => {if (confirm(`Take “${b.name}” out of the shared library?`)) action(async () => {await request('buzzer-library/remove', {id: b.id}); await loadBuzzerLibrary();}, 'Taken out of the library');}, 'subtle danger'));
    return li;
  }));
  if (!buzzers.length) $('libraryList').append(element('li', $('librarySearch').value ? 'Nothing matches.' : 'Nothing shared yet.', 'muted'));
}
$('libraryPanel').ontoggle = () => {if ($('libraryPanel').open) loadBuzzerLibrary().catch(e => message(e.message, true));};
$('librarySearchForm').onsubmit = e => {e.preventDefault(); loadBuzzerLibrary().catch(e2 => message(e2.message, true));};
$('libraryFile').onchange = () => {const file = $('libraryFile').files[0]; if (file && !$('libraryName').value) $('libraryName').value = file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim().slice(0, 60);};
$('libraryShare').onsubmit = e => {
  e.preventDefault();
  action(async () => {
    const file = $('libraryFile').files[0];
    if (file.size > 2 * 1024 * 1024) throw Error('Clips up to 2 MB can be shared: use a shorter one');
    const added = await request('buzzer-library/share', {name: $('libraryName').value, media: await uploadMedia(file), rights: $('libraryRights').checked});
    $('libraryShare').reset(); await loadBuzzerLibrary();
    return `“${added.name}” shared with other BeerMat venues`;
  });
};
// The theme library (BeerMat Online): themes other venues shared, with pictures (fetched through this laptop); with
// Pro, install one as a look here, or share one of this laptop's own (my-themes/). BeerMat looks at each first.
async function loadThemeLibrary() {
  const lib = await request('theme-library', {q: $('themeSearch').value});
  $('themeNote').textContent = lib.onlineError ? `The library can’t be reached: ${lib.onlineError}` : lib.pro ? 'Themes other BeerMat venues shared, each looked at by BeerMat first: on the TV, in the app and in a phone’s browser. Install one to use it as a look.'
    : 'Themes BeerMat venues shared. Installing and sharing them is part of BeerMat Pro.';
  $('themeFolder').textContent = lib.folder;
  const button = (label, fn, cls = 'subtle') => {const b = element('button', label, cls); b.type = 'button'; b.onclick = fn; return b;};
  const installed = new Set(lib.installed.map(t => t.id));
  $('themeList').replaceChildren(...lib.themes.map(t => {
    const li = element('li'), pictures = element('span', undefined, 'theme-pictures');
    for (const kind of ['tv', 'app', 'browser']) if (t.previews.includes(kind)) {
      const img = element('img', undefined, `theme-${kind}`); img.alt = `${t.name}: ${kind}`; pictures.append(img);
      // As a blob: the desk's page shows only pictures from this laptop or blobs.
      request('theme-library/preview', {id: t.id, kind}).then(r => {img.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(r.image), c => c.charCodeAt(0))], {type: r.type}));}).catch(() => img.remove());
    }
    li.append(pictures, element('strong', t.name), element('span', [t.look && 'a look', t.tv && 'TV scenery', t.sounds && 'a sound theme'].filter(Boolean).join(' · '), 'muted'));
    if (installed.has(t.id)) li.append(element('span', '✓ installed', 'good'), button('Remove', () => action(async () => {await request('theme-library/uninstall', {id: t.id}); await loadThemeLibrary();}, 'Removed from this laptop')));
    else if (lib.pro) li.append(button('Install', () => action(async () => {const r = await request('theme-library/install', {id: t.id}); await loadThemeLibrary(); return `“${r.name}” installed: choose it under Look`;})));
    if (lib.pro) li.append(button('Report', () => {const reason = prompt(`What’s wrong with “${t.name}”?`); if (reason?.trim()) action(() => request('theme-library/report', {id: t.id, reason}), 'Reported: thanks. BeerMat will look at it.');}));
    return li;
  }));
  if (!lib.themes.length) $('themeList').append(element('li', $('themeSearch').value ? 'Nothing matches.' : 'No themes shared yet.', 'muted'));
  const shared = new Map(lib.shared.map(t => [t.local, t]));
  $('myThemes').replaceChildren(...lib.mine.map(t => {
    const li = element('li'), mine = shared.get(t.id);
    li.append(element('strong', t.name), element('span', t.builtIn ? `same name as one of BeerMat’s own themes (${t.id}): rename its folder to use it`
      : !mine ? `${t.id}, on this laptop only` : {pending: 'shared: waiting for BeerMat to look at it', approved: 'shared: in the library', rejected: `shared, and turned down: ${mine.note || 'no reason given'}`}[mine.status] || `shared (${mine.status})`, 'muted'));
    if (lib.pro && !t.builtIn) li.append(button(mine ? 'Share again' : 'Share', () => {
      if (!$('themeRights').checked) return message('Tick the box below first: you have the right to share everything in it', true);
      action(async () => {const r = await request('theme-library/share', {id: t.id, rights: true}); await loadThemeLibrary(); return `“${r.name}” sent: BeerMat looks at every theme before it’s in the library`;});
    }));
    if (mine) li.append(button('Take out', () => action(async () => {await request('theme-library/remove', {id: mine.id}); await loadThemeLibrary();}, 'Taken out of the library')));
    return li;
  }));
  if (!lib.mine.length) $('myThemes').append(element('li', 'No themes of your own yet.', 'muted'));
}
$('themePanel').ontoggle = () => {if ($('themePanel').open) loadThemeLibrary().catch(e => message(e.message, true));};
$('themeSearchForm').onsubmit = e => {e.preventDefault(); loadThemeLibrary().catch(e2 => message(e2.message, true));};
$('clearBuzzers').onclick = () => action(async () => {if (confirm('Remove all buzzer sounds? Teams buzz in silence until you add some.')) await request('sounds', {buzzers: []});}, 'Buzzer sounds updated');
// JSON ({"1": "…", …, "90": "…"}), or a plain list of 90 lines (optionally "4: …").
function parseCalls(text) {
  let calls = Array(90).fill('');
  try {
    const data = JSON.parse(text);
    for (let n = 1; n <= 90; n++) calls[n - 1] = String((Array.isArray(data) ? data[n - 1] : data[n]) ?? '').slice(0, 150);
  } catch {
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    lines.forEach((line, i) => {const m = /^(\d{1,2})\s*[:.)\-–]\s*(.*)$/.exec(line), n = m ? Number(m[1]) : i + 1; if (n >= 1 && n <= 90) calls[n - 1] = (m ? m[2] : line).slice(0, 150);});
  }
  if (calls.filter(Boolean).length < 10) throw Error('That file does not look like a list of bingo calls');
  return calls;
}
$('callsFile').onchange = () => {const file = $('callsFile').files[0]; $('callsFile').value = ''; if (file) action(async () => {
  const calls = parseCalls(await file.text()); await request('bingo-calls', {calls});
  const missing = calls.map((c, i) => c ? null : i + 1).filter(Boolean);
  return `${90 - missing.length} bingo calls imported${missing.length ? ` — ${missing.length < 12 ? missing.join(', ') : missing.length + ' numbers'} use the built-in calls` : ''}`;
});};
$('defaultCalls').onclick = () => action(() => request('bingo-calls', {calls: null}), 'Back to the built-in bingo calls');
$('callNumber').onclick = () => action(async () => {
  stopSongTimer();
  const q = state.question, {number, warning} = await request('bingo', {question: q.id});
  if (q.type !== 'musicbingo') return `Called ${number}`;
  const song = q.songs[number - 1], audio = $('songAudio');
  audio.hidden = !song.media;
  if (song.spotify) {audio.pause(); if (!warning) timeSong(q, song); return `Song ${q.bingo.played + 1}: ${song.title}${warning ? ` — ⚠ ${warning}` : ' — playing on Spotify'}`;}
  // A media fragment (#t=) starts an uploaded song at the chosen point.
  const startAt = song.start ?? q.startAt;
  if (song.media) {audio.src = song.media + (startAt ? `#t=${startAt}` : ''); audio.play().then(() => timeSong(q, song)).catch(() => message('Press play on the song player', true));}
  return `Song ${q.bingo.played + 1}: ${song.title}${song.media ? '' : ' — play it from your own music player'}`;
});
$('spinWheel').onclick = () => action(async () => {
  const items = $('wheelItems').value.split('\n').map(s => s.trim()).filter(Boolean);
  const auto = state.settings.displayMode === 'auto';
  if (!auto && state.settings.displayMode !== 'wheel') await request('settings', {displayMode: 'wheel'});
  const wheel = await request('wheel', items.length ? {items} : {});
  $('wheelLast').textContent = `Last spin: ${wheel.items[wheel.result]}`;
  return auto ? 'Wheel spinning on the projector — Auto carries on once the result has shown' : 'Wheel spinning on the projector — set TV shows back to Auto when you are done';
});
$('back').onclick = () => {
  const b = state?.back; if (!b) return;
  if (b.answers && !confirm(`Take this question back? ${b.answers} ${b.answers === 1 ? 'team has' : 'teams have'} answered; those answers are thrown away.`)) return;
  action(() => request('back', {kind: b.kind, ...(b.answers ? {discard: true} : {})}), `Back: ${b.label[0].toLowerCase() + b.label.slice(1)}`);
};
// Single-key shortcuts, also usable from a Stream Deck or presenter remote that sends key presses.
const shortcuts = {backspace: 'back', n: 'next', c: 'close', r: 'reveal', 1: 'buzzCorrect', 2: 'buzzWrong', 3: 'buzzPass', a: 'startAgree', b: 'callNumber', w: 'spinWheel', t: 'timerPause', s: 'showScores'};
document.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || $('panel').hidden || e.target.closest('input,textarea,select,dialog')) return;
  const key = e.key.toLowerCase(), shout = state?.question?.bingo?.pending && {1: 'shoutCorrect', 2: 'shoutWrong'}[key];
  const id = shout || (key === 'p' ? (state?.question?.paused ? 'resume' : 'pause') : key === 's' && state?.question?.held ? 'send' : shortcuts[key]);
  const button = id && $(id);
  if (!button || button.disabled || button.closest('[hidden]')) return;
  e.preventDefault(); if (tab !== 'live') chooseTab('live'); button.click();
});
// Revealing waits for the reveal sound (e.g. a drum roll, up to 10 s): the TV plays it, then the answer appears.
const soundLengths = new Map();
function soundLength(src) {
  if (!src) return Promise.resolve(0);
  if (!soundLengths.has(src)) soundLengths.set(src, new Promise(resolve => {
    const audio = new Audio(); audio.preload = 'metadata';
    audio.onloadedmetadata = () => resolve(Number.isFinite(audio.duration) ? audio.duration : 0); audio.onerror = () => resolve(0);
    setTimeout(() => resolve(0), 3000); audio.src = src;
  }));
  return soundLengths.get(src);
}
$('reveal').onclick = () => {const q = state.question, hide = q.revealed || q.revealing; action(async () => {
  // A rehearsal with fast timers skips the drum roll.
  const delay = hide || state.rehearsal?.options?.speed === 'fast' ? 0 : Math.min(10000, Math.round(await soundLength(state.sounds.slots.reveal) * 1000));
  await request('reveal', {question: q.id, revealed: !hide, delay});
  return hide ? 'Answer hidden' : delay ? `Drum roll… the answer appears in ${Math.ceil(delay / 1000)}s` : 'Answer revealed';
});};
// Queued actions run later, after a refresh may have reset the form, so each handler reads its values straight away.
$('joinDetails').onsubmit = e => {e.preventDefault(); const body = {joinSsid: $('joinSsidInput').value, joinUrl: $('joinUrlInput').value}; action(() => request('settings', body), 'Join details saved — shown on the projector join screen');};
$('titleForm').onsubmit = e => {e.preventDefault(); const title = $('eventName').value; action(() => request('settings', {title}));};
$('registration').onclick = () => action(() => request('settings', {registrationOpen: !state.settings.registrationOpen}));
$('visibility').onclick = () => action(() => request('settings', {leaderboardVisible: !state.settings.leaderboardVisible}));
$('varCheck').onchange = () => action(() => request('settings', {varCheck: $('varCheck').value}), 'VAR Check updated');
$('scramble').onclick = () => action(() => request('settings', {scrambleKeypads: !state.settings.scrambleKeypads}), 'Keypad scrambling updated — applies from the next question');
// Room switches added with Send Question: each a boolean setting, its button saying whether it's on.
const switches = {sendQuestion: 'Send Question', fixedSix: 'Multiple choice A–F', askTable: 'Ask for table numbers', groupBoard: 'Team groups on the TV', slidesAuto: 'Slides after each round', simpleMode: 'Simple mode', countQuizzes: 'Count this venue’s quizzes'};
for (const name of Object.keys(switches)) $(name).onclick = () => action(() => request('settings', {[name]: !state.settings[name]}), `${switches[name]}: ${state.settings[name] ? 'off' : 'on'}`);
$('send').onclick = () => action(() => request('send'), 'Question sent to the phones');
$('flyAnswerForm').onsubmit = e => {e.preventDefault(); const answer = $('flyAnswer').value; action(async () => {await request('fly/answer', {question: state.question.id, answer}); $('flyAnswer').value = '';}, 'Answer set: teams marked');};
$('flyForm').onsubmit = e => {
  e.preventDefault();
  const body = {type: $('flyType').value, options: Number($('flyOptions').value), seconds: Number($('flySeconds').value), points: Number($('flyPoints').value), text: $('flyText').value};
  action(() => request('fly', body), 'On the fly: read it out now');
};
// Wheels: weighted teams, a random number, saved lists and rollover jackpots (server.js spinWheel).
const spin = body => action(async () => {
  if (!['auto', 'wheel'].includes(state.settings.displayMode)) await request('settings', {displayMode: 'wheel'});
  const wheel = await request('wheel', body);
  $('wheelLast').textContent = `Last spin: ${wheel.items[wheel.result]}${wheel.note ? ` · ${wheel.note}` : ''}`;
  return `Spinning on the TV${wheel.note ? ` · ${wheel.note}` : ''}`;
});
$('spinWeighted').onclick = () => spin({kind: 'weighted'});
$('spinNumber').onclick = () => {const min = Number($('wheelFrom').value), max = Number($('wheelTo').value); spin({kind: 'number', min, max});};
$('saveWheel').onclick = () => {const items = $('wheelItems').value.split('\n').map(x => x.trim()).filter(Boolean), name = $('wheelName').value; action(() => request('wheels', {action: 'save', wheel: {name, kind: 'custom', items}}), `Wheel saved: ${name}`);};
$('saveRollover').onclick = () => {
  const wheel = {name: $('rolloverName').value, kind: 'rollover', prize: $('rolloverPrize').value, base: Number($('rolloverBase').value), step: Number($('rolloverStep').value), slices: Number($('rolloverSlices').value)};
  action(() => request('wheels', {action: 'save', wheel}), `Jackpot saved: ${wheel.name}`);
};
function renderWheels(s) {
  const signature = JSON.stringify(s.wheels); if ($('savedWheels').dataset.wheels === signature) return; $('savedWheels').dataset.wheels = signature;
  $('savedWheels').replaceChildren(...s.wheels.map(w => {
    const li = element('li'), go = element('button', 'Spin', 'subtle'), remove = element('button', 'Delete', 'danger subtle'); go.type = remove.type = 'button';
    go.onclick = () => spin({saved: w.id}); remove.onclick = () => action(() => request('wheels', {action: 'delete', id: w.id}), 'Wheel deleted');
    li.append(element('span', `${w.name} · ${w.kind === 'rollover' ? `jackpot ${w.prize}${w.amount}` : w.kind === 'number' ? `${w.min}–${w.max}` : `${w.items.length} slices`}`), go, remove);
    return li;
  }));
}
$('fastFirst').onclick = () => {const team = $('fastTeam').value; action(async () => `Fast Track: +${(await request('fasttrack', {team, action: 'first'})).points} points, into first place`);};
$('fastWheel').onclick = () => {const team = $('fastTeam').value; action(async () => {
  if (!['auto', 'wheel'].includes(state.settings.displayMode)) await request('settings', {displayMode: 'wheel'});
  const wheel = await request('fasttrack', {team, action: 'wheel'}); return `Fast Track wheel: ${wheel.items[wheel.result]}${wheel.note ? ` · ${wheel.note}` : ''}`;
});};
// Slides between rounds: pictures uploaded to the quiz's media, each shown for its own time.
$('slideUpload').onchange = () => action(async () => {
  const slides = [...state.slides]; for (const file of $('slideUpload').files) slides.push({media: await uploadMedia(file), seconds: Number($('slideSeconds').value)});
  $('slideUpload').value = ''; await request('slides', {slides});
}, 'Slides added');
$('slideUse').onclick = () => {const seconds = Number($('slideSeconds').value); action(() => request('slides', {slides: state.slides.map(x => ({media: x.media, seconds}))}), 'Slide time saved');};
$('slideClear').onclick = () => action(() => request('slides', {slides: []}), 'Slides removed');
// How each question went: the share of teams that scored and their average time.
async function showReport(event) {
  const {questions} = await request('report', event ? {event} : {});
  $('reportList').replaceChildren(...questions.map(q => {
    const li = element('li'), share = q.answered ? q.scored / q.answered : 0, bar = element('span', undefined, 'bar'), fill = element('span', undefined, share >= 0.66 ? '' : share >= 0.33 ? 'mid' : 'low');
    fill.style.width = `${Math.round(share * 100)}%`; bar.append(fill);
    li.append(element('span', q.text), bar, element('span', q.answered ? `${Math.round(share * 100)}% of ${q.answered}` : 'no answers'), element('span', q.averageMs === null ? '' : `${(q.averageMs / 1000).toFixed(1)}s`, 'muted'));
    return li;
  }));
  if (!questions.length) $('reportList').append(element('li', 'No questions finished yet.', 'muted'));
  $('reportDialog').showModal();
}
$('reportNow').onclick = () => showReport('').catch(e => message(e.message, true));
$('phrases').onclick = () => action(() => request('settings', {bingoPhrases: !state.settings.bingoPhrases}));
$('caller').onclick = () => action(() => request('settings', {bingoVoice: !state.settings.bingoVoice}));
$('board').onclick = () => action(() => request('settings', {bingoBoard: !state.settings.bingoBoard}));
$('online').onclick = () => action(() => request('settings', {onlineAfterJoin: !state.settings.onlineAfterJoin}));
$('waitingRoom').onclick = () => action(() => request('settings', {waitingRoom: !state.settings.waitingRoom}), 'Waiting room updated — applies to teams joining from now on');
$('admitAll').onclick = () => action(() => request('admit'), 'Everyone waiting has been let in');
$('showScores').onclick = () => action(() => request('settings', {showScores: !state.settings.showScores}), 'Leaderboard updated');
$('maxTeamsForm').onsubmit = e => {e.preventDefault(); const maxTeams = Number($('maxTeams').value); action(() => request('settings', {maxTeams}), 'Team limit saved');};
$('timerForm').onsubmit = e => {e.preventDefault(); const body = {action: 'start', seconds: Number($('timerMinutes').value) * 60 + Number($('timerSeconds').value), label: $('timerLabel').value}; action(() => request('timer', body), 'Countdown started on the TV');};
$('timerPause').onclick = () => action(() => request('timer', {action: state.timer?.endsAt === null ? 'resume' : 'pause'}), 'Countdown updated');
$('timerStop').onclick = () => action(() => request('timer', {action: 'stop'}), 'Countdown removed from the TV');
function renderTimer() {
  const timer = state?.timer; if (!timer) {$('timerNow').textContent = ''; $('timerPause').disabled = $('timerStop').disabled = true; return;}
  const left = timer.endsAt === null ? timer.remaining : Math.max(0, timer.endsAt - Date.now() - offset), secs = Math.ceil(left / 1000);
  $('timerNow').textContent = left <= 0 ? `⏰ ${timer.label || 'Countdown'}: time’s up` : `⏱ ${timer.label || 'Countdown'}: ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}${timer.endsAt === null ? ' (paused)' : ''}`;
  $('timerPause').textContent = timer.endsAt === null ? 'Resume' : 'Pause'; $('timerPause').disabled = busy || left <= 0; $('timerStop').disabled = busy;
}
$('photos').onclick = () => action(() => request('settings', {teamPhotos: !state.settings.teamPhotos}));
$('blockedForm').onsubmit = e => {e.preventDefault(); const blockedWords = $('blockedWords').value; action(() => request('settings', {blockedWords}), 'Blocked words saved');};
$('tvLanguage').onchange = () => {const language = $('tvLanguage').value; action(() => request('settings', {language}), 'TV language updated (phones use their own language)');};
$('displayMode').onchange = () => {const displayMode = $('displayMode').value; action(() => request('settings', {displayMode}));};
const finishQuiz = () => action(async () => {
  const tie = state.tie, tied = tie ? `${tie.teams.join(', ')} are tied for first${tie.breaker ? ' and the tie-breaker hasn\'t been played' : ''}. ` : '';
  if (!state.settings.ended && !confirm(`${tied}Finish this quiz and close answers and registration? You can resume it later.`)) return;
  // Finishing puts the final leaderboard on the projector (a secret round's scores included), revealed position by
  // position with Next; the winner celebration is one choice away under TV shows.
  if (state.settings.ended) return request('settings', {ended: false});
  await request('settings', {ended: true, leaderboardVisible: true, ...(state.settings.displayMode === 'auto' ? {} : {displayMode: 'leaderboard'})});
  if (state.question) await request('board', {action: 'show'});
}, 'Quiz status updated');
$('finish').onclick = finishQuiz;
document.addEventListener('pointerdown', enableSound);
$('loginForm').onsubmit = async e => {e.preventDefault(); await action(async () => {
  key = (await api('login', {key: $('key').value})).key; writeStorage('beermat-host', key, true); $('key').value = ''; updates.reconnect(); await loadLibrary();
}, 'Quiz desk unlocked');};
// Quiz night: the laptop's own Wi-Fi and setup jobs. Only on the laptop itself; hidden anywhere else.
let laptop = null, laptopTimer = null, panelsLoaded = false, network = null, past = null;
// Screens: only in the desktop app (preload.cjs), which owns the TV window.
const desktop = window.beermatDesktop;
function renderScreens(info) {
  $('screensPanel').hidden = false;
  const tv = info.displays.find(d => d.audience);
  $('tvState').textContent = !info.open ? '○ TV window closed' : info.blanked ? '■ TV blanked' : info.fullscreen ? `● TV on ${tv?.label || 'second screen'}` : '● TV preview window';
  $('screensInfo').textContent = info.windowed ? 'One screen connected: the TV opens as a preview window. Plug in a TV or projector and it shows the quiz full screen by itself.'
    : `${info.displays.length} screens: the desk is on ${info.displays.find(d => d.desk)?.label}, the TV on ${tv?.label}.`;
  $('tvScreen').replaceChildren(element('option', 'Automatic'), ...info.displays.filter(d => !d.desk || info.displays.length === 1).map(d => {const o = element('option', `${d.label} (${d.width}×${d.height})`); o.value = String(d.id); return o;}));
  $('tvScreen').options[0].value = 'auto'; $('tvScreen').disabled = info.windowed;
  $('tvOpen').hidden = info.open; $('tvClose').hidden = !info.open; $('tvBlank').disabled = !info.open;
  $('tvBlank').textContent = info.blanked ? 'Show the TV again' : 'Blank the TV';
  $('tvSwap').disabled = info.displays.length < 2;
  $('tvAuto').textContent = `Open by itself: ${info.autoOpen ? 'on' : 'off'}`;
  const sound = info.sound || {choice: 'auto', active: null, outputs: []}, names = [...new Set([...sound.outputs, ...(['auto', 'laptop'].includes(sound.choice) ? [] : [sound.choice])])];
  if (document.activeElement !== $('tvSound')) selectOptions($('tvSound'), [['auto', 'Automatic: the TV’s HDMI or DisplayPort sound when it is full screen'], ['laptop', 'Same as the laptop'], ...names.map(n => [n, sound.outputs.includes(n) ? n : `${n} (not connected)`])], sound.choice);
  $('tvSoundState').textContent = sound.active ? `🔊 Playing through ${sound.active}` : '🔊 Playing through the laptop’s sound output';
  screensInfo = info;
  if (state) renderTonight(state);
}
let screensInfo = null;
if (desktop) {
  desktop.screens().then(renderScreens); desktop.onScreens(renderScreens);
  // The desk's action() puts buttons back as they were afterwards, so the panel is drawn again once it has finished.
  const run = (fn, done) => {action(fn, done); actionQueue.then(() => desktop.screens()).then(renderScreens);};
  $('tvOpen').onclick = () => run(() => desktop.openTv(), 'TV window open');
  $('tvClose').onclick = () => run(() => desktop.closeTv(), 'TV window closed');
  $('tvBlank').onclick = () => run(() => desktop.blank(!screensInfo?.blanked), 'TV updated');
  $('tvSwap').onclick = () => run(() => desktop.swap(), 'Screens swapped');
  $('tvAuto').onclick = () => run(() => desktop.autoOpen(!screensInfo?.autoOpen), 'Saved');
  $('tvSound').onchange = () => run(() => desktop.tvSound($('tvSound').value), 'TV sound chosen');
  $('tvScreen').onchange = () => run(() => desktop.chooseTv($('tvScreen').value === 'auto' ? null : Number($('tvScreen').value)), 'TV screen chosen');
  $('appBackup').onclick = () => action(async () => {const file = await desktop.backup(); return file ? `Backup saved: ${file}` : 'No backup made';});
  $('appRestore').onclick = () => desktop.restore();
  $('appData').onclick = () => desktop.openDataFolder();
  $('appLogs').onclick = () => desktop.openLogs();
  $('appKey').onclick = () => desktop.showKey();
  $('appBrowser').onclick = () => desktop.openInBrowser();
}
// Past quizzes kept on this laptop, and optional sharing with BeerMat Online.
async function loadHistory() {
  try {past = await request('results');} catch {past = null;}
  renderHistory();
}
function renderHistory() {
  $('historyPanel').hidden = !past || !state; if (!past || !state) return;
  $('historyList').replaceChildren(...past.events.map(e => {
    const li = element('li', `${new Date(e.finished).toLocaleDateString()} — ${e.title}: ${e.teams} teams${e.winner ? `, won by ${e.winner}` : ''} `);
    const report = element('button', '📊 Report', 'subtle'); report.type = 'button'; report.onclick = () => showReport(e.event).catch(err => message(err.message, true));
    li.append(report);
    const remove = element('button', 'Delete', 'subtle'); remove.type = 'button';
    remove.onclick = () => {if (confirm(`Delete the results of “${e.title}” from this laptop?`)) action(async () => {await request('results/delete', {event: e.event}); await loadHistory();}, 'Results deleted');};
    li.append(remove); return li;
  }));
  if (!past.events.length) $('historyList').append(element('li', 'No finished quizzes yet.', 'muted'));
  $('historyClear').hidden = !past.events.length;
  $('historyPending').textContent = past.pending ? `${past.pending} waiting to send${past.lastError ? ` (${past.lastError})` : ''}` : '';
  $('venueKeyId').textContent = past.venueKeyId; $('venueKey').value = past.venueKey;
  $('shareResults').textContent = `Share results: ${state.settings.shareResults ? 'on' : 'off'}`;
  $('syncNow').hidden = !past.pending;
  renderRegulars();
}
function renderRegulars() {
  $('regularsPanel').hidden = !past; if (!past) return;
  const find = $('regularsFilter').value.trim().toLowerCase(), shown = past.regulars.filter(r => r.name.toLowerCase().includes(find));
  $('regularsList').replaceChildren(...shown.map(r => {
    const li = element('li'); li.append(r.photo ? avatar(r.photo) : element('span', undefined, 'avatar'), element('strong', r.name), element('span', `PIN ${r.pin}`, 'pin'), element('span', `last played ${new Date(r.lastPlayed).toLocaleDateString()}`, 'muted'));
    const forget = element('button', 'Forget', 'subtle'); forget.type = 'button';
    forget.onclick = () => {if (confirm(`Forget “${r.name}”? Their PIN stops working and their saved photo is deleted.`)) action(async () => {await request('regulars/forget', {id: r.id}); await loadHistory();}, 'Team forgotten');};
    li.append(forget); return li;
  }));
  if (!shown.length) $('regularsList').append(element('li', past.regulars.length ? 'No team by that name.' : 'No returning teams yet: teams are saved when a quiz finishes.', 'muted'));
}
$('regularsFilter').oninput = renderRegulars;
$('historyClear').onclick = () => {if (confirm('Delete every past quiz’s results from this laptop? This cannot be undone.')) action(async () => {await request('results/delete', {all: true}); await loadHistory();}, 'Past results deleted');};
$('shareResults').onclick = () => action(async () => {await request('settings', {shareResults: !state.settings.shareResults}); await loadHistory();}, 'Sharing updated');
$('syncNow').onclick = () => action(async () => {await request('results/sync'); await loadHistory();}, 'Sent what could be sent');
// Your venue on BeerMat Online. Venues join by buying Pro on the website; their operators run them here. The laptop's server holds
// the sign-in and passes on the calls, so this page never talks to the internet itself.
let venueAccount = null, myVenues = [], venue = null;
const venueDays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const onlineCall = (method, path, body) => request('online/call', {method, path, body});
async function loadVenue() {
  try {venueAccount = await request('online/account');} catch (e) {return message(e.message, true);}
  if (!past) await loadHistory();
  myVenues = []; venue = null;
  if (venueAccount.signedIn) try {
    myVenues = (await onlineCall('GET', '/v1/me/venues')).venues;
    const pick = myVenues.find(v => v.id === $('venuePick').value) || myVenues[0];
    if (pick) venue = {...pick, ...await onlineCall('GET', '/v1/venues/' + encodeURIComponent(pick.id))};
  } catch (e) {message(e.message, true); venueAccount = await request('online/account').catch(() => venueAccount);}
  renderVenue();
}
function renderVenue() {
  const signedIn = !!venueAccount?.signedIn;
  $('venueService').textContent = venueAccount?.signedIn ? `Signed in as ${venueAccount.email}` : '';
  $('venueSignedOut').hidden = signedIn; $('venueSignedIn').hidden = !signedIn;
  if (venueAccount?.service) $('venueForgot').href = venueAccount.service.replace(/\/$/, '') + '/reset';
  if (!signedIn) return;
  $('venueWho').textContent = `Signed in as ${venueAccount.name} (${venueAccount.email})`;
  $('venueNone').hidden = !!venue; $('venueDetails').hidden = !venue;
  if (!venue) return;
  $('venuePickLabel').hidden = myVenues.length < 2;
  // The venue's plan: Pro (on the map once BeerMat has checked it) or Free (not on the map); a card subscription is
  // managed on Stripe's own page.
  const pro = venue.plan === 'pro';
  $('venuePlan').textContent = pro ? `BeerMat Pro${venue.planUntil ? `, paid until ${longDate(venue.planUntil)}` : ''}${venue.approved ? ' · on the map' : ' · on the map once BeerMat has checked it'}` : 'BeerMat Free: not on the map';
  $('venueBilling').hidden = !venue.billing; $('venueGetPro').hidden = pro; $('planBilling').hidden = !venue.billing; $('planGetPro').hidden = pro || !!venue.billing;
  $('venuePick').replaceChildren(...myVenues.map(v => {const o = element('option', `${v.name}, ${v.town}`); o.value = v.id; o.selected = v.id === venue.id; return o;}));
  for (const [field, key] of [['vName', 'name'], ['vTown', 'town'], ['vPostcode', 'postcode'], ['vAddress', 'address'], ['vWebsite', 'website'], ['vLat', 'lat'], ['vLon', 'lon']]) $(field).value = venue[key] ?? '';
  $('vNights').replaceChildren(...venueDays.map(day => {
    const night = venue.quizNights?.find(n => n.day === day), label = element('label', undefined, 'night'), on = element('input'), time = element('input');
    on.type = 'checkbox'; on.checked = !!night; on.dataset.day = day; on.setAttribute('aria-label', `Quiz on ${day}`);
    time.type = 'time'; time.value = night?.time || '20:00'; time.dataset.time = day; time.disabled = !night; time.setAttribute('aria-label', `${day} start time`);
    on.onchange = () => {time.disabled = !on.checked;};
    label.append(on, document.createTextNode(` ${day[0].toUpperCase()}${day.slice(1, 3)} `), time);
    return label;
  }));
  const registered = past && venue.keys?.includes(past.venueKeyId);
  $('venueLaptop').textContent = registered ? '✓ This laptop is registered: its shared results count for this venue.' : 'This laptop isn’t registered to this venue yet.';
  $('venueRegister').hidden = !!registered;
  // Regular nights (the day checkboxes above) are published by themselves, four weeks ahead; any week can be cancelled.
  $('venueEvents').replaceChildren(...venue.events.map(e => {
    const at = new Date(e.startsAt), every = e.regular ? ` · every ${at.toLocaleDateString([], {weekday: 'long'})}` : '';
    const li = element('li', `${at.toLocaleString([], {weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'})} — ${e.title}${every}${e.entry ? ` (${e.entry})` : ''} `);
    const cancel = element('button', e.regular ? 'Cancel this week' : 'Cancel', 'subtle'); cancel.type = 'button';
    cancel.onclick = () => {if (confirm(e.regular ? `Cancel the quiz on ${at.toLocaleDateString([], {weekday: 'long', day: 'numeric', month: 'long'})}? The other weeks still go ahead.` : `Cancel “${e.title}”? It disappears from the app.`)) action(async () => {await onlineCall('DELETE', '/v1/events/' + e.id); await loadVenue();}, 'Quiz night cancelled');};
    li.append(cancel); return li;
  }));
  if (!venue.events.length) $('venueEvents').append(element('li', 'No quiz nights published yet.', 'muted'));
}
$('venueSignIn').onsubmit = e => {e.preventDefault(); action(async () => {venueAccount = await request('online/signin', {email: $('venueEmail').value, password: $('venuePassword').value}); $('venuePassword').value = ''; await loadVenue(); await fetchPlan();}, 'Signed in to BeerMat Online');};
$('venueSignUp').onsubmit = e => {e.preventDefault(); if (!$('venueSignIn').reportValidity()) return; action(async () => {venueAccount = await request('online/signup', {email: $('venueEmail').value, password: $('venuePassword').value, displayName: $('venueName').value}); $('venuePassword').value = ''; await loadVenue();}, 'Account created');};
$('venueSignOut').onclick = () => action(async () => {await request('online/signout'); await loadVenue();}, 'Signed out');
$('venuePick').onchange = () => loadVenue();
$('vLocate').onclick = () => action(async () => {const at = await request('online/locate', {postcode: $('vPostcode').value}); $('vLat').value = at.lat; $('vLon').value = at.lon;}, 'Found: save the venue to keep it');
$('venueForm').onsubmit = e => {
  e.preventDefault();
  const lat = $('vLat').value.trim(), lon = $('vLon').value.trim();
  if (!lat !== !lon || (lat && (!Number.isFinite(+lat) || !Number.isFinite(+lon)))) return message('Give both latitude and longitude as numbers, or neither', true);
  action(async () => {
    await onlineCall('PATCH', '/v1/venues/' + encodeURIComponent(venue.id), {name: $('vName').value, town: $('vTown').value, postcode: $('vPostcode').value, address: $('vAddress').value,
      website: $('vWebsite').value.trim(), lat: lat ? +lat : null, lon: lon ? +lon : null,
      quizNights: venueDays.filter(day => document.querySelector(`[data-day=${day}]`).checked).map(day => ({day, time: document.querySelector(`[data-time=${day}]`).value || '20:00'}))});
    await loadVenue();
  }, 'Venue saved');
};
// The plan comes with the laptop's registration: fetch it straight away rather than wait for Check my plan. A laptop
// that isn't registered yet simply stays as it is.
async function fetchPlan() {try {const plan = await request('plan/refresh'); renderPlan(plan); return plan;} catch {return null;}}
$('venueRegister').onclick = () => action(async () => {
  await onlineCall('POST', `/v1/venues/${encodeURIComponent(venue.id)}/keys`); await loadVenue();
  const plan = await fetchPlan();
  return plan ? `This laptop is registered: ${plan.name}` : 'This laptop is registered';
});
$('eventForm').onsubmit = e => {
  e.preventDefault();
  const startsAt = new Date($('eStart').value).getTime();
  if (!Number.isFinite(startsAt)) return message('Choose when the quiz starts', true);
  action(async () => {
    await onlineCall('POST', `/v1/venues/${encodeURIComponent(venue.id)}/events`, {title: $('eTitle').value, startsAt, entry: $('eEntry').value, format: $('eFormat').value, details: $('eDetails').value});
    for (const id of ['eTitle', 'eStart', 'eEntry', 'eFormat', 'eDetails']) $(id).value = '';
    await loadVenue();
  }, 'Quiz night published');
};
// How players join: the quiz hotspot, or the venue's own network (any computer, no laptop controls needed).
async function loadNetwork() {
  try {network = await request('network');} catch {network = null;}
  renderNetwork();
}
function renderNetwork() {
  $('networkPanel').hidden = !network || !state; if (!network || !state) return;
  const s = state.settings, lan = s.joinMode === 'lan';
  if (document.activeElement !== $('joinMode')) $('joinMode').value = s.joinMode || 'hotspot';
  $('lanControls').hidden = $('joinMode').value !== 'lan';
  $('joinModeNow').textContent = s.online ? '● Online link' : lan ? `● Venue network: ${s.joinUrl.replace(/^https?:\/\//, '')}` : '● Quiz Wi-Fi';
  const chosen = $('lanAddress').value, usable = network.addresses.filter(a => a.kind !== 'hotspot');
  $('lanAddress').replaceChildren(...usable.map(a => {const o = element('option', `${a.address} — ${a.name}${a.kind === 'virtual' ? ' (virtual: phones can’t reach it)' : ''}`); o.value = a.address; return o;}));
  if (!usable.length) $('lanAddress').append(element('option', 'Not on a network'));
  $('lanAddress').value = usable.some(a => a.address === chosen) ? chosen : usable[0]?.address || '';
  $('useLan').disabled = !usable.length;
  if (!$('lanSsid').value && document.activeElement !== $('lanSsid') && lan) $('lanSsid').value = s.joinSsid;
}
$('joinMode').onchange = () => {
  if ($('joinMode').value === 'hotspot') return action(() => request('settings', {joinMode: 'hotspot', joinUrl: `http://${laptop?.wifi?.address || (laptop?.platform === 'windows' ? '192.168.137.1' : '10.42.0.1')}${laptop?.platform === 'windows' ? ':' + (location.port || '3000') : ''}`}), 'Players join on the quiz Wi-Fi');
  renderNetwork();
};
$('useLan').onclick = () => action(async () => {
  const address = $('lanAddress').value, url = `http://${address}${network.port === 80 ? '' : ':' + network.port}`;
  await request('settings', {joinMode: 'lan', joinUrl: url, ...($('lanSsid').value.trim() ? {joinSsid: $('lanSsid').value.trim()} : {})});
}, 'The TV now shows the venue network address');
$('checkLan').onclick = () => action(async () => {
  $('lanChecks').replaceChildren(element('li', 'Checking…'));
  const {checks} = await request('network/check');
  $('lanChecks').replaceChildren(...checks.map(c => element('li', `${c.status === 'ok' ? '✓' : c.status === 'warn' ? '⚠' : 'ℹ'} ${c.text}`, c.status === 'warn' ? 'warning' : c.status === 'ok' ? 'good' : 'muted')));
}, 'Connection checked');
async function loadLaptop() {
  clearTimeout(laptopTimer);
  try {laptop = await request('laptop');} catch {laptop = null;}
  renderLaptop();
  // Quicker while something runs, so its result shows up.
  if (laptop) laptopTimer = setTimeout(loadLaptop, Object.values(laptop.jobs).some(j => j.running) || (laptop.online && !laptop.online.ready) ? 1500 : 10000);
}
const jobText = (id, job, working) => {$(id).textContent = job?.running ? working : job?.message || ''; $(id).classList.toggle('warning', job?.ok === false);};
function renderLaptop() {
  $('laptopPanel').hidden = !laptop; if (!laptop) return;
  if (state) renderTonight(state);
  const w = laptop.wifi, job = laptop.jobs.wifi, working = !!job?.running, on = w.running;
  const where = c => c.connected ? `on ${c.network}, shares it` : c.hosting ? 'hosting the quiz Wi-Fi' : 'free';
  $('wifiControls').hidden = !w.available || !laptop.local;
  $('wifiState').textContent = !w.available ? '' : working ? '⏳ Working…' : on?.ssid ? `● “${on.ssid}” is on` : '○ Quiz Wi-Fi off';
  $('wifiInfo').textContent = !laptop.local ? (on?.ssid ? `The quiz Wi-Fi “${on.ssid}” is on. It can only be changed at the laptop.` : 'The quiz Wi-Fi can only be started at the laptop (it isn’t needed for online quizzes).')
    : !w.available && w.reason ? `This laptop can’t host a quiz Wi-Fi: ${w.reason}` : !w.available ? 'This laptop has no Wi-Fi control (NetworkManager), so use ./scripts/quiz-night.sh or your own hotspot.'
    : on?.ssid ? `Phones join “${on.ssid}” and open http://${w.address || '10.42.0.1'}${w.platform === 'windows' ? ':' + (location.port || '3000') : ''}. Hosted on ${on.interface === 'bm0' ? 'the Wi-Fi card beside your home Wi-Fi' : on.interface}.`
    : !w.wifiOn ? 'Wi-Fi is switched off on this laptop.'
    : !w.pick && w.reason ? w.reason
    : w.cards.length ? 'Wi-Fi cards: ' + w.cards.map(c => `${c.name} (${c.ap ? where(c) : 'can’t host'})`).join(' · ') : 'No Wi-Fi card found.';
  // Windows: each part of the quiz Wi-Fi said separately, and never "kept off the internet" until phones confirm it.
  const iso = on?.isolation;
  $('wifiChecks').hidden = !iso;
  const row = (state, text) => {const li = element('li', undefined, state); li.append(element('span', {ok: '✓', todo: '○', warning: '⚠'}[state], 'tick'), element('span', text)); return li;};
  const port = location.port || '3000';
  if (iso) $('wifiChecks').replaceChildren(
    row('ok', `Quiz Wi-Fi on${on.adapter ? ` (${on.adapter}, ${on.address})` : ''}`),
    row(on.clients ? 'ok' : 'todo', on.clients ? `${on.clients} ${on.clients === 1 ? 'device' : 'devices'} connected` : 'No devices connected yet'),
    row(on.reachable ? 'ok' : 'warning', `BeerMat ${on.reachable ? 'answers' : 'does not answer'} at http://${on.address || '?'}:${port}`),
    row(iso.configured ? 'ok' : 'warning', iso.configured ? `Internet isolation on: ${iso.filters} filters on the hotspot adapter` : 'Internet isolation is NOT on'),
    row(iso.verified ? 'ok' : iso.configured && !iso.reached ? 'todo' : 'warning', iso.text));
  const chosen = $('wifiCard').value || 'auto';
  // Windows' Mobile Hotspot chooses its own card: there is nothing to pick.
  const windows = w.platform === 'windows';
  $('wifiCard').replaceChildren(element('option', windows ? (w.pick ? 'Automatic — Windows picks the card' : 'Automatic — Windows won’t start it now') : `Automatic — ${w.pick ? w.pick.interface + (w.pick.keepWifi ? ', beside your home Wi-Fi' : '') : 'no card can host'}`),
    ...(windows ? [] : w.cards || []).map(c => {const o = element('option', `${c.name} — ${c.ap ? where(c) : 'can’t host'}`); o.value = c.name; o.disabled = !c.ap; return o;}));
  $('wifiCard').options[0].value = 'auto'; $('wifiCard').value = [...$('wifiCard').options].some(o => o.value === chosen && !o.disabled) ? chosen : 'auto';
  if (!$('wifiSsid').value && document.activeElement !== $('wifiSsid')) $('wifiSsid').value = on?.ssid || state?.settings.joinSsid || 'BeerMat';
  $('wifiOn').hidden = !w.available || w.wifiOn;
  $('wifiStart').hidden = !!on; $('wifiStop').hidden = !on; $('wifiStart').disabled = working || !w.wifiOn || !w.pick; $('wifiStop').disabled = working;
  $('wifiSsid').disabled = $('wifiCard').disabled = $('wifiPassword').disabled = working || !!on;
  // Windows' Mobile Hotspot always has a password; the TV shows it with the Wi-Fi code.
  $('wifiPasswordLabel').hidden = !w.needsPassword;
  if (w.needsPassword && !$('wifiPassword').value && document.activeElement !== $('wifiPassword')) $('wifiPassword').value = on?.password || state?.settings.joinPassword || '';
  jobText('wifiJob', job, windows ? 'Approve the administrator prompt on this laptop…' : 'Answer the password prompt on this laptop…');
  jobText('setupJob', laptop.jobs.bingoVoice, 'Recording the bingo caller (a minute or two)…');
  $('recordVoice').disabled = !laptop.setup.piper || !!laptop.jobs.bingoVoice?.running;
  $('recordVoice').title = laptop.setup.piper ? '' : 'Piper is not installed (docs/QUIZMASTER.md, “A spoken bingo caller”)';
  $('quitApp').hidden = !laptop.canQuit;
  const o = laptop.online;
  $('goOnline').hidden = !!o; $('goOffline').hidden = !o; $('goOnline').disabled = !laptop.cloudflared;
  $('onlineLink').hidden = $('copyOnline').hidden = !o?.ready; $('onlineLink').value = o?.url || '';
  $('onlineInfo').textContent = !laptop.cloudflared ? `Install cloudflared first (${laptop.platform === 'windows' ? 'winget install Cloudflare.cloudflared' : 'sudo pacman -S cloudflared'}), then reload this page.`
    : o?.ready ? 'Share this link with the players; the TV join screen shows it too, with a QR code. In person, the TV page (TV screen ↗) plays sound as usual. Remote players: share the TV page with sound over a video call, or they can open the link + /display themselves. Anyone with the link can join, so the waiting room (Settings → Quiz room) lets you check teams first.' + (state?.settings.deskOnline ? '' : ' The desk stays on this laptop.')
    : o ? 'Connecting to Cloudflare…'
    : laptop.onlineError || 'Play over the internet: Go online makes a free public link (a Cloudflare quick tunnel) to the players’ page and the TV, never the desk. The link changes each time you go online.';
  $('onlineInfo').classList.toggle('warning', !o && !!laptop.onlineError);
  const deskOnline = !!state?.settings.deskOnline;
  $('deskOnline').textContent = `Desk on the online link: ${deskOnline ? 'on' : 'off'}`;
  $('deskLink').textContent = deskOnline ? (o?.ready ? `Run the quiz from anywhere at ${o.url}/host with the quizmaster key. Keep the key private.` : 'The desk will be at the online link + /host.') : 'Off: the desk only opens on this laptop and your own network.';
}
const laptopAction = (path, body, success) => action(async () => {await request(path, body); await loadLaptop(); return success;});
$('wifiStart').onclick = () => laptopAction('laptop/wifi', {action: 'start', card: $('wifiCard').value, ssid: $('wifiSsid').value, ...(laptop?.wifi.needsPassword ? {password: $('wifiPassword').value} : {})}, laptop?.wifi.needsPassword ? 'Starting the quiz Wi-Fi' : 'Starting the quiz Wi-Fi: enter your password when asked');
$('wifiStop').onclick = () => {if (confirm('Stop the quiz Wi-Fi? Phones lose the quiz until it is back on.')) laptopAction('laptop/wifi', {action: 'stop'}, 'Stopping the quiz Wi-Fi: enter your password when asked');};
$('wifiOn').onclick = () => action(async () => {await request('laptop/wifi', {action: 'on'}); setTimeout(loadLaptop, 2500); return 'Switching Wi-Fi on';});
$('goOnline').onclick = () => laptopAction('laptop/online', {action: 'start'}, 'Going online');
$('deskOnline').onclick = () => {
  const on = !state.settings.deskOnline;
  if (on && !confirm('Put the quiz desk on the online link? Anyone with the link could then try the quizmaster key, so use a long, private key.')) return;
  if (!on && location.protocol === 'https:' && !confirm('You are using the desk through the online link: turning this off locks this window out. Continue?')) return;
  action(async () => {await request('settings', {deskOnline: on}); await loadLaptop();}, on ? 'The desk is on the online link' : 'The desk is off the online link');
};
$('goOffline').onclick = () => {if (confirm(location.protocol === 'https:' ? 'Go offline? This desk is using the online link, so it disconnects too; online players lose the quiz, and going online again makes a new link.' : 'Go offline? Online players lose the quiz, and going online again makes a new link.')) laptopAction('laptop/online', {action: 'stop'}, 'Offline');};
$('copyOnline').onclick = () => navigator.clipboard.writeText($('onlineLink').value).then(() => message('Link copied'), () => {$('onlineLink').select(); message('Press Ctrl+C to copy the link');});
$('recordVoice').onclick = () => laptopAction('laptop/setup', {job: 'bingoVoice'}, 'Recording the bingo caller');
$('quitApp').onclick = () => {
  if (!confirm('Close BeerMat? The quiz Wi-Fi stops too (one more password prompt). Everything is saved: start it again from the app menu.')) return;
  action(async () => {await request('laptop/quit'); clearTimeout(laptopTimer); return 'BeerMat is closing. You can close this tab.';});
};
$('logout').onclick = () => action(async () => {await request('logout'); key = ''; writeStorage('beermat-host', '', true); $('panel').hidden = true; $('login').hidden = false;}, 'Quiz desk locked');
let adjustRequest = null;
$('adjustForm').oninput = () => {adjustRequest = null;};
$('adjustForm').onsubmit = e => {e.preventDefault(); action(async () => {
  adjustRequest ||= uid(); await request('adjust', {team: $('adjustTeam').value, points: Number($('adjustPoints').value), reason: $('adjustReason').value, requestId: adjustRequest});
  adjustRequest = null; $('adjustReason').value = '';
}, 'Adjustment recorded');};
// End quiz & start next: download the results, then clear the event (the server also keeps a copy).
$('newEvent').onclick = () => {$('newEventTitle').value = ''; $('newEventFile').value = ''; $('newEventDialog').showModal();};
$('newEventFile').onchange = () => {document.querySelector('[name=nextQuestions][value=load]').checked = true;};
$('newEventDialog').onclose = () => {
  if ($('newEventDialog').returnValue !== 'go') return;
  const questions = document.querySelector('[name=nextQuestions]:checked').value, file = $('newEventFile').files[0], title = $('newEventTitle').value.trim();
  action(async () => {
    const body = {questions, ...(title ? {title} : {})};
    if (questions === 'load') {
      if (!file) throw Error('Choose the quiz file to load, then try again');
      body.quiz = await readQuizFile(file);
    }
    const result = await request('new-event', body);
    if (result.saved) download(`beermat-results-${result.saved.replace(/^results\//, '')}`, result.results);
    await loadLibrary(); await loadHistory(); reviewId = ''; return result.saved ? `New quiz ready. Last quiz's results downloaded and saved in ${result.saved}` : 'Rehearsal started again';
  });
};
$('exportResults').onclick = () => action(async () => download('beermat-results.json', await request('export')), 'Results downloaded');
$('printSheets').onclick = () => {
  const paper = $('paper'), line = () => element('p', 'Answer: __________________________________________________');
  paper.replaceChildren(element('h1', library.title), element('p', 'Team name: __________________________________'));
  for (const r of library.rounds) {paper.append(element('h2', r.title)); for (const [i, q] of r.questions.entries()) {
    if (q.type === 'sheet') {paper.append(element('h3', q.text)); q.items.forEach((item, n) => paper.append(element('p', `${n + 1}. ${item}`), line()));}
    else if (['buzzer', 'bingo', 'musicbingo', 'pinpoint', 'clips', 'wordsnake', 'tiles'].includes(q.type)) continue;
    else {
      paper.append(element('p', `${i + 1}. ${q.text}`));
      if (['choice', 'vote', 'multi'].includes(q.type)) paper.append(element('p', q.options.map((o, n) => `${letters[n]}. ${o}`).join('    ')));
      if (q.type === 'sequence') paper.append(element('p', 'Put in order: ' + [...q.items].sort(() => Math.random() - 0.5).join(' · ')));
      paper.append(line());
    }
  }} window.print();
};
// The signal monitor: a phone's last round trip, green under half a second, amber under two, red beyond.
const signalClass = ms => ms < 500 ? 'good' : ms < 2000 ? 'ok' : 'poor';
function teamControls(team) {
  const box = element('article', undefined, 'card'); box.append(element('h3', team.name), element('p', `${team.score} pts · ${!team.enabled ? 'Disabled' : team.waiting ? '🚪 In the waiting room' : team.connected ? 'Connected' : 'Disconnected'}`));
  const photoActions = team.photo ? (team.photo_status === 'pending' ? [['Approve photo', 'approvePhoto'], ['Reject photo', 'rejectPhoto']] : [['Remove photo', 'rejectPhoto']]) : [];
  if (team.photo) box.append(avatar(team.photo), element('p', team.photo_status === 'pending' ? 'Photo waiting for approval' : 'Photo approved', 'muted'));
  const {answered, scored, fastest} = team.stats;
  box.append(element('p', `${answered} answered · ${scored} scored${fastest !== null ? ` · fastest scoring answer ${(fastest / 1000).toFixed(1)}s` : ''}`, 'muted'));
  if (team.rtt !== null && team.rtt !== undefined) box.append(element('p', `Phone round trip: ${team.rtt} ms`, `signal ${signalClass(team.rtt)}`));
  // Team groups (department against department) and the room map (which table a team sits at).
  const place = element('div', undefined, 'row'), group = element('input'), table = element('input');
  group.maxLength = 30; group.placeholder = 'Group (e.g. Sales)'; group.value = team.grp || ''; group.setAttribute('aria-label', `Group for ${team.name}`);
  table.type = 'number'; table.min = '0'; table.max = '500'; table.placeholder = 'Table'; table.value = team.table_no || ''; table.setAttribute('aria-label', `Table for ${team.name}`);
  group.onchange = () => action(() => request('team', {id: team.id, action: 'group', group: group.value}), 'Group saved');
  table.onchange = () => action(() => request('team', {id: team.id, action: 'table', table: Number(table.value) || null}), 'Table saved');
  place.append(group, table); box.append(place);
  const note = element('textarea'); note.rows = 2; note.maxLength = 500; note.placeholder = 'Private notes (only on this desk)'; note.value = team.note || '';
  note.setAttribute('aria-label', `Notes for ${team.name}`);
  note.onchange = () => action(() => request('team', {id: team.id, action: 'note', note: note.value}), 'Note saved');
  box.append(note);
  const admit = team.enabled && team.waiting ? [['Let in', 'admit']] : [];
  for (const [label, actionName] of [...admit, ...photoActions, ['Rename', 'rename'], ['Move to a new phone', 'transfer'], ['Issue recovery code', 'recover'], [team.enabled ? team.waiting ? 'Turn away' : 'Disable' : 'Restore', team.enabled ? 'disable' : 'restore']]) {
    const button = element('button', label, 'subtle'); button.onclick = () => action(async () => {
      const body = {id: team.id, action: actionName};
      if (actionName === 'rename') {body.name = prompt('Team name', team.name); if (!body.name) return;}
      if (actionName === 'recover' && !confirm(`Revoke the old recovery code for ${team.name}?`)) return;
      const result = await request('team', body);
      if (result.secret || result.code) {
        $('recoveryTitle').textContent = result.code ? 'Move to a new phone' : 'New team recovery code';
        $('recoveryHelp').textContent = result.code ? 'On the new phone, open the quiz, choose “Already registered?” and enter this code. It works once, for five minutes. The old phone keeps working too.' : 'Give this privately to the team. Their answers and score stay intact.';
        $('recoveryName').textContent = team.name; $('recoveryCode').textContent = result.secret || result.code; $('recoveryDialog').showModal();
      }
    }); box.append(button);
  } return box;
}
let teamsSignature = '';
function answerKey(q) {
  if (q.type === 'vote') return 'Vote — no right answer';
  if (q.type === 'sequence') return 'Order: ' + q.items.join(' → ');
  if (q.type === 'multi') return 'Right ticks: ' + q.correct.join(', ');
  if (q.type === 'pinpoint') return q.targets ? `${q.targets.length} places to find, ${q.points} ${q.points === 1 ? 'point' : 'points'} each` : `Pinpoint target set${q.goWide ? ` · a second guess scores ${q.goWidePoints}` : ''}`;
  if (q.type === 'bingo') return `Bingo — ${modes[q.mode]} wins`;
  if (q.type === 'musicbingo') return `Music bingo — ${q.songs.length} songs, ${modes[q.mode]} wins`;
  if (q.type === 'clips') return `Right clip: ${q.targetClip + 1}. ${q.clips[q.targetClip].label || '(unnamed)'}`;
  if (q.type === 'sheet') return `${q.items.length} sheet questions`;
  const i = q.options?.indexOf(q.answer);
  return `Answer: ${q.type === 'choice' && i >= 0 ? `${letters[i]}. ` : ''}${q.answer || '(manual marking)'}${q.unit ? ` ${q.unit}` : ''}${q.answerNote ? ` · ${q.answerNote}` : ''}${q.type === 'nearest' && !q.suddenDeath ? ` · top ${q.places} score` : ''}`;
}
// Teams whose phone left the quiz page (switched app or locked) while this question was open.
const awayText = list => list?.length ? '👀 Left the quiz page: ' + list.map(a => `${a.name} ${a.awayNow ? '(away now, ' : '('}${Math.round(a.ms / 1000)}s${a.count > 1 ? `, ${a.count} times` : ''})`).join(' · ') : '';
function renderBuzzPanel(q) {
  const b = q?.buzz; $('buzzPanel').hidden = !b || !q.live;
  if (!b) return;
  $('buzzActive').textContent = b.active ? `🔔 ${b.active.name} is answering` : q.open ? 'Waiting for a buzz…' : 'Buzzing closed — end the question when ready';
  $('buzzQueue').replaceChildren(...b.queue.map(x => {const li = element('li', `${x.name} — ${x.status}`); if (x.status === 'active') li.className = 'active'; return li;}));
  $('advancedControls').hidden = b.variation !== 'advanced';
  $('agreeInfo').textContent = b.agreeOpen ? `Agree countdown running · ${b.agreeCount} agreed so far` : b.announced ? `Agree vote closed · ${b.agreeCount} agreed with “${b.announced}”` : '';
  for (const id of ['buzzCorrect', 'buzzWrong', 'buzzPass']) $(id).disabled = !b.active || busy;
  $('startAgree').disabled = !b.active || b.agreeOpen || busy;
  const leader = b.active?.name || ''; if (leader && leader !== lastBuzz) buzzSound(leader, b.active.sound); lastBuzz = leader;
}
// Calls of "bingo!" wait here for the quizmaster's verdict (keys 1 and 2 answer the first). The desk shows whether
// the ticket checks out against the numbers called before the shout, but the quizmaster decides.
let shoutsSignature = '';
function renderShouts(g) {
  const waiting = g.shouts.filter(x => x.status === 'pending'), signature = JSON.stringify(waiting);
  if (signature === shoutsSignature) return; shoutsSignature = signature;
  $('bingoShouts').replaceChildren(...waiting.map((x, i) => {
    const li = element('li'), yes = element('button', 'Correct — bingo!'), no = element('button', 'Not a bingo', 'danger');
    yes.type = no.type = 'button'; if (i === 0) {yes.id = 'shoutCorrect'; no.id = 'shoutWrong';}
    yes.onclick = () => action(() => request('bingo-verdict', {shout: x.id, correct: true}), `${x.name}: correct — ${stageNames[x.stage]}`);
    no.onclick = () => action(() => request('bingo-verdict', {shout: x.id, correct: false}), `${x.name}: not a bingo`);
    li.append(element('strong', `🔔 ${x.name} called BINGO`), element('span', x.checks ? `✓ ticket checks out for ${stageNames[x.stage]}` : `✗ ticket does not check out for ${stageNames[x.stage]}`, x.checks ? 'good' : 'bad'), yes, no);
    return li;
  }));
}
function renderBingoPanel(q) {
  const g = q?.bingo; $('bingoPanel').hidden = !g || !q.live;
  if (!g) return;
  renderShouts(g);
  $('callNumber').textContent = g.music ? 'Play next song' : 'Call next number';
  if (!q.live) {$('songAudio').pause(); stopSongTimer();}
  if (g.music) {
    $('bingoInfo').textContent = g.winners.length ? bingoWins(g) : g.current ? `Song ${g.played}: ${g.current.title}` : 'No songs played yet';
    $('bingoCalls').textContent = `${g.played} of ${q.songs.length} songs played${q.songSeconds ? ` · each plays ${q.songSeconds}s${q.startAt ? ` from ${q.startAt}s` : ''}${q.autoNext ? ', then the next starts by itself' : ''}` : q.startAt ? ` · songs start ${q.startAt}s in` : ''}`;
    $('callNumber').disabled = busy || g.over || !!q.paused || g.pending > 0 || g.played >= q.songs.length;
    return;
  }
  $('bingoInfo').textContent = g.winners.length ? bingoWins(g) : g.last ? `Last call: ${g.last}${state.settings.bingoPhrases ? ` — ${(g.phrase ?? bingoCall(g.last))}` : ''} · ${g.called.length} called` : 'No numbers called yet';
  $('bingoCalls').textContent = g.called.join(' · ');
  $('callNumber').disabled = busy || g.over || !!q.paused || g.pending > 0 || g.called.length >= 90;
}
function shownValue(q, value) {
  if (q.type === 'wordsnake') {try {const {path, wide} = JSON.parse(value); return path.map(i => q.grid.letters[i]).join('') + (wide ? ' (used the hint)' : '');} catch {return value;}}
  if (q.type === 'tiles') {try {return JSON.parse(value).map(i => q.pieces[i]).join('');} catch {return value;}}
  if (q.type === 'multi') {try {return JSON.parse(value).join(', ') || '(nothing ticked)';} catch {return value;}}
  if (q.type === 'pinpoint') {try {return JSON.parse(value).map((p, i) => `${i ? 'Go-wide tap' : 'Tap'} at ${Math.round(p[0] * 100)}%, ${Math.round(p[1] * 100)}%`).join(' · ');} catch {return value;}}
  if (q.type === 'sequence') {try {return JSON.parse(value).map(i => q.items[i]).join(' → ');} catch {return value;}}
  const i = q.options?.indexOf(value);
  return (q.type === 'choice' || q.type === 'vote') && i >= 0 ? `${letters[i]}. ${value}` : value;
}
function renderState(s) {
  state = s; offset = s.serverTime - Date.now();
  $('eventTitle').textContent = s.settings.title; $('eventState').textContent = s.settings.ended ? 'Quiz finished' : 'Quiz in progress';
  if (!$('eventName').value) $('eventName').value = s.settings.title;
  if (!$('joinDetails').contains(document.activeElement)) {$('joinSsidInput').value = s.settings.joinSsid; $('joinUrlInput').value = s.settings.joinUrl;}
  $('joinUrlHint').textContent = s.settings.joinUrl;
  const q = s.question, pending = q?.live;
  $('liveRound').textContent = (q?.secret && !s.settings.ended ? '🤫 Secret round · ' : '') + (q?.round || ''); $('liveText').textContent = q?.text || 'Ready when you are'; $('liveTimer').textContent = timeText(q, offset);
  $('liveKey').textContent = q ? (q.hideText && !q.revealed ? '🎙 Read it out: the TV and phones don’t show the wording until the answer is revealed. · ' : '')
    + (q.held ? 'Read it out, then Send question (S): the TV and phones show it and the clock starts. · ' : '') + answerKey(q) : '';
  if (q?.id !== liveQuestion) {liveQuestion = q?.id; $('announced').value = '';}
  renderBuzzPanel(q); renderBingoPanel(q); audioClipCue(q); $('videoPlay').hidden = $('videoStop').hidden = !(q?.type === 'video' && q.live); showDeskPlayer(); renderSounds(s); useSounds(s.sounds); renderLooks(s); renderTie(s); renderSuddenDeath($('suddenDeath'), s.settings.ended ? null : s.suddenDeath, suddenDeath, busy); renderDecks(s);
  if (clipRun && (q?.id !== clipRun.question || !q.live)) stopClips(); else renderClipsPanel(q);
  $('liveCount').textContent = q ? `${s.answers.length} answers received · ${q.suddenDeath ? `${s.suddenDeath?.eligible?.length || 0} teams playing` : `${s.teams.filter(t => t.enabled && !t.waiting).length} active teams`}` : 'Add rounds in Quizzes, then start your first question.';
  renderMedia($('liveMedia'), q); renderSolution($('liveSolution'), q);
  // Back undoes the last step Next took (the server says which, so it can label it).
  $('back').disabled = !s.back; $('back').title = s.back ? `${s.back.label} (Backspace)` : 'Nothing to go back to';
  const step = nextStep(s); $('next').disabled = !!q?.live || !step; $('next').textContent = nextLabels[step] || 'Quiz finished'; $('close').textContent = ['buzzer', 'bingo', 'musicbingo', 'clips'].includes(q?.type) ? 'End game' : 'Close answers'; $('close').disabled = !pending; $('pause').disabled = !q?.open; $('resume').disabled = !q?.paused || !!q?.held; $('reveal').disabled = !q || !!pending;
  $('reveal').textContent = q?.revealing ? 'Revealing…' : q?.revealed ? 'Hide answer reveal' : 'Reveal answer';
  $('registration').textContent = s.settings.registrationOpen ? 'Close registration' : 'Open registration'; $('registration').disabled = s.settings.ended;
  $('visibility').textContent = s.settings.leaderboardVisible ? 'Hide leaderboard' : 'Show leaderboard';
  $('photos').textContent = `Team photos: ${s.settings.teamPhotos ? 'on' : 'off'}`;
  $('online').textContent = `Keep phones on quiz Wi-Fi: ${s.settings.onlineAfterJoin ? 'on' : 'off'}`;
  $('online').title = 'After a team joins, tell its phone the Wi-Fi is online so it stays on the quiz Wi-Fi instead of mobile data.';
  $('liveAway').textContent = awayText(s.away);
  const waiting = s.teams.filter(t => t.enabled && t.waiting);
  $('waitingRoom').textContent = `Waiting room: ${s.settings.waitingRoom ? 'on' : 'off'}`;
  $('waitingRoom').title = 'New teams wait on their phone until you let them in (here or in Teams).';
  $('admitAll').hidden = !waiting.length; $('admitAll').textContent = `Let everyone in (${waiting.length})`;
  $('showScores').textContent = `Board shows: ${s.settings.showScores ? 'scores' : 'positions only'}`;
  if (!$('maxTeamsForm').contains(document.activeElement)) $('maxTeams').value = s.settings.maxTeams;
  renderTimer();
  for (const [name, label] of Object.entries(switches)) $(name).textContent = `${label}: ${s.settings[name] ? 'on' : 'off'}`;
  document.body.classList.toggle('simple', !!s.settings.simpleMode);
  $('send').hidden = !q?.held; $('send').disabled = busy;
  $('flyAnswerForm').hidden = !(q?.onTheFly && !q.live && !q.answer);
  const reactions = q?.reactionTable; $('reactionPanel').hidden = !reactions;
  if (reactions) {
    $('reactionNow').textContent = reactions.now.length ? `Song ${reactions.song}: ` + reactions.now.map((r, i) => `${i + 1}. ${r.name} ${(r.ms / 1000).toFixed(1)}s`).join('  ') : `Song ${reactions.song}: nobody has dabbed it yet`;
    $('reactionLeaders').textContent = reactions.leaders.length ? 'Quickest on most songs: ' + reactions.leaders.map(l => `${l.name} (${l.songs})`).join(', ') : '';
  }
  renderWheels(s);
  selectOptions($('fastTeam'), s.teams.filter(t => t.enabled && !t.waiting).map(t => [t.id, t.name]), $('fastTeam').value);
  $('slidesInfo').textContent = `${s.slides.length ? `${s.slides.length} ${s.slides.length === 1 ? 'picture' : 'pictures'}` : 'No pictures yet'}: your adverts, food, next week’s quiz. With “Slides after each round” on, the TV plays them 20 seconds after a round’s leaderboard is fully revealed (or a minute after the round if you don’t show it); TV shows → Slides plays them now.`;
  if (document.activeElement !== $('varCheck')) $('varCheck').value = s.settings.varCheck || 'round';
  renderVarChecks(s.varChecks || []);
  $('scramble').textContent = `Scramble keypads: ${s.settings.scrambleKeypads ? 'on' : 'off'}`; $('phrases').textContent = `Bingo phrases: ${s.settings.bingoPhrases ? 'on' : 'off'}`; $('caller').textContent = `Bingo caller voice: ${s.settings.bingoVoice ? 'on' : 'off'}`; $('board').textContent = `TV shows called numbers: ${s.settings.bingoBoard ? 'on' : 'off'}`;
  if (!$('blockedForm').contains(document.activeElement)) $('blockedWords').value = s.blockedWords.join('\n'); $('displayMode').value = s.settings.displayMode; $('autoView').textContent = s.settings.displayMode === 'auto' ? `(now: ${{join: 'join screen', leaderboard: 'leaderboard', question: 'question', winner: 'winner'}[s.view] || s.view})` : ''; $('tvLanguage').value = s.settings.language; $('finish').textContent = s.settings.ended ? 'Resume quiz' : 'Finish quiz';
  const offline = s.teams.filter(t => t.enabled && !t.waiting && !t.connected), photos = s.teams.filter(t => t.photo_status === 'pending').length;
  $('alerts').textContent = [waiting.length ? `🚪 Waiting room: ${waiting.map(t => t.name).join(', ')}` : '', offline.length ? `⚠ Disconnected: ${offline.map(t => t.name).join(', ')}` : '', photos ? `📷 ${photos} team ${photos === 1 ? 'photo' : 'photos'} waiting for approval in Teams` : ''].filter(Boolean).join(' · ');
  const played = new Set(s.history.map(q => q.sourceId)); const all = library?.rounds.flatMap(r => r.questions) || [];
  $('progress').textContent = `${all.filter(q => played.has(q.id)).length} of ${all.length} saved questions played`;
  // The next round's intro, for the quizmaster to read out before starting it (the TV doesn't show it).
  $('nextRoundIntro').hidden = !s.nextRound; $('nextRoundTitle').textContent = s.nextRound ? `Read out before ${s.nextRound.title}` : ''; $('nextRoundText').textContent = s.nextRound?.intro || '';
  if (library && library.revision !== s.libraryRevision) $('libraryStatus').textContent = 'Saved quiz changed in another window. Reload before editing.';
  selectOptions($('reviewSelect'), s.history.map(q => [String(q.id), `${q.id}. ${q.round ? q.round + ' · ' : ''}${q.text}`]), reviewId || String(q?.id || ''));
  const teamSignature = JSON.stringify(s.teams.map(({seen, ...t}) => t));
  if (teamSignature !== teamsSignature && !$('teamCards').contains(document.activeElement)) {teamsSignature = teamSignature; $('teamCards').replaceChildren(...s.teams.map(teamControls));}
  selectOptions($('adjustTeam'), s.teams.filter(t => t.enabled).map(t => [t.id, t.name]), $('adjustTeam').value);
  renderTonight(s);
  renderPlan(s.plan);
  renderRehearsal(s);
  showSettings();
}
// ---- Plan: Free (make and rehearse quizzes) or Pro (host live, Spotify, the buzzer library), from the venue's licence ----
function renderPlan(plan) {
  const free = !plan.live;
  $('planNote').hidden = !free;
  if (free) $('planNote').firstChild.textContent = 'BeerMat Free: make and rehearse quizzes as much as you like. Hosting a live quiz with real teams is BeerMat Pro.';
  $('planBadge').textContent = plan.name; $('planBadge').classList.toggle('pro', !free); $('planGetPro').hidden = !free;
  $('planInfo').textContent = !free ? `${plan.venue ? plan.venue + ' has BeerMat Pro' : 'BeerMat Pro'}${plan.trialUntil ? `, on a free trial until ${longDate(plan.trialUntil)} (add a card in billing to keep it)` : plan.paidUntil ? `, paid until ${longDate(plan.paidUntil)}` : ''}.${plan.expires ? ` This laptop holds it offline until ${longDate(plan.expires)}.` : ''}`
    : `${plan.venue ? plan.venue + ' is' : 'This laptop is'} on BeerMat Free: every format, rehearsals with simulated teams, and real phones joining to test the connection. Hosting live needs Pro.`;
}
$('planSee').onclick = () => chooseTab('settings:general');
$('planBilling').onclick = () => $('venueBilling').click();
$('planGetPro').onclick = () => window.open('https://beermatquiz.co.uk/pro', '_blank', 'noopener');
$('planAccount').onclick = () => window.open('https://beermatquiz.co.uk/account', '_blank', 'noopener');
$('venueBilling').onclick = () => action(async () => {
  const {url} = await onlineCall('POST', `/v1/venues/${encodeURIComponent(venue.id)}/billing`);
  if (!window.open(url, '_blank')) location.assign(url);
  return 'Manage your subscription in the Stripe page that opened';
});
$('planRefresh').onclick = () => action(async () => {const plan = await request('plan/refresh'); renderPlan(plan); return `Plan checked: ${plan.name}`;});
// ---- Tonight: one big button for whatever comes next, where the quiz is, and who's in the room ----
// Whichever of Next, Close and Reveal is the natural next thing becomes the big button, first in the row: close an open
// question, reveal a closed one, otherwise Next.
function goStep(s) {
  const q = s.question;
  if (q?.live) return {button: 'close'};
  if (s.suddenDeath?.status === 'skipped') return {button: 'next'};
  if (q && !q.revealed && !q.revealing && !$('reveal').disabled && q.type !== 'vote' && !s.board?.active) return {button: 'reveal'};
  return {button: 'next'};
}
function renderTonight(s) {
  const q = s.question, step = goStep(s), active = s.teams.filter(t => t.enabled && !t.waiting);
  for (const id of ['next', 'close', 'reveal']) $(id).classList.toggle('go', id === step.button);
  // Where the quiz is: joining, each round, the final scores.
  const rounds = library?.rounds.filter(r => r.questions.some(x => !x.tieBreaker)) || [], played = new Set(s.history.map(h => h.sourceId));
  const roundOf = id => rounds.findIndex(r => r.questions.some(x => x.id === id));
  // Sudden Death belongs to the round it settles.
  const here = q?.suddenDeath ? rounds.findIndex(r => r.id === s.suddenDeath?.roundId) : q ? roundOf(q.sourceId) : -1;
  const now = s.settings.ended ? rounds.length + 1 : here + 1;
  const steps = [['Teams join', 0], ...rounds.map((r, i) => [r.title, i + 1]), ['Final scores', rounds.length + 1]];
  $('steps').replaceChildren(...steps.map(([label, i]) => {
    const li = element('li', label, i < now ? 'done' : i === now ? 'now' : '');
    if (i > 0 && i <= rounds.length) li.title = `${rounds[i - 1].questions.filter(x => played.has(x.id)).length} of ${rounds[i - 1].questions.length} played`;
    return li;
  }));
  // Before the first question: a checklist of what makes a night work.
  const fresh = !s.history.length && !s.settings.ended;
  $('setupCard').hidden = !fresh;
  if (fresh) {
    const all = library?.rounds.flatMap(r => r.questions) || [], wifi = laptop?.wifi?.running, lan = s.settings.joinMode === 'lan';
    // Each item that isn't done yet has a button that does it here (or opens where it's done).
    const w = laptop?.wifi, starting = laptop?.jobs?.wifi?.running;
    const wifiFix = wifi || lan || s.online ? null : starting ? null
      : w?.available ? (w.wifiOn ? ['Start quiz Wi-Fi', () => $('wifiStart').click()] : ['Switch Wi-Fi on', () => $('wifiOn').click()])
      : ['Set up joining', () => chooseTab('settings:joining')];
    const tvOpen = !!screensInfo?.open, tvAuto = !!screensInfo?.autoOpen;
    const items = [
      [all.length > 0, all.length ? `Quiz ready: ${library.rounds.length} ${library.rounds.length === 1 ? 'round' : 'rounds'}, ${all.length} questions` : 'No questions yet', ['Build the quiz', () => chooseTab('build')]],
      ...(wifi?.isolation && !(wifi.isolation.configured && !wifi.isolation.reached) ? [[false, 'Players may be able to use the internet on the quiz Wi-Fi: ' + wifi.isolation.text, ['Stop quiz Wi-Fi', () => $('wifiStop').click()]]] : []),
      [!!(wifi || lan || s.online), wifi ? `Quiz Wi-Fi “${wifi.ssid}” is on` : lan ? 'Teams join on the venue’s Wi-Fi' : s.online ? 'Teams join over the internet' : starting ? 'Starting the quiz Wi-Fi…' : 'Quiz Wi-Fi is off', wifiFix],
      // The desktop app opens the TV by itself when a TV is plugged in (Settings → Screens → Open by itself).
      [!window.beermatDesktop || tvOpen || tvAuto, !window.beermatDesktop ? 'Open the TV screen (TV screen ↗ above) on the TV'
        : tvOpen ? 'TV screen is open' : tvAuto ? 'The TV screen opens by itself when a TV is plugged in' : 'TV screen not open yet', ['Open the TV', () => $('tvOpen').click()]],
      [active.length > 0, active.length ? `${active.length} ${active.length === 1 ? 'team has' : 'teams have'} joined` : 'Waiting for teams to join', null],
    ];
    $('setupList').replaceChildren(...items.map(([ok, text, fix]) => {
      const li = element('li', undefined, ok ? 'ok' : 'todo'); li.append(element('span', ok ? '✓' : '○', 'tick'), element('span', text));
      if (!ok && fix) {const b = element('button', fix[0], 'subtle'); b.type = 'button'; b.onclick = fix[1]; li.append(b);}
      return li;
    }));
  }
  // Who's in, who has answered the open question, and their scores.
  const answered = new Set(s.answers.filter(a => a.submitted).map(a => a.team));
  $('roomCount').textContent = `${active.length} ${active.length === 1 ? 'team' : 'teams'}${q?.live ? ` · ${active.filter(t => answered.has(t.id)).length} answered` : ''}`;
  const roomSig = JSON.stringify([s.teams.map(t => [t.id, t.name, t.score, t.connected, t.waiting, t.enabled, t.photo, t.table_no, t.rtt === null || t.rtt === undefined ? null : signalClass(t.rtt)]), [...answered], q?.id, q?.live]);
  if (roomSig !== renderTonight.room) {
    renderTonight.room = roomSig;
    $('roomTeams').replaceChildren(...[...s.teams].filter(t => t.enabled).sort((a, b) => a.waiting - b.waiting || (b.score ?? 0) - (a.score ?? 0)).map(t => {
      const li = element('li', undefined, [t.waiting ? 'waiting' : '', !t.connected && !t.waiting ? 'offline' : '', q?.live && answered.has(t.id) ? 'answered' : ''].join(' ').trim());
      li.append(t.photo ? avatar(t.photo) : element('span', t.name.slice(0, 1).toUpperCase(), 'avatar'), element('span', t.name + (t.table_no ? ` · T${t.table_no}` : ''), 'name'),
        ...t.rtt === null || t.rtt === undefined ? [] : [element('span', '▂▄▆'.slice(0, signalClass(t.rtt) === 'good' ? 3 : signalClass(t.rtt) === 'ok' ? 2 : 1), `signal ${signalClass(t.rtt)}`)],
        element('span', t.waiting ? 'waiting' : q?.live ? (answered.has(t.id) ? '✓ answered' : '…') : !t.connected ? 'offline' : '', 'status'), element('strong', String(t.score ?? 0), 'score'));
      return li;
    }));
    if (!s.teams.some(t => t.enabled)) $('roomTeams').append(element('li', 'No teams yet: they scan the code on the TV.', 'muted'));
  }
  // Up next: the rest of the current round (or the next one).
  const current = rounds[Math.max(0, (q ? here : rounds.findIndex(r => r.questions.some(x => !played.has(x.id)))))];
  const upcoming = current ? current.questions.filter(x => !x.tieBreaker) : [];
  $('upNextPanel').querySelector('h2').textContent = current ? `Up next · ${current.title}` : 'Up next';
  $('upNext').replaceChildren(...upcoming.map(x => element('li', x.text, played.has(x.id) ? (x.id === q?.sourceId ? 'now' : 'played') : '')));
  if (!upcoming.length) $('upNext').append(element('li', 'Build the quiz to see what’s coming.', 'muted'));
}
$('reviewSelect').onchange = () => {
  if ($('markCards').querySelector('[data-dirty=true]') && !confirm('Discard unsaved marks and change question?')) {$('reviewSelect').value = reviewId || String(state.question?.id || ''); return;}
  $('markCards').querySelectorAll('[data-dirty]').forEach(card => card.dataset.dirty = 'false');
  reviewId = $('reviewSelect').value; reviewSignature = ''; loadReview().catch(e => message(e.message, true));};
async function loadReview() {
  const id = $('reviewSelect').value; if (!id || busy) return;
  const r = await request('review', {question: Number(id)});
  if (busy || $('reviewSelect').value !== id) return;
  const signature = JSON.stringify([r, state.teams.map(t => [t.id, t.name])]); if (signature === reviewSignature) return;
  // Polling must not replace a mark that is being edited.
  if ($('markCards').contains(document.activeElement) || $('markCards').querySelector('[data-dirty=true]')) return;
  reviewSignature = signature; const q = r.question, m = r.marking;
  // The server's marking list, as the Qt desk and the phone deck show it (server.js markingList).
  $('reviewKey').textContent = m.key; $('reviewState').textContent = m.canMark ? 'Closed: mark below' : 'Mark answers as they lock in';
  renderMedia($('reviewMedia'), q); $('reviewAway').textContent = awayText(r.away);
  $('markCards').replaceChildren(...m.rows.map(row => {
    const card = element('form', undefined, 'card' + (row.points > 0 ? ' scored' : ''));
    card.oninput = card.onchange = () => {card.dataset.dirty = 'true';};
    const save = (body, done) => action(async () => {
      await request('mark', {team: row.team, question: q.id, ...body});
      card.dataset.dirty = 'false'; reviewSignature = ''; document.activeElement?.blur();
    }, done);
    card.append(element('h3', row.name), element('p', `${row.points} pts${row.byHand ? ' · marked by hand' : ''}`));
    const marks = [];
    if (m.sheet) m.sheet.forEach(({item, key}, i) => {
      const label = element('label', `${i + 1}. ${item} · Answer: ${row.items[i] || '(blank)'} · Key: ${key || '(manual)'}`), select = element('select');
      selectOptions(select, [['0', '0 — incorrect / blank'], ['1', '1 — correct']], String(row.marks[i] ?? 0)); select.disabled = !row.canMark;
      label.append(select); card.append(label); marks.push(select);
    });
    else card.append(element('p', row.answered ? row.answer || '(blank)' : row.byHand ? '(marked by hand)' : '(no answer)', 'submitted-answer'));
    // Once answers close: the team's answer in the TV's spotlight.
    if (m.canMark && row.answered) {
      const spot = element('button', '📺 Show on TV', 'subtle'); spot.type = 'button'; spot.dataset.spotlight = row.team;
      spot.onclick = () => action(() => request('spotlight', {question: q.id, team: row.team}), `${row.name}’s answer is on the TV`);
      card.append(spot);
    }
    if (!row.canMark) {card.append(element('p', row.answered ? 'Marked once the game closes' : 'Waiting for answers to close', 'muted')); return card;}
    const points = element('input'); points.type = 'number'; points.min = '-200'; points.max = '200'; points.step = '1'; points.required = true; points.value = row.points;
    if (!m.sheet) {const label = element('label', 'Total points'); label.append(points); card.append(label);}
    const submit = element('button', m.sheet ? 'Save sheet marks' : 'Set points');
    const quick = (text, points, done) => {const b = element('button', text, 'subtle'); b.type = 'button'; b.onclick = () => save({points}, done); return b;};
    const buttons = element('div', undefined, 'mark-buttons');
    // A sheet is marked item by item (as on the Qt desk); anything else by its points.
    buttons.append(submit, ...m.sheet ? [] : [quick(`✓ Right (${m.full})`, m.full, `${row.name}: right`), quick('✗ Wrong', 0, `${row.name}: wrong`),
      quick('−1', row.points - 1, `${row.name}: ${row.points - 1} points`), quick('+1', row.points + 1, `${row.name}: ${row.points + 1} points`)]);
    card.append(buttons);
    card.onsubmit = e => {e.preventDefault(); save(m.sheet ? {marks: marks.map(x => Number(x.value))} : {points: Number(points.value)}, 'Mark saved');};
    return card;
  }));
}
async function refresh() {
  if (busy) return;
  if (!key) {$('connection').textContent = 'Desk locked'; return;}
  try {
    const s = await request('state'); if (busy) return; if (!library) await loadLibrary(); if (!panelsLoaded) {panelsLoaded = true; loadSpotify(); loadLaptop(); loadNetwork(); loadHistory();}
    $('login').hidden = true; $('panel').hidden = false; $('connection').textContent = '● Server connected';
    // Another BeerMat desk on the account is running this laptop's quiz (server.js deskAway).
    // BeerMat Online signed this laptop out (server.js onlineSignedOut): said until it signs in again.
    $('signedOut').hidden = !s.link?.signedOut;
    $('deskAway').hidden = !s.deskAway; if (s.deskAway) $('deskAwayText').textContent = `The desk is on ${s.deskAway.name}.`; const wasEnded = state?.settings.ended; renderState(s); renderNetwork(); if (panelsLoaded && s.settings.ended && !wasEnded) loadHistory(); else renderHistory();
    if (tab === 'live') await loadReview();
  } catch (e) {
    if (e.status === 403) {key = ''; writeStorage('beermat-host', '', true); $('panel').hidden = true; $('login').hidden = false; message('Log in to unlock the desk again.', true);}
    $('connection').textContent = '● Server unavailable — reconnecting';
    for (const id of ['next', 'close', 'pause', 'resume', 'reveal']) $(id).disabled = true;
  }
}
window.addEventListener('beforeunload', e => {if (dirty) {e.preventDefault(); e.returnValue = '';}});
setInterval(() => {if (state) {$('liveTimer').textContent = timeText(state.question, offset); renderTimer();}}, 200);
$('takeDeskBack').onclick = async () => {try {await request('handover/end'); await refresh();} catch (e) {message(e.message, true);}};
const updates = live(refresh, () => key);
// Opened from the app icon: a one-time ticket in the address unlocks the desk without typing the key a second time.
const ticket = new URLSearchParams(location.hash.slice(1)).get('ticket');
if (ticket) {
  history.replaceState(null, '', location.pathname);
  api('login', {ticket}).then(r => {key = r.key; writeStorage('beermat-host', key, true); updates.reconnect(); refresh();}).catch(e => {if (!key) message(e.message, true);});
}

// ---- Rehearsals (server/rehearsal.js): simulated teams play through the real engine; real phones only test their connection ----
function renderRehearsal(s) {
  const r = s.rehearsal, rehearsing = r.mode === 'rehearsal';
  $('modeBar').classList.toggle('rehearsal', rehearsing);
  $('modePill').textContent = rehearsing ? 'REHEARSAL' : 'LIVE';
  $('modeText').textContent = !rehearsing ? 'Live quiz: real teams play and results are kept.'
    : r.options ? `Rehearsal with ${r.sims.length} simulated ${r.sims.length === 1 ? 'team' : 'teams'}${r.options.speed === 'fast' ? ', fast timers' : ''}. Real phones can join to test the connection, but can’t play. Nothing is kept.`
    : `Not live${r.canGoLive ? '' : ' (hosting live is BeerMat Pro)'}: real phones that join only test the connection. Rehearse the quiz to play it with simulated teams.`;
  $('rehearseStop').hidden = !rehearsing || !r.options;
  $('goLive').hidden = !rehearsing; $('goLive').disabled = !r.canGoLive;
  $('goLive').title = r.canGoLive ? '' : 'Hosting a live quiz with real teams is part of BeerMat Pro';
  $('goLive').textContent = r.canGoLive ? 'Host live quiz' : 'Host live quiz (Pro)';
  $('rehearsalPanel').hidden = !rehearsing;
  if (!rehearsing) return;
  $('rehearsalSummary').textContent = `${r.sims.filter(t => t.connected).length}/${r.sims.length} connected · ${r.devices.length} test ${r.devices.length === 1 ? 'phone' : 'phones'}`;
  const line = (name, on, extra = '') => {const li = element('li'); li.append(element('span', name + extra), element('span', on ? '● connected' : '○ dropped', on ? 'on' : 'off')); return li;};
  $('simTeams').replaceChildren(...r.sims.map(t => line(t.name, t.connected, t.manual ? ' · by hand' : '')));
  if (!r.sims.length) $('simTeams').append(element('li', r.options ? 'No simulated teams.' : 'Start a rehearsal to add simulated teams.', 'muted'));
  $('testPhones').replaceChildren(...r.devices.map(d => line(d.name, d.connected)));
  if (!r.devices.length) $('testPhones').append(element('li', 'None yet: scan the code on the TV with a phone.', 'muted'));
  const picked = $('simPick').value;
  selectOptions($('simPick'), r.sims.map(t => [t.name, t.name]), r.sims.some(t => t.name === picked) ? picked : r.sims[0]?.name);
  $('simManual').checked = !!r.sims.find(t => t.name === $('simPick').value)?.manual;
  $('rehearsalLog').replaceChildren(...r.log.map(e => element('li', `${new Date(e.at).toLocaleTimeString()} · ${e.team}: ${e.action}${e.ok ? '' : ` — refused: ${e.detail}`}`, e.ok ? '' : 'bad')));
}
function openRehearse() {
  const r = state?.rehearsal, played = r?.mode === 'live' && (state.history.length || state.teams.length);
  $('rehearseWarning').hidden = !played;
  $('rehearseWarning').textContent = played ? 'A live quiz is in progress. Rehearsing ends it: its results are saved and downloaded first, and its teams will need to join again.' : '';
  $('rehearseDialog').showModal();
}
$('rehearseOpen').onclick = openRehearse;
$('rehearseQuiz').onclick = openRehearse;
$('rehearseForm').onsubmit = e => {
  if (e.submitter?.value !== 'start') return;
  const options = {teams: Number($('rTeams').value), accuracy: Number($('rAccuracy').value), auto: $('rAuto').value === 'auto', speed: $('rSpeed').value, buzzers: $('rBuzzers').checked, disconnects: $('rDisconnects').checked};
  const endLive = !$('rehearseWarning').hidden;
  action(async () => {
    const result = await request('rehearsal/start', {options, endLive});
    if (result.saved) download(`beermat-results-${result.saved.replace(/^results\//, '')}`, result.results);
    await loadLibrary(); chooseTab('live');
    return `Rehearsal started with ${options.teams} simulated teams`;
  });
};
$('rehearseStop').onclick = () => {if (confirm('End the rehearsal? Its teams and scores are cleared; the quiz itself stays.')) action(() => request('rehearsal/stop'), 'Rehearsal ended');};
$('goLive').onclick = () => {
  if (!state.rehearsal.canGoLive) return chooseTab('settings:general');
  if (confirm('Host this quiz live? The rehearsal is cleared, and teams join on their phones to play for real.')) action(() => request('live'), 'Live: teams can join and play');
};
document.querySelectorAll('[data-sim]').forEach(b => b.onclick = () => {
  const name = $('simPick').value; if (!name) return;
  action(async () => {const {result} = await request('rehearsal/team', {name, action: b.dataset.sim}); return result.ok ? `${name}: ${b.textContent.toLowerCase()} — accepted` : `${name}: ${b.textContent.toLowerCase()} — refused by the quiz server: ${result.detail}`;});
});
$('simPick').onchange = () => renderRehearsal(state);
$('simManual').onchange = () => action(() => request('rehearsal/team', {name: $('simPick').value, manual: $('simManual').checked}), 'Saved');
// Preflight: the quiz server's checks, plus the screens and sound the desktop app can see.
async function runPreflight() {
  $('preflightList').replaceChildren(element('li', 'Checking…', 'muted'));
  const {checks} = await request('preflight');
  if (window.beermatDesktop) {
    const info = await window.beermatDesktop.screens();
    checks.push({id: 'tv', label: 'TV or projector', status: info.windowed ? 'warn' : 'pass', text: info.windowed ? 'Only one screen is connected: the TV shows as a preview window. Plug in the TV or projector.' : `${info.displays.length} screens; the TV ${info.open ? 'is open' : 'opens'} on ${info.displays.find(d => d.audience)?.label || 'the second screen'}.`});
    const outputs = info.sound?.outputs || [];
    checks.push({id: 'audio', label: 'Sound', status: outputs.length ? 'pass' : 'warn', text: outputs.length ? `${outputs.length} sound output${outputs.length === 1 ? '' : 's'}; playing through ${info.sound.active || 'the laptop'}.` : 'No sound output found. Check the speakers or the TV’s sound.'});
  } else checks.push({id: 'tv', label: 'TV and sound', status: 'unknown', text: 'Only the BeerMat app can check screens and sound. Open the TV page and play a sound to check them.'});
  const marks = {pass: '✓', warn: '!', fail: '✗', unknown: '?'}, words = {pass: 'Passed', warn: 'Warning', fail: 'Failed', unknown: 'Not checked'};
  $('preflightList').replaceChildren(...checks.map(c => {const li = element('li', undefined, c.status); li.append(element('span', marks[c.status], 'mark'), element('strong', `${c.label} · ${words[c.status]}`), element('span', c.text, 'text')); return li;}));
}
$('preflightRun').onclick = () => {$('preflightDialog').showModal(); runPreflight().catch(e => message(e.message, true));};
$('preflightAgain').onclick = () => runPreflight().catch(e => message(e.message, true));
$('preflightClose').onclick = () => $('preflightDialog').close();

// VAR Check: teams' appeals waiting for a ruling. Overturned gives the question's points; either way the TV shows it.
function renderVarChecks(checks) {
  const box = $('varChecks'), key = JSON.stringify(checks.map(c => [c.id, c.points]));
  box.hidden = !checks.length; if (box.dataset.key === key) return; box.dataset.key = key;
  box.replaceChildren(...checks.map(c => {
    const row = element('div', undefined, 'var-check'), text = element('p', `📺 VAR Check: ${c.name} answered “${c.answer || '(nothing)'}” (${c.points} ${c.points === 1 ? 'point' : 'points'} now)${c.questionText ? ` · ${c.questionText}` : ''}`);
    const over = element('button', `Overturn (+${c.full})`), stand = element('button', 'Decision stands', 'subtle');
    over.type = stand.type = 'button';
    over.onclick = () => action(() => request('var', {id: c.id, decision: 'overturned'}), `VAR Check: overturned, ${c.name} gets ${c.full} ${c.full === 1 ? 'point' : 'points'}`);
    stand.onclick = () => action(() => request('var', {id: c.id, decision: 'stands'}), 'VAR Check: the decision stands');
    row.append(text, over, stand); return row;
  }));
}
