// The drum roll before an answer: the quiz server holds the reveal back for as long as the TV's reveal sound plays,
// timed from the sound file itself, whoever asks. A phone deck relayed through BeerMat Online can't load the laptop's
// sounds, so it asks with no delay; before this, its answer appeared with no drum roll at all.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import {createQuiz} from '../server/server.js';
import {audioLength} from '../server/audio-length.js';

const root = path.join(import.meta.dirname, '..'), drumRoll = audioLength(path.join(root, 'sounds/general/drum_roll.mp3'));

async function quiz(fn) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'quiz-drumroll-')); let time = 1000000;
  const q = createQuiz({plan: 'pro', hostKey: 'a-secure-quiz-test-key', database: path.join(dir, 'quiz.sqlite'), mediaDir: dir, packDir: path.join(dir, 'no-pack'), soundsDir: path.join(root, 'sounds'), now: () => time});
  await new Promise(r => q.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${q.server.address().port}`;
  const post = async (route, body = {}, key = '') => {
    const response = await fetch(`${base}/api/${route}`, {method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + key}, body: JSON.stringify(body)});
    return {status: response.status, ...await response.json()};
  };
  const host = (await post('login', {key: 'a-secure-quiz-test-key'})).key, call = (route, body) => post('host/' + route, body, host);
  const shown = async () => (await (await fetch(`${base}/api/leaderboard`)).json()).question;
  const open = async () => {const {id} = await call('open', {text: 'Capital of Wales?', type: 'text', answer: 'Cardiff', seconds: 30, points: 1}); await call('close'); return id;};
  try {await fn({call, shown, open, tick: ms => {time += ms;}});} finally {await q.close(); rmSync(dir, {recursive: true, force: true});}
}

test('the shipped drum roll is timed from its file', () => {
  const real = Math.round(1000 * Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path.join(root, 'sounds/general/drum_roll.mp3')]).toString()));
  assert.ok(Math.abs(drumRoll - real) < 100, `${drumRoll} ms against ffprobe's ${real} ms`);
});

test('a reveal asked for with no delay (a relayed phone deck) still waits for the drum roll', () => quiz(async ({call, shown, open, tick}) => {
  const id = await open();
  assert.equal((await call('reveal', {question: id, revealed: true, delay: 0})).status, 200);
  let q = await shown(); assert.deepEqual([q.revealing, q.revealed, q.answer], [true, false, undefined], 'answer held back during the drum roll');
  tick(drumRoll - 100); assert.equal((await shown()).revealing, true);
  tick(100); q = await shown(); assert.deepEqual([q.revealing, q.revealed, q.answer], [false, true, 'Cardiff'], 'the answer as the drum roll ends');

  // A desk that asks for longer gets longer (up to 10 s); hiding the answer needs no drum roll.
  const next = await open();
  await call('reveal', {question: next, revealed: true, delay: 9000});
  tick(drumRoll + 100); assert.equal((await shown()).revealing, true);
  tick(9000 - drumRoll); assert.equal((await shown()).revealed, true);
  await call('reveal', {question: next, revealed: false}); assert.equal((await shown()).revealed, false);
}));

test('a fast rehearsal reveals straight away', () => quiz(async ({call, shown, open}) => {
  assert.equal((await call('rehearsal/start', {options: {teams: 2, auto: false, speed: 'fast'}})).status, 200);
  const id = await open();
  await call('reveal', {question: id, revealed: true, delay: 0});
  assert.deepEqual([(await shown()).revealing, (await shown()).revealed], [false, true]);
}));
