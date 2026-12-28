// Round-End Sudden Death in browsers: the desk's editor and controls, the TV, a team that plays, a team that watches,
// and the phone deck. SHOTS=<dir> saves screenshots.
//   node tests/sudden-death.browser.mjs
import {mkdtempSync, rmSync} from 'node:fs'; import assert from 'node:assert/strict'; import os from 'node:os'; import path from 'node:path';
import {createQuiz} from '../server/server.js';
import {chromium} from 'playwright';

const dir = mkdtempSync(path.join(os.tmpdir(), 'sudden-e2e-')), hostKey = 'sudden-e2e-host-key', errors = [];
const quiz = createQuiz({plan: 'pro', hostKey, database: path.join(dir, 'q.sqlite'), mediaDir: dir, packDir: path.join(dir, 'none'), soundsDir: path.join(dir, 'none')});
await new Promise(r => quiz.server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${quiz.server.address().port}`;
const call = async (route, body = {}, key = '') => {const r = await fetch(`${base}/api/${route}`, {method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + key}, body: JSON.stringify(body)}); const data = await r.json(); assert.ok(r.ok, `${route}: ${data.error}`); return data;};
const desk = (await call('login', {key: hostKey})).key, host = (route, body) => call('host/' + route, body, desk);
const text = id => ({id, text: `Question ${id}?`, type: 'text', seconds: 60, points: 2, answer: 'yes'});
await host('settings', {waitingRoom: false, title: 'Sudden night'});
await host('library/save', {revision: 0, quiz: {title: 'Sudden night', rounds: [{id: 'r1', title: 'Round 1', questions: [text('a')]}, {id: 'r2', title: 'Round 2', questions: [text('b')]}]}});
const browser = await chromium.launch(), shot = async (page, name) => {if (process.env.SHOTS) {await page.waitForTimeout(1200); await page.screenshot({path: path.join(process.env.SHOTS, `${name}.png`)});}};
const open = async (url, viewport) => {const context = await browser.newContext({viewport}), page = await context.newPage(); page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.accept()); await page.goto(base + url); return page;};
const phone = {width: 390, height: 800};
try {
  // ---- the desk's editor ----
  const hostPage = await open('/host', {width: 1400, height: 1000});
  await hostPage.fill('#key', hostKey); await hostPage.click('#loginForm button'); await hostPage.locator('#panel').waitFor();
  await hostPage.click('[data-tab=build]');
  await hostPage.check('#suddenEnabled'); await hostPage.fill('#suddenSeconds', '40');
  for (const [i, [question, answer, unit]] of [['How tall is the Eiffel Tower?', '330', 'metres'], ['How many steps has the Monument?', '311', 'steps'], ['Delete me?', '1', '']].entries()) {
    await hostPage.click('#suddenAdd'); const row = hostPage.locator('.sudden-row').nth(i);
    await row.locator('[data-field=text]').fill(question); await row.locator('[data-field=answer]').fill(answer); await row.locator('[data-field=unit]').fill(unit);
  }
  assert.match(await hostPage.textContent('#suddenWarning'), /4 tie-breakers are recommended/);
  await hostPage.locator('.sudden-row').nth(2).getByRole('button', {name: 'Delete'}).click();
  await hostPage.locator('.sudden-row').nth(1).getByRole('button', {name: 'Move up'}).click();
  await hostPage.locator('.sudden-row').nth(1).getByRole('button', {name: 'Preview'}).click();
  assert.match(await hostPage.locator('.sudden-row').nth(1).locator('.sudden-preview').textContent(), /330 metres/);
  await hostPage.locator('#suddenForm').scrollIntoViewIfNeeded(); await shot(hostPage, 'web-editor');
  // An answer that isn't a plain number is stopped here.
  await hostPage.locator('.sudden-row').nth(1).locator('[data-field=answer]').fill('330 m'); assert.equal(await hostPage.locator('#suddenForm').evaluate(f => f.checkValidity()), false);
  await hostPage.locator('.sudden-row').nth(1).locator('[data-field=answer]').fill('330');
  await hostPage.click('#suddenSave'); await hostPage.waitForFunction(() => document.querySelector('#message').textContent.includes('Sudden Death saved'));
  const saved = (await host('library')).suddenDeath;
  assert.deepEqual([saved.enabled, saved.seconds, saved.questions.map(q => q.answer), saved.questions[1].unit], [true, 40, ['311', '330'], 'metres']);
  // Saving the quiz's title keeps it, and editing a question doesn't touch it.
  await hostPage.fill('#quizTitle', 'Renamed'); await hostPage.click('#saveTitle'); await hostPage.waitForTimeout(400); assert.deepEqual((await host('library')).suddenDeath, saved);
  await hostPage.click('[data-tab=live]');
  assert.match(await hostPage.textContent('#suddenDeath'), /Sudden Death is on: 2 unused/);
  console.log('PASS: the desk edits, checks, previews and saves the tie-breakers');

  // ---- a tie ----
  const teams = {}; for (const name of ['The Quizzards', 'Agatha Quiztie', 'Les Quizerables']) teams[name] = await call('join', {name});
  const tv = await open('/tv', {width: 1280, height: 720});
  const player = async name => {const page = await open('/', phone); await page.locator('details summary').first().click(); await page.fill('#recovery', teams[name].secret); await page.click('#recoverForm button'); await page.locator('#game').waitFor(); return page;};
  await tv.click('#tvStartButton');
  const plays = await player('The Quizzards'), watches = await player('Les Quizerables');
  const first = (await host('next', {expectedQuestion: null})).id;
  await call('answer', {question: first, value: 'yes'}, teams['The Quizzards'].secret); await call('answer', {question: first, value: 'yes'}, teams['Agatha Quiztie'].secret); await call('answer', {question: first, value: 'no'}, teams['Les Quizerables'].secret);
  await host('close'); await host('reveal', {question: first});
  await tv.locator('#projectQuestion').waitFor(); assert.equal(await tv.locator('#suddenSection').isVisible(), false, 'the round’s answer first');
  await tv.locator('#suddenSection').waitFor({timeout: 15000}); await shot(tv, 'web-tv-ready');
  await plays.locator('#suddenNote', {hasText: 'you’re level for first place'}).waitFor(); await watches.locator('#suddenNote', {hasText: 'joint leaders'}).waitFor();
  await hostPage.locator('#suddenDeath', {hasText: 'Level for first place'}).waitFor(); assert.equal(await hostPage.textContent('#next'), 'Sudden Death: ask the tie-breaker'); await shot(hostPage, 'web-desk-ready');
  await hostPage.locator('#suddenDeath [data-sudden=replace]').click(); await hostPage.locator('#suddenDeath', {hasText: 'Eiffel'}).waitFor();
  await hostPage.click('#next');
  await plays.locator('#inputs', {hasText: 'metres'}).waitFor();
  assert.match(await plays.locator('#inputs').textContent(), /metres/); assert.match(await plays.textContent('#status'), /s remaining/);
  await watches.locator('#question', {hasText: 'Eiffel'}).waitFor();
  assert.equal(await watches.locator('#answerForm').isVisible(), false); assert.equal(await watches.locator('#submit').isVisible(), false); assert.match(await watches.textContent('#status'), /s remaining/);
  await shot(watches, 'web-phone-watching'); await shot(plays, 'web-phone-playing');
  assert.match(await tv.textContent('#suddenQuestion'), /Eiffel/); assert.match(await tv.textContent('#suddenStatus'), /s remaining/); assert.ok(!(await tv.content()).includes('330')); await shot(tv, 'web-tv-answering');
  await plays.fill('input[name=answer-0]', '320'); await plays.click('#submit'); await plays.click('#lockYes').catch(() => {});
  await plays.locator('#answerState', {hasText: 'Final answer saved'}).waitFor();
  // A reload comes back to the same place.
  await watches.reload(); await watches.locator('#suddenNote', {hasText: 'joint leaders'}).waitFor(); await plays.reload(); await plays.locator('#answerState', {hasText: 'Final answer saved'}).waitFor();
  await call('answer', {question: (await host('state')).question.id, value: '400'}, teams['Agatha Quiztie'].secret);

  // ---- the phone deck ----
  const deckPage = await open('/deck', phone); await deckPage.fill('#code', (await host('deck-code')).code); await deckPage.click('#codeForm button'); await deckPage.locator('#suddenDeath', {hasText: '2 of 2 teams answered'}).waitFor();
  await deckPage.locator('#controls button', {hasText: 'Close answers'}).click(); await deckPage.locator('#suddenDeath', {hasText: 'The Quizzards wins the bonus point'}).waitFor(); await shot(deckPage, 'web-deck-won');
  assert.match(await deckPage.textContent('#suddenDeath'), /10 away/);
  await tv.locator('#suddenStatus', {hasText: 'Answers closed'}).waitFor(); assert.ok(!(await tv.content()).includes('330'), 'closed, not revealed');
  await deckPage.locator('#controls button', {hasText: 'Reveal answer'}).click();
  await tv.locator('#suddenWinner', {hasText: 'The Quizzards wins'}).waitFor(); await tv.locator('#firstPlace', {hasText: '+1 POINT'}).waitFor(); await shot(tv, 'web-tv-spotlight');
  await tv.locator('#firstPlace').waitFor({state: 'hidden', timeout: 10000}); assert.match(await tv.textContent('#suddenAnswer'), /330 metres/); assert.match(await tv.textContent('#suddenBoard'), /1\. The Quizzards3 pts/); await shot(tv, 'web-tv-won');
  await plays.locator('#resultPoints', {hasText: '+1 point'}).waitFor(); await watches.locator('#suddenNote', {hasText: 'The Quizzards wins'}).waitFor(); assert.equal(await watches.locator('#resultCard').isVisible(), false);
  await shot(plays, 'web-phone-won'); await hostPage.locator('#next', {hasText: 'Show leaderboard'}).waitFor(); await shot(hostPage, 'web-desk-won');
  console.log('PASS: played on the TV, two phones, the desk and the phone deck');

  // ---- the last tie-breaker used: warned, and skipped from the big button ----
  await host('board', {action: 'show'}); const last = (await host('next', {expectedQuestion: (await host('state')).question.id})).id;
  await call('answer', {question: last, value: 'yes'}, teams['The Quizzards'].secret); await call('answer', {question: last, value: 'yes'}, teams['Agatha Quiztie'].secret); await host('close');
  await host('adjust', {team: teams['Agatha Quiztie'].id, points: 1, reason: 'level'}); await host('next', {expectedQuestion: last});
  const id = (await host('state')).question.id; await call('answer', {question: id, value: '310'}, teams['The Quizzards'].secret); await call('answer', {question: id, value: '312'}, teams['Agatha Quiztie'].secret); await host('close');
  await hostPage.locator('#suddenDeath', {hasText: 'No unused tie-breakers left'}).waitFor(); await shot(hostPage, 'web-desk-exhausted');
  assert.equal(await hostPage.textContent('#next'), 'Skip Sudden Death'); await hostPage.click('#next'); await hostPage.locator('#next', {hasText: 'Finish quiz'}).waitFor();
  console.log('PASS: with none left the desk says so, and Next skips');
  assert.deepEqual(errors, [], 'no JavaScript errors');
} finally {await browser.close(); await quiz.close(); rmSync(dir, {recursive: true, force: true});}
process.exit(0);
