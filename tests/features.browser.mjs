// The phone page with this round of features, in a real browser: the table number at join, a question waiting for the
// quizmaster's Send, six fixed A–F buttons, a picture under tiles and music bingo's reaction table.
// npm run test:features (after installing Playwright Chromium). BEERMAT_SHOTS=<dir> saves screenshots.
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createQuiz} from '../server/server.js';
const {chromium} = await import(process.env.BEERMAT_PLAYWRIGHT || 'playwright');
const browser = await chromium.launch({headless: true});
const dir = mkdtempSync(path.join(os.tmpdir(), 'beermat-features-'));
const quiz = createQuiz({plan: 'pro', database: path.join(dir, 'quiz.sqlite'), mediaDir: dir, hostKey: 'features-test-private-key'});
await new Promise(r => quiz.server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${quiz.server.address().port}`;
const {key} = await (await fetch(base + '/api/login', {method: 'POST', body: JSON.stringify({key: 'features-test-private-key'})})).json();
const host = async (route, body = {}) => (await fetch(`${base}/api/host/${route}`, {method: 'POST', headers: {Authorization: 'Bearer ' + key}, body: JSON.stringify(body)})).json();
const errors = [], log = text => console.log('PASS:', text);
const shot = async (page, name) => process.env.BEERMAT_SHOTS && page.screenshot({path: path.join(process.env.BEERMAT_SHOTS, `phone-${name}.png`)});
// A 400×300 picture: a solid red PNG.
const png = await (async () => {
  const zlib = (await import('node:zlib')).default;
  const crc = buf => {let c = ~0; for (const b of buf) {c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;} return ~c >>> 0;};
  const chunk = (type, data) => {const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type), data]); const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body)); return Buffer.concat([len, body, sum]);};
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(400, 0); ihdr.writeUInt32BE(300, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(400 * 3, Buffer.from([220, 40, 40]))]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(300).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
})();
writeFileSync(path.join(dir, 'red.png'), png);

// Lock in an answer: Send answer, then Submit on the screen that asks (none for a speed question, or when the phone refuses first).
const lockIn = async page => {await page.click('#submit'); if (await page.locator('#lockYes').waitFor({state: 'visible', timeout: 1500}).then(() => true, () => false)) await page.click('#lockYes');};
try {
  await host('settings', {waitingRoom: false, askTable: true, sendQuestion: true, fixedSix: true});
  const context = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  const phone = await context.newPage();
  let popUps = 0; phone.on('pageerror', e => errors.push(e.message)); phone.on('dialog', d => {popUps++; d.accept();});
  await phone.goto(base + '/');
  await phone.locator('#tableLabel').waitFor({state: 'visible'});
  await phone.fill('#name', 'Owls'); await phone.fill('#table', '7'); await phone.click('#joinButton');
  await phone.locator('#game').waitFor({state: 'visible'});
  assert.equal((await host('state')).teams.find(t => t.name === 'Owls').table_no, 7);
  log('the table number is asked for at join and reaches the desk');

  await host('open', {text: 'Which colour is the sky?', type: 'choice', options: ['Green', 'Blue', 'Red'], answer: 'Blue', seconds: 30, points: 1});
  await phone.waitForFunction(() => document.querySelector('#question').textContent.includes('Listen to the quizmaster'));
  assert.equal(await phone.locator('#inputs button').count(), 0, 'no buttons before Send');
  await shot(phone, 'held');
  await host('send');
  await phone.waitForFunction(() => document.querySelector('#question').textContent === 'Which colour is the sky?');
  assert.deepEqual(await phone.locator('#inputs button').allTextContents(), ['A', 'B', 'C', 'D', 'E', 'F']);
  await shot(phone, 'six');
  await phone.click('#inputs button:text-is("E")'); await lockIn(phone);
  await phone.waitForFunction(() => document.querySelector('#answerState').textContent.includes('✓'));
  await host('close');
  assert.equal((await host('state')).teams.find(t => t.name === 'Owls').score, 0, 'E is past the last option: wrong');
  log('a question waits for Send; then six A–F buttons, a phantom letter marked wrong');

  // The leaderboard reveal: the phone shows a place only once the TV has, its own included.
  await host('settings', {sendQuestion: false, fixedSix: false});
  const others = [];
  for (const name of ['Bears', 'Cats']) others.push((await (await fetch(base + '/api/join', {method: 'POST', body: JSON.stringify({name})})).json()).secret);
  await host('open', {text: 'Say yes', type: 'text', answer: 'yes', seconds: 30, points: 2});
  const sayYes = (await host('state')).question.id;
  for (const secret of others) await fetch(base + '/api/answer', {method: 'POST', headers: {Authorization: 'Bearer ' + secret}, body: JSON.stringify({question: sayYes, value: 'yes'})});
  await host('close'); await host('board', {action: 'show'});
  const placesShown = () => phone.evaluate(() => [...document.querySelectorAll('#leaderboard li.shown')].map(li => li.textContent.includes('Owls') ? 'Owls' : 'other'));
  await phone.waitForFunction(() => document.querySelector('#leaderboard').classList.contains('revealing'));
  assert.deepEqual(await placesShown(), [], 'nothing before the TV shows it');
  assert.equal(await phone.locator('#myScore').textContent(), '', 'not even the team’s own place');
  await host('board', {action: 'next'});
  await phone.waitForFunction(() => document.querySelector('#myScore').textContent.startsWith('#3'));
  assert.deepEqual(await placesShown(), ['Owls'], 'last place, as on the TV');
  await host('board', {action: 'next'});     // Bears and Cats tie for first: the board is complete
  await phone.waitForFunction(() => !document.querySelector('#leaderboard').classList.contains('revealing'));
  assert.equal((await placesShown()).length, 3);
  log('the phone follows the TV’s leaderboard reveal, its own place included');

  await host('settings', {sendQuestion: false});
  await host('open', {text: 'Whose flag?', type: 'picture', media: '/media/red.png', answer: 'Mars', reveal: 'tiles', seconds: 60, points: 1});
  await phone.locator('#media .reveal-tiles').waitFor();
  const covered = await phone.locator('#media .reveal-tiles span:not(.gone)').count();
  assert.ok(covered >= 11, `most tiles still on at the start (${covered})`);
  await shot(phone, 'tiles');
  await host('close');
  await phone.waitForFunction(() => document.querySelectorAll('#media .reveal-tiles span:not(.gone)').length === 0);
  log('a picture starts under twelve tiles, all gone once answers close');

  // revealSeconds: revealed over its first 3 seconds of 30, the picture is whole after them, answers still open.
  await host('open', {text: 'Quick one', type: 'picture', media: '/media/red.png', answer: 'Mars', reveal: 'tiles', revealSeconds: 3, seconds: 30, points: 1});
  const quick = String((await host('state')).question.id);
  await phone.waitForFunction(id => document.querySelector('#media .reveal-tiles')?.dataset.question === id, quick);
  assert.ok(await phone.locator('#media .reveal-tiles span:not(.gone)').count() >= 9, 'it starts under its tiles');
  await phone.waitForFunction(() => document.querySelectorAll('#media .reveal-tiles span:not(.gone)').length === 0, null, {timeout: 6000});
  assert.equal((await host('state')).question.open, true, 'still open');
  await host('close');
  log('a picture revealed over its first seconds is whole after them');

  // The on-screen keyboard (Galaxy Fold feedback, 2 Nov): a browser that slides the page to keep the typing box in view
  // carried the top bar, Send answer and all, off the top. Asked to shrink the page instead; failing that, the bar
  // follows the visible part. visualViewport stands in for the keyboard here.
  const typistContext = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  const typist = await typistContext.newPage(); typist.on('pageerror', e => errors.push(e.message));
  await typist.addInitScript(() => {
    const fake = new EventTarget(); fake.offsetTop = 0; fake.height = innerHeight;
    Object.defineProperty(window, 'visualViewport', {value: fake, configurable: true});
  });
  await typist.goto(base + '/');
  assert.match(await typist.locator('meta[name=viewport]').getAttribute('content'), /interactive-widget=resizes-content/);
  await typist.fill('#name', 'Typists'); await typist.fill('#table', '3'); await typist.click('#joinButton');
  await typist.locator('#game').waitFor({state: 'visible'});
  const barTop = () => typist.evaluate(() => Math.round(document.querySelector('.topbar').getBoundingClientRect().top));
  const top = await barTop();
  await typist.evaluate(() => {visualViewport.offsetTop = 320; visualViewport.height = 300; visualViewport.dispatchEvent(new Event('resize'));});
  assert.equal(await barTop(), top + 320, 'the bar moves down with the visible part');
  await typist.evaluate(() => {visualViewport.offsetTop = 0; visualViewport.height = innerHeight; visualViewport.dispatchEvent(new Event('resize'));});
  assert.equal(await barTop(), top, 'and back when the keyboard closes');
  await typistContext.close();
  log('with the keyboard open, Send answer stays at the top of what the phone shows');
  // Blur sharpens on the TV's curve (TvStage.qml): three-quarters of the way it's nearly sharp on the phone too
  // (a straight-line blur still had 7 px of 28 there, far blurrier than the TV).
  await host('open', {text: 'Blurry one', type: 'picture', media: '/media/red.png', answer: 'Mars', reveal: 'blur', revealSeconds: 4, seconds: 30, points: 1});
  const blurry = String((await host('state')).question.id);
  await phone.waitForFunction(id => document.querySelector('#media')?.dataset.media && document.querySelector('#media img')?.style.filter.startsWith('blur'), blurry);
  const blurAt = async () => Number((await phone.locator('#media img').evaluate(img => img.style.filter)).match(/blur\(([\d.]+)px\)/)?.[1] ?? 0);
  assert.ok(await blurAt() > 15, 'it starts very blurred');
  await phone.waitForTimeout(3000);
  assert.ok(await blurAt() < 3, `nearly sharp three-quarters of the way (${await blurAt()} px)`);
  await host('close');
  log('a blurred picture sharpens on the phone as on the TV');

  // Pinpoint with several places to find: a tap for each, the points for each place found.
  const placesQ = await host('open', {text: 'Tap both corners', type: 'pinpoint', media: '/media/red.png', seconds: 60, points: 2,
    targets: [{x: 0.1, y: 0.1, r: 0.08}, {x: 0.9, y: 0.9, r: 0.08}]});
  await phone.waitForFunction(() => document.querySelector('#pinArea img'));
  assert.match(await phone.locator('#inputs').textContent(), /2 to find/);
  const box = await phone.locator('#pinArea img').boundingBox();
  await phone.mouse.click(box.x + box.width * 0.1, box.y + box.height * 0.1); await phone.mouse.click(box.x + box.width * 0.9, box.y + box.height * 0.9);
  await phone.waitForFunction(() => document.querySelectorAll('#pinArea .tap').length === 2);
  await lockIn(phone); await phone.waitForFunction(() => /final answer/i.test(document.getElementById('draftStatus').textContent + document.getElementById('message').textContent));
  await host('close'); await host('reveal', {question: (await host('state')).question.id}); // the phone's ✓/✗ waits for the TV's reveal
  await phone.waitForFunction(() => document.getElementById('resultPoints').textContent === '+4 points'); void placesQ;
  log('pinpoint with several places: a tap for each, points for each place found');

  // Risk It and Wipeout: the phone says what a wrong answer costs before teams answer.
  await host('open', {text: 'Capital of Italy?', type: 'choice', options: ['Rome', 'Milan'], answer: 'Rome', seconds: 60, points: 2, evil: true});
  await phone.waitForFunction(() => document.querySelector('#inputs .risk-note')?.textContent === '🎲 Risk It: a wrong answer loses the points');
  await host('close');
  await host('open', {text: 'Which are primes?', type: 'multi', options: ['2', '4', '5'], correct: ['2', '5'], seconds: 60, points: 2, wipeout: true});
  await phone.waitForFunction(() => document.querySelector('#inputs .risk-note')?.textContent === '💥 Wipeout: one wrong tick and you score nothing' && !document.querySelector('#inputs p.muted'));
  await host('close');
  await host('open', {text: 'Which are even?', type: 'multi', options: ['2', '4', '5'], correct: ['2', '4'], seconds: 60, points: 2});
  await phone.waitForFunction(() => document.getElementById('question').textContent === 'Which are even?' && !document.querySelector('#inputs .risk-note'));
  await host('close');
  log('Risk It and Wipeout: the phone says what a wrong answer costs');

  // A wager: the phone stakes before sending; a right answer wins the stake.
  await host('open', {text: 'Capital of Spain?', type: 'text', answer: 'Madrid', seconds: 60, wager: 5});
  await phone.waitForFunction(() => document.querySelector('.keypad.stake') && document.getElementById('status').textContent.includes('Wager: up to 5 points'));
  await phone.locator('#inputs input[name=answer-0]').fill('Madrid');
  await lockIn(phone); await phone.waitForFunction(() => document.getElementById('message').textContent === 'Choose your stake first');
  await phone.click('.keypad.stake button:text-is("3")'); await lockIn(phone);
  await phone.waitForFunction(() => /final answer/i.test(document.getElementById('draftStatus').textContent + document.getElementById('message').textContent));
  await host('close'); await host('reveal', {question: (await host('state')).question.id}); // the phone's ✓/✗ waits for the TV's reveal
  await phone.waitForFunction(() => document.getElementById('resultPoints').textContent === '+3 points · Staked 3');
  log('wager: the phone stakes before sending; a right answer wins the stake');

  // Progressive clues: the phone and the TV show the clues so far; a new one appears as time passes.
  await host('open', {text: 'Who am I?', type: 'clues', seconds: 30, points: 3, clueSeconds: 5, answer: 'Newton', clues: ['Born 1642.', 'Royal Mint.', 'Principia.']});
  await phone.waitForFunction(() => document.querySelectorAll('#clueList li').length === 1 && document.getElementById('status').textContent.includes('Clue 1 of 3: 3 points now'));
  await phone.waitForFunction(() => document.querySelectorAll('#clueList li').length === 2, null, {timeout: 9000});
  await host('close');
  log('progressive clues: the phone shows the clues so far, a new one every few seconds');

  // List answers: a box each; each right one scores once.
  await host('open', {text: 'Name the countries of the UK.', type: 'list', seconds: 60, points: 1, slots: 3, accepted: ['England', 'Scotland', 'Wales | Cymru', 'Northern Ireland']});
  await phone.waitForFunction(() => document.querySelectorAll('#inputs .list-box input').length === 3);
  const boxes = phone.locator('#inputs .list-box input');
  await boxes.nth(0).fill('cymru'); await boxes.nth(1).fill('Wales'); await boxes.nth(2).fill('England');
  await lockIn(phone); await phone.waitForFunction(() => /final answer/i.test(document.getElementById('draftStatus').textContent + document.getElementById('message').textContent));
  await host('close'); await host('reveal', {question: (await host('state')).question.id}); // the phone's ✓/✗ waits for the TV's reveal
  await phone.waitForFunction(() => document.getElementById('resultPoints').textContent === '+2 points');
  log('list answers: a box each, a point for each right one (Wales and Cymru count once)');

  // Matching pairs: a choice for each left item; each right pair scores.
  await host('open', {text: 'Match each capital.', type: 'pairs', seconds: 60, points: 1, pairs: [['Canberra', 'Australia'], ['Ottawa', 'Canada'], ['Wellington', 'New Zealand']]});
  await phone.waitForFunction(() => document.querySelectorAll('#inputs .pair-row select').length === 3);
  const selects = phone.locator('#inputs .pair-row select');
  await selects.nth(0).selectOption('Australia'); await selects.nth(1).selectOption('New Zealand'); await selects.nth(2).selectOption('Canada');
  await lockIn(phone); await phone.waitForFunction(() => /final answer/i.test(document.getElementById('draftStatus').textContent + document.getElementById('message').textContent));
  await host('close'); await host('reveal', {question: (await host('state')).question.id}); // the phone's ✓/✗ waits for the TV's reveal
  await phone.waitForFunction(() => document.getElementById('resultPoints').textContent === '+1 point');
  log('matching pairs: a choice for each item, a point for each right pair');

  // Sort into groups: a group for each item; each right one scores.
  await host('open', {text: 'Fruit or vegetable?', type: 'sort', seconds: 60, points: 1, sorting: [['Tomato', 'Fruit'], ['Carrot', 'Vegetable'], ['Pumpkin', 'Fruit']]});
  await phone.waitForFunction(() => document.querySelectorAll('#inputs .pair-row select').length === 3 && document.querySelector('#inputs .pair-row').textContent.startsWith('Tomato'));
  const groups = phone.locator('#inputs .pair-row select');
  await groups.nth(0).selectOption('Fruit'); await groups.nth(1).selectOption('Vegetable'); await groups.nth(2).selectOption('Vegetable');
  await lockIn(phone); await phone.waitForFunction(() => /final answer/i.test(document.getElementById('draftStatus').textContent + document.getElementById('message').textContent));
  await host('close'); await host('reveal', {question: (await host('state')).question.id}); // the phone's ✓/✗ waits for the TV's reveal
  await phone.waitForFunction(() => document.getElementById('resultPoints').textContent === '+2 points');
  log('sort into groups: a group for each item, a point for each right one');

  // Link groups: a group for each item, then the links.
  await host('open', {text: 'Find the groups.', type: 'links', seconds: 90, points: 2, linkPoints: 1, linkGroups: [{link: 'Planets', items: ['Mercury', 'Mars']}, {link: 'Metals', items: ['Iron', 'Tin']}]});
  await phone.waitForFunction(() => document.querySelectorAll('#inputs .pair-row select').length === 4 && document.querySelector('#inputs input[name=link-1]'));
  const rows = phone.locator('#inputs .pair-row');
  for (let i = 0; i < 4; i++) {const item = (await rows.nth(i).textContent()).replace(/—|Group \d/g, '').trim(); await rows.nth(i).locator('select').selectOption(['Mercury', 'Mars'].includes(item) ? '1' : '2');}
  await phone.fill('#inputs input[name=link-0]', 'Planets'); await phone.fill('#inputs input[name=link-1]', 'Elements');
  await lockIn(phone); await phone.waitForFunction(() => /final answer/i.test(document.getElementById('draftStatus').textContent + document.getElementById('message').textContent));
  await host('close'); await host('reveal', {question: (await host('state')).question.id}); // the phone's ✓/✗ waits for the TV's reveal
  await phone.waitForFunction(() => document.getElementById('resultPoints').textContent === '+5 points');
  log('link groups: both groups found, one link named (2 + 2 + 1)');

  // Survey: a typed answer scores what its survey answer is worth.
  await host('open', {text: 'Name something in a kitchen.', type: 'survey', seconds: 60, survey: [['Kettle', 4], ['Fridge | Refrigerator', 3]]});
  await phone.waitForFunction(() => document.getElementById('question').textContent === 'Name something in a kitchen.' && document.querySelector('#inputs input[name=answer-0]'));
  await phone.fill('#inputs input[name=answer-0]', 'refrigerator');
  await lockIn(phone); await phone.waitForFunction(() => /final answer/i.test(document.getElementById('draftStatus').textContent + document.getElementById('message').textContent));
  await host('close'); await host('reveal', {question: (await host('state')).question.id}); // the phone's ✓/✗ waits for the TV's reveal
  await phone.waitForFunction(() => document.getElementById('resultPoints').textContent === '+3 points');
  log('survey: a typed answer scores what its survey answer is worth');

  // A video question: phones say to watch the TV, which has the video.
  const video = await (await fetch(`${base}/api/host/media?name=c.mp4`, {method: 'POST', headers: {Authorization: 'Bearer ' + key}, body: Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(16)])})).json();
  assert.ok(video.media, JSON.stringify(video));
  await host('open', {text: 'Which colour came second?', type: 'video', seconds: 60, points: 1, media: video.media, answer: 'Green'});
  await phone.waitForFunction(() => document.querySelector('#media .watch-tv')?.textContent === '📺 Watch the TV' && !document.querySelector('#media video'));
  await host('close');
  log('video: phones say to watch the TV (the video plays there)');

  // An older phone (before iOS 16 / Chrome 103): no AbortSignal.timeout (every request used it), Array at,
  // structuredClone or <dialog>. compat.js fills them in: it joins, answers, keeps a draft and opens the team menu.
  const oldContext = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  const oldPhone = await oldContext.newPage(); oldPhone.on('pageerror', e => errors.push('older phone: ' + e.message)); oldPhone.on('dialog', d => d.accept());
  await oldPhone.addInitScript(() => {delete AbortSignal.timeout; delete Array.prototype.at; delete window.structuredClone; delete window.HTMLDialogElement;});
  await oldPhone.goto(base + '/');
  assert.equal(await oldPhone.evaluate(() => typeof structuredClone === 'function' && typeof AbortSignal.timeout === 'function' && [1, 2].at(-1) === 2), true, 'filled in');
  await oldPhone.fill('#name', 'Old Phones'); await oldPhone.fill('#table', '9'); await oldPhone.click('#joinButton');
  await oldPhone.locator('#game').waitFor({state: 'visible'});
  const sendWas = (await host('state')).settings.sendQuestion; await host('settings', {sendQuestion: false});
  await host('open', {text: 'Capital of Wales?', type: 'text', answer: 'Cardiff', seconds: 60, points: 1});
  await oldPhone.waitForFunction(() => document.getElementById('question').textContent === 'Capital of Wales?' && document.querySelectorAll('#inputs input:not([type=hidden])').length === 1);
  await oldPhone.locator('#inputs input').fill('Cardiff');
  await oldPhone.waitForFunction(() => /draft/i.test(document.getElementById('draftStatus').textContent));
  await lockIn(oldPhone);
  await oldPhone.waitForFunction(() => /final answer/i.test(document.getElementById('draftStatus').textContent + document.getElementById('message').textContent));
  assert.ok((await host('state')).answers.some(a => a.value === 'Cardiff'), 'its answer reached the desk');
  await oldPhone.click('#menuButton'); await oldPhone.locator('#teamMenu').waitFor({state: 'visible'});
  await oldPhone.click('#teamMenu form[method=dialog] button'); await oldPhone.locator('#teamMenu').waitFor({state: 'hidden'});
  await host('close'); await host('settings', {sendQuestion: sendWas}); await oldContext.close();
  log('an older phone (no AbortSignal.timeout, at, structuredClone or dialog) joins, answers and opens its team menu');
  assert.equal(popUps, 0, 'locking in never uses the browser’s pop-up');

  const songs = Array.from({length: 15}, (_, i) => ({title: `Song ${i + 1}`}));
  await host('open', {text: 'Music bingo', type: 'musicbingo', mode: 'line', songs, reactions: true, reactionPoints: 1, seconds: 600, points: 3});
  const q = (await host('state')).question, {number} = await host('bingo', {question: q.id});
  await phone.locator('#notMine').waitFor({state: 'visible'});
  await phone.click(`#ticket button:text-is("Song ${number}")`);
  await phone.waitForFunction(() => document.querySelector('#notMine').disabled);
  const table = (await host('state')).question.reactionTable;
  assert.equal(table.now[0].name, 'Owls');
  await shot(phone, 'reactions');
  log('music bingo: dabbing the song playing puts the team on the reaction table');

  // The desk page (the Electron desk's) and the browser TV with the same features.
  await host('close');
  const deskContext = await browser.newContext({viewport: {width: 1360, height: 900}});
  const desk = await deskContext.newPage(), tv = await deskContext.newPage();
  for (const page of [desk, tv]) {page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.accept());}
  await desk.goto(base + '/host'); await desk.fill('#key', 'features-test-private-key'); await desk.click('#loginForm button');
  await desk.locator('#panel').waitFor({state: 'visible'});
  await tv.goto(base + '/tv?app=1');
  // The room switches are in Settings → General → Quiz room.
  await desk.click('[data-tab=settings]'); await desk.click('#sendQuestion');
  await desk.waitForFunction(() => document.querySelector('#sendQuestion').textContent.endsWith('on'));
  await desk.click('[data-tab=live]');
  await host('open', {text: 'Capital of Peru?', type: 'text', answer: 'Lima', seconds: 30, points: 1});
  await desk.locator('#send').waitFor({state: 'visible'});
  await shot(desk, 'desk-held');
  // While it's read out, the TV asks the room to listen; Send puts it on the TV and phones together.
  await tv.waitForFunction(() => document.querySelector('#question').textContent.includes('Listen to the quizmaster'));
  await desk.keyboard.press('s');
  await desk.locator('#send').waitFor({state: 'hidden'});
  await tv.waitForFunction(() => document.querySelector('#question').textContent === 'Capital of Peru?');
  assert.equal((await host('state')).question.open, true, 'S sent it');
  await host('close'); await host('settings', {sendQuestion: false});
  log('desk: Send Question switch, the Send button and the S key; the TV shows the question only once it is sent');

  // VAR Check: after the reveal the team appeals from its phone; the desk overturns it; the TV shows the decision.
  const varQ = await host('open', {text: 'Capital of Spain?', type: 'text', answer: 'Madrid', seconds: 60, points: 2, round: 'VAR round'});
  await phone.waitForFunction(() => document.getElementById('question').textContent === 'Capital of Spain?' && document.querySelector('#inputs input'));
  assert.equal(await phone.evaluate(() => document.activeElement === document.querySelector('#inputs input')), true, 'the box to type in has the focus');
  await phone.keyboard.type('Madird');
  await phone.click('#submit'); await phone.locator('#lockConfirm').waitFor({state: 'visible'});
  assert.equal(await phone.locator('#lockAnswer').textContent(), '“Madird”');
  const cover = await phone.evaluate(() => {const r = document.getElementById('lockConfirm').getBoundingClientRect(); return [r.top, r.left, Math.round(r.width), Math.round(r.height), innerWidth, innerHeight];});
  assert.deepEqual(cover.slice(0, 4), [0, 0, cover[4], cover[5]], 'the confirm screen fills the phone');
  await shot(phone, 'lock-confirm');
  await phone.click('#lockNo'); await phone.locator('#lockConfirm').waitFor({state: 'hidden'});
  await phone.waitForTimeout(500);
  assert.equal(await phone.locator('#submit').isEnabled(), true, 'Cancel sends nothing: the answer can still be changed');
  assert.doesNotMatch(await phone.locator('#answerState').textContent(), /Final answer/);
  await lockIn(phone);
  await phone.waitForFunction(() => /final answer/i.test(document.getElementById('draftStatus').textContent + document.getElementById('message').textContent));
  await host('close'); await host('reveal', {question: varQ.id});
  await phone.locator('#varButton').waitFor({state: 'visible', timeout: 20000});
  assert.match(await phone.locator('#varStatus').textContent(), /Ask for a VAR Check\. 1 left this round/);
  await phone.click('#varButton');
  await phone.waitForFunction(() => document.getElementById('varStatus').textContent.includes('reviewing'));
  await desk.locator('#varChecks .var-check').waitFor({state: 'visible'});
  assert.match(await desk.locator('#varChecks').textContent(), /Owls answered “Madird”/);
  await shot(desk, 'desk-var-check');
  await desk.click('#varChecks button:text("Overturn (+2)")');
  await tv.waitForFunction(() => document.getElementById('firstKind').textContent.includes('VAR CHECK'));
  await tv.waitForFunction(() => document.getElementById('firstKind').textContent === 'OVERTURNED', null, {timeout: 8000});
  assert.equal(await tv.locator('#firstDetail').textContent(), '+2 points');
  await shot(tv, 'tv-var-check');
  await phone.waitForFunction(() => document.getElementById('varStatus').textContent.includes('overturned! +2'));
  assert.equal(await phone.locator('#varButton').isVisible(), false, 'one a round: used');
  await desk.click('[data-tab=settings]'); await desk.selectOption('#varCheck', 'night');
  await desk.waitForFunction(async () => true); await new Promise(r => setTimeout(r, 500));
  assert.equal((await host('state')).settings.varCheck, 'night', 'the desk sets the limit');
  await host('settings', {varCheck: 'round'}); await desk.click('[data-tab=live]');
  log('VAR Check: a team appeals from its phone after the reveal, the desk overturns it, the TV shows the decision');

  // A team's answer in the TV's spotlight once answers close (as a desk's or phone deck's 📺 Show on TV sends it).
  const owls = (await host('state')).teams.find(team => team.name === 'Owls');
  await host('spotlight', {question: varQ.id, team: owls.id});
  await tv.waitForFunction(() => document.getElementById('firstKind').textContent.includes('THEIR ANSWER'));
  assert.equal(await tv.locator('#firstName').textContent(), 'Owls');
  assert.equal(await tv.locator('#firstDetail').textContent(), '“Madird”');
  await shot(tv, 'tv-answer-spotlight');
  log('a team’s answer in the TV’s spotlight');

  await desk.locator('details.tools summary').click();
  await desk.selectOption('#flyType', 'letter'); await desk.click('#flyForm button');
  await desk.waitForFunction(() => document.querySelector('#liveText').textContent === 'Question on the fly');
  await host('close');
  await desk.locator('#flyAnswerForm').waitFor({state: 'visible'});
  await desk.fill('#flyAnswer', 'q'); await desk.click('#flyAnswerForm button');
  await desk.locator('#flyAnswerForm').waitFor({state: 'hidden'});
  assert.equal((await host('state')).question.answer, 'Q');
  log('desk: a question on the fly, its answer set after it closes');

  await desk.selectOption('#fastTeam', {label: 'Owls'}); await desk.click('#fastFirst');
  await tv.waitForFunction(() => document.querySelector('#firstKind').textContent.includes('FAST TRACK'));
  await shot(tv, 'tv-fasttrack');
  await desk.fill('#rolloverName', 'Jackpot'); await desk.click('#saveRollover');
  await desk.locator('#savedWheels li').waitFor();
  await desk.click('#savedWheels li button:text-is("Spin")');
  await tv.waitForFunction(() => document.querySelector('#wheelTitle').textContent === 'Jackpot');
  await tv.waitForFunction(() => /Jackpot won|rolls over/.test(document.querySelector('#wheelNote').textContent), null, {timeout: 12000});
  // BeerMat TV: a TV's own chip can't redraw the wheel every frame, so it's drawn once and only turned (as the second
  // spin here), and it still stops with the result under the pointer.
  {
    const trace = await tv.context().newCDPSession(tv), drawn = [];
    trace.on('Tracing.dataCollected', d => drawn.push(...d.value.filter(e => e.name === 'RasterTask')));
    const {id, result, items} = await host('wheel', {items: ['One', 'Two', 'Three', 'Four', 'Five', 'Six']});
    await tv.waitForFunction(() => document.querySelectorAll('#wheelSpin .slice').length === 6); await tv.bringToFront(); await tv.waitForTimeout(600);
    await trace.send('Tracing.start', {categories: 'devtools.timeline,cc,disabled-by-default-devtools.timeline', transferMode: 'ReportEvents'}); await tv.waitForTimeout(2000);
    await Promise.all([new Promise(r => trace.once('Tracing.tracingComplete', r)), trace.send('Tracing.end')]); await trace.detach();
    assert.ok(drawn.length < 200, `the TV redrew ${drawn.length} tiles in 2 s of the wheel turning`);
    await tv.waitForFunction(text => document.querySelector('#wheelResult').textContent === `🎉 ${text}`, items[result], {timeout: 12000});
    const angle = await tv.evaluate(() => {const m = new DOMMatrix(getComputedStyle(document.getElementById('wheelSpin')).transform); return Math.atan2(m.b, m.a) * 180 / Math.PI;});
    const off = ((angle + (result + 0.5) * 60) % 360 + 540) % 360 - 180;
    assert.ok(Math.abs(off) < 0.5, `wheel ${id} stopped ${off}° off its result`);
  }
  log('desk and TV: Fast Track spotlight, a saved rollover jackpot spun with its note');

  // Wording that gives the answer away (hideText): the TV asks the room to listen, until the reveal shows it.
  await host('settings', {displayMode: 'auto'});
  await host('open', {text: 'Which word is spelt S-E-C-R-E-T?', type: 'text', answer: 'secret', hideText: true, seconds: 30, points: 1});
  await tv.waitForFunction(() => document.querySelector('#question').textContent.includes('Listen to the quizmaster'));
  await desk.waitForFunction(() => document.querySelector('#liveKey').textContent.includes('Read it out: the TV and phones'));
  assert.ok(await tv.evaluate(() => document.querySelector('#question').classList.contains('listen')));
  await host('close'); await host('reveal', {question: (await host('state')).question.id, revealed: true, delay: 0});
  await tv.waitForFunction(() => document.querySelector('#question').textContent === 'Which word is spelt S-E-C-R-E-T?');
  log('hidden wording: the TV asks the room to listen and the desk says to read it out, until the reveal');

  await host('settings', {groupBoard: true, displayMode: 'leaderboard'});
  await host('team', {id: (await host('state')).teams[0].id, action: 'group', group: 'Sales'});
  await tv.waitForFunction(() => !document.querySelector('#groupBoard').hidden && document.querySelector('#groupBoard').textContent.includes('Sales'));
  await shot(tv, 'tv-groups');
  await desk.click('[data-tab=settings]'); await desk.click('.settings-nav button[data-group=results]');
  await desk.click('#reportNow');
  await desk.locator('#reportDialog[open] .report-list li').first().waitFor();
  await shot(desk, 'desk-report');
  log('TV group board; the desk’s question report');

  // Run the night in a phone's browser: the desk's code signs it in; it opens, closes and reveals a question.
  await host('settings', {sendQuestion: false, displayMode: 'auto'});
  await host('close');
  // A one-question quiz for Next to open.
  await host('library/save', {revision: (await host('library')).revision, quiz: {title: 'Deck quiz', rounds: [{id: 'd1', title: 'Round one', questions: [
    // An answer sheet (a music round's question): Run the night shows its lines to read out.
    {id: 'dq1', type: 'sheet', text: 'Name the artist and song in clip 1.', items: ['Artist', 'Title'], itemAnswers: ['Tracy Chapman', 'Fast Car'], partScoring: 'split', seconds: 60, points: 4}]}]}});
  const deckPhone = await context.newPage();
  deckPhone.on('pageerror', e => errors.push(e.message)); deckPhone.on('dialog', d => d.accept());
  await deckPhone.goto(base + '/deck');
  await deckPhone.locator('#codeForm').waitFor({state: 'visible'});
  const {code} = await host('deck-code');
  await deckPhone.fill('#code', code); await deckPhone.click('#codeForm button');
  await deckPhone.locator('#deck').waitFor({state: 'visible'});
  assert.equal((await host('state')).decks.at(-1).how, 'code');
  // The leaderboard's names and scores sit inside their boxes, clear of the edges.
  await deckPhone.locator('#board li').first().waitFor();
  const outside = await deckPhone.evaluate(() => [...document.querySelectorAll('#board li')].flatMap(li => {const box = li.getBoundingClientRect();
    return [...li.children].filter(c => {const r = c.getBoundingClientRect(); return r.left < box.left + 8 || r.right > box.right - 8;}).map(c => c.textContent);}));
  assert.deepEqual(outside, [], 'leaderboard text against its box edge');
  await deckPhone.waitForFunction(() => !document.getElementById('next').disabled);
  await deckPhone.click('#next');
  await deckPhone.waitForFunction(() => !document.getElementById('questionCard').hidden && document.getElementById('state').textContent.startsWith('Open'));
  assert.equal(await deckPhone.locator('#answer').textContent(), 'Answer: Artist: Tracy Chapman · Title: Fast Car');
  // A team answers: the phone shows it and, as soon as it's locked in, can overrule the marking.
  const deckQuestion = (await host('state')).question.id;
  await fetch(base + '/api/answer', {method: 'POST', headers: {Authorization: 'Bearer ' + others[0]}, body: JSON.stringify({question: deckQuestion, value: ['Tracy Chapman', 'Fast Cars']})});
  const bears = deckPhone.locator('#teamAnswers li', {hasText: 'Tracy Chapman, Fast Cars'});
  await bears.locator('.deck-mark').waitFor();
  assert.equal(await deckPhone.locator('#state').textContent().then(t => t.startsWith('Open')), true, 'marked while answers are still open');
  const before = (await host('state')).deckAnswers.rows.find(r => r.answer === 'Tracy Chapman, Fast Cars').points;
  await bears.locator('button:text-is("✓ Right")').click();
  await deckPhone.waitForFunction(() => /4 pts/.test([...document.querySelectorAll('#teamAnswers li')].find(li => li.textContent.includes('Fast Cars'))?.textContent || ''));
  assert.notEqual(before, 4, 'the sheet was marked short of full points automatically');
  await deckPhone.click('#controls button:text("Close answers")');
  await deckPhone.waitForFunction(() => document.getElementById('state').textContent === 'Closed');
  assert.equal((await host('state')).deckAnswers.rows.find(r => r.answer === 'Tracy Chapman, Fast Cars').points, 4, 'overruled from the phone, and closing keeps it');
  assert.equal(await deckPhone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'the answers fit the phone');
  await deckPhone.locator('#teamAnswers').scrollIntoViewIfNeeded(); await shot(deckPhone, 'deck-marking');
  // Once answers close, a team's answer goes on the TV from the phone, as from the desk.
  await bears.locator('button:text-is("📺 Show on TV")').click();
  await deckPhone.waitForFunction(() => /answer is on the TV/.test(document.getElementById('message').textContent));
  assert.equal((await (await fetch(base + '/api/leaderboard')).json()).answerSpotlight?.answer, 'Tracy Chapman, Fast Cars', 'the team’s answer in the TV’s spotlight');
  // A random number from the first number typed to the last, on the TV's wheel.
  await deckPhone.click('#toolsPanel summary');
  await deckPhone.fill('#wheelFrom', '5'); await deckPhone.fill('#wheelTo', '12'); await deckPhone.click('#numberWheel button');
  await deckPhone.waitForFunction(() => /wheel is spinning on the TV: 5 to 12/.test(document.getElementById('message').textContent));
  const wheel = (await host('state')).wheel;
  assert.deepEqual([wheel.title, wheel.items], ['Random number', ['5', '6', '7', '8', '9', '10', '11', '12']]);
  assert.ok(Number(wheel.items[wheel.result]) >= 5 && Number(wheel.items[wheel.result]) <= 12);
  await deckPhone.fill('#wheelFrom', '1'); await deckPhone.fill('#wheelTo', '100'); await deckPhone.click('#numberWheel button');
  await deckPhone.waitForFunction(() => /up to 60 numbers/.test(document.getElementById('message').textContent));
  await deckPhone.locator('#numberWheel').scrollIntoViewIfNeeded(); await shot(deckPhone, 'deck-wheel');
  await host('settings', {displayMode: 'auto'});
  await deckPhone.click('#controls button:text("Reveal answer")');
  await deckPhone.waitForFunction(() => document.getElementById('state').textContent === 'Answer: Artist: Tracy Chapman · Title: Fast Car', null, {timeout: 15000});
  assert.equal((await host('state')).question.revealed, true);
  await shot(deckPhone, 'deck');
  // The desk's Tools and Teams, from the phone.
  const said = text => deckPhone.waitForFunction(t => document.getElementById('message').textContent.includes(t), text);
  await deckPhone.evaluate(() => {document.getElementById('toolsPanel').open = true;});
  await deckPhone.selectOption('#tvView', 'blank'); await said('The TV changed');
  assert.equal((await host('state')).settings.displayMode, 'blank'); await deckPhone.selectOption('#tvView', 'auto'); await said('The TV changed');
  await deckPhone.fill('#timerMinutes', '0'); await deckPhone.fill('#timerSeconds', '45'); await deckPhone.fill('#timerLabel', 'Sheets in'); await deckPhone.click('#timerForm button');
  await deckPhone.locator('#timerRunning').waitFor({state: 'visible'});
  assert.deepEqual([(await host('state')).timer.seconds, (await host('state')).timer.label], [45, 'Sheets in']);
  await deckPhone.click('#timerPause'); await said('Countdown paused'); assert.notEqual((await host('state')).timer.remaining, null);
  await deckPhone.click('#timerStop'); await said('Countdown removed'); assert.equal((await host('state')).timer, null);
  await deckPhone.fill('#wheelItems', 'Crisps\nNuts\nPork scratchings'); await deckPhone.click('#listWheel button'); await said('The wheel is spinning on the TV');
  assert.deepEqual((await host('state')).wheel.items, ['Crisps', 'Nuts', 'Pork scratchings']);
  await deckPhone.click('#teamWheel'); await deckPhone.waitForFunction(() => !document.getElementById('teamWheel').disabled);
  assert.equal((await host('state')).wheel.title, 'Team wheel');
  const switchBox = deckPhone.locator('#roomSwitches input[data-key=teamPhotos]');
  assert.equal(await switchBox.isChecked(), true); await switchBox.click(); await said('Saved');
  assert.equal((await host('state')).settings.teamPhotos, false); await switchBox.click(); await deckPhone.waitForFunction(() => document.querySelector('#roomSwitches input[data-key=teamPhotos]').checked);
  await deckPhone.selectOption('#varCheckSetting', 'night'); await said('Saved'); assert.equal((await host('state')).settings.varCheck, 'night');
  const cats = (await host('state')).teams.find(team => team.name === 'Cats');
  await deckPhone.selectOption('#fastTeam', cats.id); await deckPhone.click('#fastFirst'); await said('Fast Track: into first place');
  assert.equal((await host('state')).teams.find(team => team.rank === 1).name, 'Cats', 'Fast Track put Cats first');
  // Score corrections and the waiting room, from Teams.
  await deckPhone.click('#teamsPanel summary');
  await deckPhone.selectOption('#adjustTeam', cats.id); await deckPhone.fill('#adjustPoints', '-2'); await deckPhone.fill('#adjustReason', 'Phone out at the bar'); await deckPhone.click('#adjustForm button');
  await said('Cats: -2 points (Phone out at the bar)');
  assert.ok((await host('state')).adjustments?.some?.(a => a.reason === 'Phone out at the bar') ?? true);
  await host('settings', {waitingRoom: true});
  await fetch(base + '/api/join', {method: 'POST', body: JSON.stringify({name: 'Latecomers'})});
  await deckPhone.locator('#waitingList li', {hasText: 'Latecomers'}).waitFor({timeout: 15000});
  assert.equal(await deckPhone.locator('#teamsAlert').textContent(), '1');
  await deckPhone.click('#admitAll'); await said('Everyone waiting is in');
  assert.equal((await host('state')).teams.find(team => team.name === 'Latecomers').waiting, 0);
  await host('settings', {waitingRoom: false});
  // A question on the fly: asked, closed, then its answer marks the teams.
  await deckPhone.selectOption('#flyType', 'choice'); await deckPhone.fill('#flyOptions', '3'); await deckPhone.click('#flyForm button'); await said('Question on the fly: answers open');
  const fly = (await host('state')).question;
  assert.deepEqual([fly.onTheFly, fly.options], [true, ['A', 'B', 'C']]);
  await fetch(base + '/api/answer', {method: 'POST', headers: {Authorization: 'Bearer ' + others[0]}, body: JSON.stringify({question: fly.id, value: 'B'})});
  await deckPhone.click('#controls button:text("Close answers")'); await deckPhone.locator('#flyAnswer').waitFor({state: 'visible'});
  await deckPhone.fill('#flyAnswerText', 'b'); await deckPhone.click('#flyAnswer button'); await said('Answer set: teams marked');
  assert.equal((await host('state')).question.answer, 'B');
  assert.ok((await host('state')).deckAnswers.rows.find(r => /^B\b/.test(r.answer)).points > 0, 'the team that put B scored');
  // A BINGO call, checked from the phone.
  await host('open', {text: 'Eyes down', type: 'bingo', seconds: 600, points: 2, mode: 'line'});
  const bingoGame = (await host('state')).question.id;
  await fetch(base + '/api/bingo', {method: 'POST', headers: {Authorization: 'Bearer ' + others[0]}, body: JSON.stringify({question: bingoGame})});
  await deckPhone.locator('#roundControls button:text("✗ No")').waitFor({timeout: 15000});
  assert.match(await deckPhone.locator('#roundControls').textContent(), /called BINGO \(Line\)/);
  await deckPhone.click('#roundControls button:text("✗ No")'); await said('not a bingo');
  assert.equal((await host('state')).question.bingo.shouts[0].status, 'wrong');
  await host('close');
  await deckPhone.locator('#toolsPanel').scrollIntoViewIfNeeded(); await shot(deckPhone, 'deck-tools');
  assert.equal(await deckPhone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Tools fit the phone');
  await deckPhone.click('#leave');
  await deckPhone.locator('#codeForm').waitFor({state: 'visible'});
  log('Run the night in a phone’s browser: the desk’s code, then a question opened, a team’s answer overruled, closed and revealed');

  assert.deepEqual(errors, []);
  log('no JavaScript errors on the phone, desk or TV');
} finally {
  await browser.close(); await quiz.close(); rmSync(dir, {recursive: true, force: true});
}
