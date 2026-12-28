// Round-End Sudden Death: teams level for first place at the end of a scored round answer a number question from the
// quiz's own pool, and the closest wins one permanent point (server/model.js validateSuddenDeath, server.js suddenDeath).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createQuiz} from '../server/server.js';
import {validateLibrary, suddenDeathRanking, suddenDeathPool} from '../server/model.js';
import {checkQuizFile} from '../shared/quiz-file.js';
import {RELAY_ROUTES} from '../shared/relay-routes.js';

const hostKey = 'a-secure-quiz-test-key';
const text = (id, fields = {}) => ({id, text: `Question ${id}?`, type: 'text', seconds: 30, points: 2, answer: 'yes', ...fields});
const pool = [
  {id: 'sd1', text: 'How tall is the Eiffel Tower?', answer: '330', unit: 'metres', answerNote: 'With its aerials.'},
  {id: 'sd2', text: 'How many steps has the Monument?', answer: '311', unit: 'steps'},
  {id: 'sd3', text: 'How long is the Thames?', answer: '346', unit: 'km'},
];
const quizOf = (rounds, suddenDeath = {enabled: true, questions: pool}) => ({title: 'Night', rounds: rounds.map((questions, i) => ({id: `r${i + 1}`, title: `Round ${i + 1}`, questions, ...questions.round})), ...suddenDeath && {suddenDeath}});

async function fixture(quiz, names, fn) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'quiz-sudden-')); let time = 1000000, app, host;
  const start = async () => {
    app = createQuiz({plan: 'pro', hostKey, database: path.join(dir, 'quiz.sqlite'), mediaDir: dir, packDir: path.join(dir, 'none'), soundsDir: path.join(dir, 'none'), now: () => time});
    await new Promise(r => app.server.listen(0, '127.0.0.1', r));
    host = (await call('login', {key: hostKey})).key;
  };
  const call = async (route, body = {}, key = route.startsWith('host/') ? host : '') => {
    const response = await fetch(`http://127.0.0.1:${app.server.address().port}/api/${route}`, {method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + key}, body: JSON.stringify(body)});
    return {status: response.status, ...await response.json()};
  };
  try {
    await start(); await call('host/settings', {waitingRoom: false});
    const teams = Object.fromEntries(await Promise.all(names.map(async n => [n, await call('join', {name: n})])));
    if (quiz) assert.equal((await call('host/library/save', {revision: 0, quiz})).status, 200);
    const state = () => call('host/state'), now = async () => (await state()).question?.id ?? null;
    const next = async () => call('host/next', {expectedQuestion: await now()});
    const act = async (action, extra = {}) => call('host/sudden-death', {action, expectedQuestion: await now(), ...extra});
    // The answers given: {team: value}; then answers close.
    const answer = async given => {const id = await now(); for (const [n, value] of Object.entries(given)) assert.equal((await call('answer', {question: id, value}, teams[n].secret)).status, 200, n);};
    const play = async given => {const opened = await next(); assert.ok(opened.id, opened.error); await answer(given); await call('host/close'); return opened.id;};
    const reveal = async () => call('host/reveal', {question: await now()});
    const board = async () => (await fetch(`http://127.0.0.1:${app.server.address().port}/api/leaderboard`)).json();
    const score = async () => Object.fromEntries((await state()).teams.map(t => [t.name, t.score]));
    await fn({call, teams, state, now, next, act, answer, play, reveal, board, score, tick: ms => {time += ms;}, restart: async () => {await app.close(); await start();}, db: () => app.db});
  } finally {await app.close(); rmSync(dir, {recursive: true, force: true});}
}
const two = quizOf([[text('a')], [text('b')]]);
const ABC = ['Alpha', 'Bravo', 'Charlie'];
const names = list => list.map(t => t.name).sort();

test('no tie for first: the quiz carries on, and ties lower down are ignored', () => fixture(two, ABC, async ({play, state, act, next, board, tick, reveal}) => {
  await play({Alpha: 'yes', Bravo: 'no', Charlie: 'no'});
  const s = await state();
  assert.deepEqual(s.teams.filter(t => t.rank === 2).map(t => t.name).sort(), ['Bravo', 'Charlie'], 'level for second');
  assert.equal(s.suddenDeath.status, null); assert.equal(s.nextStep, 'show');
  await reveal(); tick(20000); assert.equal((await board()).suddenDeath, null);
  assert.equal((await act('start')).status, 409);
  assert.ok((await next()).id); assert.equal((await state()).question.sourceId, 'b');
}));

test('two level: only they play, the closest wins one point, and the quiz carries on', () => fixture(two, ABC, async ({call, teams, play, state, next, board, reveal, answer, now, tick, score}) => {
  await play({Alpha: 'yes', Bravo: 'yes', Charlie: 'no'});
  let s = await state();
  assert.deepEqual([s.suddenDeath.status, names(s.suddenDeath.teams), s.nextStep, s.board.canShow, s.nextRound], ['ready', ['Alpha', 'Bravo'], 'suddenDeath', false, null]);
  // The quiz is held up: no other question, no leaderboard, no finish.
  const id = await now();
  for (const [route, body] of [['start', {id: 'b', expectedQuestion: id}], ['open', text('x')], ['fly', {type: 'text'}], ['board', {action: 'show'}], ['settings', {ended: true}]]) assert.equal((await call('host/' + route, body)).status, 409, route);
  assert.equal((await call('host/settings', {displayMode: 'auto'})).status, 200, 'other settings still change');
  // The round's own answer comes first on the TV; the tie is announced a few seconds later.
  assert.equal((await board()).suddenDeath, null); await reveal(); assert.equal((await board()).suddenDeath, null); tick(8000);
  assert.deepEqual([(await board()).suddenDeath.status, names((await board()).suddenDeath.teams)], ['ready', ['Alpha', 'Bravo']]);

  const opened = await next(); s = await state();
  assert.deepEqual([s.question.id, s.question.seconds, s.question.points, s.question.type, s.suddenDeath.status], [opened.id, 30, 0, 'nearest', 'answering']);
  const alpha = await call('state', {}, teams.Alpha.secret), charlie = await call('state', {}, teams.Charlie.secret), tv = await board();
  assert.deepEqual([alpha.question.open, alpha.question.spectator, alpha.suddenDeath.playing, alpha.question.unit], [true, undefined, true, 'metres']);
  assert.deepEqual([charlie.question.open, charlie.question.spectator, charlie.suddenDeath.playing], [false, true, false]);
  await answer({Alpha: '300'});
  // Nothing on a phone or the TV gives away an answer or a team's identity list while it's being played.
  for (const seen of [tv, alpha, charlie, await board()]) {
    assert.ok(!('answer' in seen.question) && !('answerNote' in seen.question) && !('eligible' in seen.question) && !('answers' in seen.suddenDeath), JSON.stringify(seen.suddenDeath));
    assert.ok(!JSON.stringify(seen.suddenDeath).includes('330'));
  }
  assert.equal((await board()).suddenDeath.answered, 1);
  // A spectator can't answer, whatever it sends.
  for (const route of ['answer', 'draft']) assert.equal((await call(route, {question: opened.id, value: '330'}, teams.Charlie.secret)).status, 403, route);
  assert.equal((await call('answer', {question: opened.id, value: 'about 300'}, teams.Bravo.secret)).status, 400, 'not a number');
  assert.equal((await call('answer', {question: opened.id, value: '330'}, teams.Alpha.secret)).status, 409, 'one answer each');
  await answer({Bravo: '340'}); await call('host/close');
  s = await state();
  assert.deepEqual([s.suddenDeath.status, s.suddenDeath.winner.name, s.suddenDeath.blocking], ['won', 'Bravo', false]);
  assert.deepEqual(s.suddenDeath.answers.map(a => [a.name, a.value, a.distance, a.points]), [['Bravo', '340', 10, 1], ['Alpha', '300', 30, 0]]);
  // Until the reveal the winner stays off the TV, and off its leaderboard.
  let shown = await board();
  assert.equal(shown.suddenDeath.status, 'closed'); assert.equal(shown.suddenDeath.winner, undefined); assert.equal(shown.teams.find(t => t.name === 'Bravo').score, 2);
  await reveal(); shown = await board();
  assert.deepEqual([shown.suddenDeath.status, shown.suddenDeath.winner.name, shown.suddenDeath.winner.points, shown.question.answer, shown.question.first.kind], ['won', 'Bravo', 1, '330', 'suddenDeath']);
  assert.deepEqual(shown.teams.map(t => [t.name, t.score, t.rank]), [['Bravo', 3, 1], ['Alpha', 2, 2], ['Charlie', 0, 3]]);
  assert.equal((await call('state', {}, teams.Bravo.secret)).answer.points, 1); assert.equal((await call('state', {}, teams.Alpha.secret)).answer.points, 0);
  assert.equal((await state()).nextStep, 'show', 'the round’s leaderboard, as after any round');
  await call('host/board', {action: 'show'}); assert.ok((await next()).id);
  assert.equal((await state()).question.sourceId, 'b'); assert.deepEqual(await score(), {Alpha: 2, Bravo: 3, Charlie: 0}, 'the point is permanent');
}));

test('three level: above, below and exact answers; a team that sends nothing isn’t a zero', () => fixture(quizOf([[text('a')], [text('b')], [text('c')]], {enabled: true, seconds: 45, questions: [{id: 'z', text: 'A small number?', answer: '1'}, ...pool]}), ABC, async ({play, next, answer, call, state, reveal}) => {
  await play({Alpha: 'yes', Bravo: 'yes', Charlie: 'yes'});
  assert.equal((await state()).suddenDeath.teams.length, 3);
  await next(); assert.equal((await state()).question.seconds, 45);
  // Zero would be closest; Charlie sent nothing.
  await answer({Alpha: '9', Bravo: '-8'}); await call('host/close');
  let s = await state(); assert.deepEqual([s.suddenDeath.winner.name, s.suddenDeath.answers.length], ['Alpha', 2]);
  await play({Bravo: 'yes', Charlie: 'yes'});   // 3, 4 (Bravo and Charlie: 2 + 2)
  assert.deepEqual(names((await state()).suddenDeath.teams), ['Bravo', 'Charlie']);
  await next(); await answer({Bravo: '330', Charlie: '331'}); await call('host/close'); await reveal();
  s = await state(); assert.deepEqual([s.suddenDeath.winner.name, s.suddenDeath.answers[0].distance], ['Bravo', 0], 'spot on');
}));

test('closest is worked out exactly, above or below alike, and speed doesn’t matter', () => {
  const rank = (answer, ...values) => suddenDeathRanking({answer}, values.map((value, i) => ({team: 'abcdef'[i], value})));
  assert.deepEqual(rank('330', '320', '339').closest, ['b']); assert.deepEqual(rank('330', '321', '340').closest, ['a']);
  assert.deepEqual(rank('0.3', '0.2', '0.4').closest, ['a', 'b'], 'floating point would split them');
  assert.deepEqual(rank('-0.5', '0.5', '-1.5', '9').closest, ['a', 'b']);
  assert.deepEqual(rank('100', '100', '100.000001').closest, ['a']); assert.equal(rank('100', '100.000001').ranked[0].distance, 0.000001);
  assert.deepEqual(rank('5').closest, []); assert.deepEqual(rank('5', '', 'x').ranked, []);
});

test('equally close: nobody scores, and only those teams get another, unused question', () => fixture(two, ABC, async ({call, teams, play, next, answer, state, reveal, board, score}) => {
  await play({Alpha: 'yes', Bravo: 'yes', Charlie: 'yes'});
  await next(); await answer({Alpha: '320', Bravo: '340', Charlie: '900'}); await call('host/close');
  let s = await state(); assert.deepEqual([s.suddenDeath.status, names(s.suddenDeath.teams), s.nextStep, s.suddenDeath.winner], ['tied', ['Alpha', 'Bravo'], 'suddenDeath', null]);
  assert.deepEqual(await score(), {Alpha: 2, Bravo: 2, Charlie: 2});
  await reveal(); assert.deepEqual((await board()).suddenDeath.tied.sort(), ['Alpha', 'Bravo']);
  const {id} = await next(); s = await state();
  assert.deepEqual([s.question.sourceId, s.suddenDeath.eligible.map(t => t.name).sort()], ['sd2', ['Alpha', 'Bravo']]);
  assert.equal((await call('answer', {question: id, value: '311'}, teams.Charlie.secret)).status, 403);
  await answer({Alpha: '311', Bravo: '300'}); await call('host/close');
  assert.deepEqual(await score(), {Alpha: 3, Bravo: 2, Charlie: 2});
}));

test('late answers are refused; with none sent the quizmaster asks again, replaces it or skips', () => fixture(quizOf([[text('a')], [text('b')], [text('c')]]), ABC, async ({call, teams, play, next, act, answer, state, tick, now, score, reveal}) => {
  await play({Alpha: 'yes', Bravo: 'yes'});
  const {id} = await next(); tick(30001);
  assert.equal((await call('answer', {question: id, value: '330'}, teams.Alpha.secret)).status, 409, 'too late');
  assert.equal((await act('replace')).status, 200, 'settled first, then replaced');
  assert.equal((await state()).question.sourceId, 'sd2'); await call('host/close');
  let s = await state(); assert.deepEqual([s.suddenDeath.status, s.suddenDeath.can], ['none', {start: true, replace: true, retry: true, skip: true}]);
  const again = await act('retry'); assert.equal(again.id, await now());
  s = await state(); assert.deepEqual([s.suddenDeath.status, s.question.sourceId, s.question.remaining, s.question.open], ['answering', 'sd2', 30000, true]);
  assert.equal((await act('retry')).status, 409, 'a second press does nothing');
  await call('host/close'); await reveal();
  assert.equal((await act('retry')).status, 409, 'the room has seen its answer');
  assert.equal((await act('skip')).status, 200);
  s = await state(); assert.deepEqual([s.suddenDeath.status, s.suddenDeath.blocking, s.nextStep, s.back.kind], ['skipped', false, 'show', 'suddenDeathSkip']);
  assert.deepEqual(await score(), {Alpha: 2, Bravo: 2, Charlie: 0});
  await call('host/back', {kind: 'suddenDeathSkip'}); assert.equal((await state()).suddenDeath.status, 'none'); await act('skip');
  // The next round's tie is a new Sudden Death, with a question not asked yet.
  await play({Alpha: 'yes', Bravo: 'yes'}); assert.equal((await state()).suddenDeath.status, 'ready');
  await next(); assert.equal((await state()).question.sourceId, 'sd3');
}));

test('the bonus is given once, whatever is repeated', () => fixture(two, ABC, async ({call, play, next, act, answer, state, now, score, reveal, tick}) => {
  await play({Alpha: 'yes', Bravo: 'yes'});
  const before = await now(), both = await Promise.all([1, 2, 3].map(() => call('host/next', {expectedQuestion: before})));
  assert.deepEqual(both.map(r => r.status).sort(), [200, 409, 409], 'pressed three times, opened once');
  await answer({Alpha: '330', Bravo: '1'});
  await Promise.all([1, 2, 3].map(() => call('host/close'))); await reveal(); await reveal(); tick(60000);
  for (let i = 0; i < 3; i++) await state();
  assert.deepEqual(await score(), {Alpha: 3, Bravo: 2, Charlie: 0});
  assert.equal((await act('start')).status, 409); assert.equal((await act('skip')).status, 409);
  // Reopened and closed again (Back): worked out afresh, still one point.
  await call('host/back', {kind: 'reveal'}); await call('host/back', {kind: 'close'}); assert.deepEqual(await score(), {Alpha: 2, Bravo: 2, Charlie: 0});
  await call('host/close'); assert.deepEqual(await score(), {Alpha: 3, Bravo: 2, Charlie: 0});
}));

test('correcting it: marking moves the point; a replaced question takes its point back', () => fixture(two, ABC, async ({call, teams, play, next, act, answer, state, now, score}) => {
  await play({Alpha: 'yes', Bravo: 'yes'}); await next();
  await answer({Alpha: '330'}); assert.equal((await call('host/mark', {team: teams.Alpha.id, question: await now(), points: 1})).status, 409, 'not while it’s being answered');
  await call('host/close'); const question = await now(), mark = (n, points) => call('host/mark', {team: teams[n].id, question, points});
  assert.equal((await mark('Alpha', 5)).status, 400); assert.equal((await mark('Charlie', 1)).status, 409);
  assert.equal((await mark('Bravo', 1)).status, 200); assert.deepEqual(await score(), {Alpha: 2, Bravo: 3, Charlie: 0});
  assert.equal((await state()).suddenDeath.winner.name, 'Bravo');
  await mark('Bravo', 0); let s = await state(); assert.deepEqual([s.suddenDeath.status, s.suddenDeath.blocking], ['none', true]);
  await mark('Alpha', 1); await act('replace'); assert.deepEqual(await score(), {Alpha: 2, Bravo: 2, Charlie: 0});
  assert.equal((await mark('Alpha', 1)).status, 409, 'out of play'); await answer({Bravo: '311'}); await call('host/close');
  assert.deepEqual(await score(), {Alpha: 2, Bravo: 3, Charlie: 0});
}));

test('a corrected mark that breaks the tie ends it; a VAR Check is ruled on first', () => fixture(two, ABC, async ({call, teams, play, next, state, now, reveal, answer}) => {
  await play({Alpha: 'yes', Bravo: 'yes', Charlie: 'nope'}); await reveal(); const first = await now();
  await call('team/var', {question: first}, teams.Charlie.secret);
  assert.equal((await next()).status, 409, 'an appeal is waiting');
  await call('host/var', {id: (await state()).varChecks[0].id, decision: 'overturned'});
  assert.equal((await state()).suddenDeath.teams.length, 3, 'Charlie is level now too');
  await call('host/mark', {team: teams.Alpha.id, question: first, points: 3});
  const s = await state(); assert.deepEqual([s.suddenDeath.status, s.nextStep], [null, 'show']);
  await call('host/mark', {team: teams.Alpha.id, question: first, points: 2}); await next(); await answer({Alpha: '330'}); await call('host/close');
  const seen = await call('state', {}, teams.Alpha.secret); assert.equal(seen.myVar, null, 'no VAR Check on Sudden Death');
}));

test('answers only the quizmaster can mark are counted before it starts', () => fixture(quizOf([[text('a', {answer: ''})], [text('b')]]), ABC, async ({call, teams, play, state, now}) => {
  await play({Alpha: 'x', Bravo: 'y'}); assert.equal((await state()).suddenDeath.unmarked, 2);
  await call('host/mark', {team: teams.Alpha.id, question: await now(), points: 2}); assert.equal((await state()).suddenDeath.status, null);
}));

test('reconnecting and restarting keep the question, the answers, the pool and the point', () => fixture(quizOf([[text('a')], [text('b')], [text('c')]]), ABC, async ({call, teams, play, next, answer, state, now, score, restart, act, reveal}) => {
  await play({Alpha: 'yes', Bravo: 'yes'}); await restart(); assert.equal((await state()).suddenDeath.status, 'ready');
  const {id} = await next(); await answer({Alpha: '329'}); await call('draft', {question: id, value: '33'}, teams.Bravo.secret); await restart();
  const alpha = await call('state', {}, teams.Alpha.secret), bravo = await call('state', {}, teams.Bravo.secret);
  assert.deepEqual([alpha.answer.value, alpha.question.id, bravo.draft.value, bravo.question.open], ['329', id, '33', true]);
  assert.equal((await call('state', {}, teams.Charlie.secret)).question.spectator, true);
  assert.equal((await call('answer', {question: id, value: '330'}, teams.Alpha.secret)).status, 409);
  await call('host/close'); await restart(); await reveal(); await restart();
  assert.deepEqual(await score(), {Alpha: 3, Bravo: 2, Charlie: 0}); assert.equal((await state()).suddenDeath.winner.name, 'Alpha');
  // A question taken back was still seen: it isn't asked again.
  await play({Bravo: 'yes'}); await play({Alpha: 'yes', Bravo: 'no'});
  await call('host/adjust', {team: teams.Bravo.id, points: 1, reason: 'level'}); await next();
  assert.equal((await state()).question.sourceId, 'sd2'); await call('host/back', {kind: 'start'}); await restart();
  await next(); assert.equal((await state()).question.sourceId, 'sd3'); await act('skip'); assert.equal(typeof await now(), 'number');
}));

test('replace before it starts picks another; an exhausted pool says so and can be skipped or topped up', () => fixture(quizOf([[text('a')], [text('b')]], {enabled: true, questions: pool.slice(0, 2)}), ABC, async ({call, play, next, act, answer, state}) => {
  await play({Alpha: 'yes', Bravo: 'yes'}); assert.equal((await state()).suddenDeath.next.id, 'sd1');
  await act('replace'); assert.equal((await state()).suddenDeath.next.id, 'sd2'); await act('replace'); assert.equal((await state()).suddenDeath.next.id, 'sd1'); await act('replace');
  await next(); assert.equal((await state()).question.sourceId, 'sd2'); await answer({Alpha: '310', Bravo: '312'}); await call('host/close');
  await next(); await answer({Alpha: '329', Bravo: '331'}); await call('host/close');
  let s = await state(); assert.deepEqual([s.suddenDeath.status, s.suddenDeath.exhausted, s.suddenDeath.can.start, s.nextStep, s.suddenDeath.pool.unused], ['tied', true, false, 'suddenDeathSkip', 0]);
  assert.equal((await next()).status, 409); assert.equal((await act('start')).status, 409);
  const library = await call('host/library'); await call('host/library/save', {revision: library.revision, quiz: {title: library.title, rounds: library.rounds, suddenDeath: {...library.suddenDeath, questions: pool}}});
  s = await state(); assert.deepEqual([s.suddenDeath.exhausted, s.suddenDeath.next.id], [false, 'sd3']);
  await act('skip'); assert.equal((await next()).status, 200); assert.equal((await state()).question.sourceId, 'b');
}));

test('after a wager in the final round, Sudden Death decides the winner before the quiz ends', () => fixture(quizOf([[text('a', {points: 5})], [text('w', {wager: 5, points: 5})]]), ABC, async ({call, teams, play, next, answer, state, score, board, now, reveal, db}) => {
  await play({Alpha: 'yes', Bravo: 'no', Charlie: 'no'}); const {id} = await next();
  await call('answer', {question: id, value: 'yes', wager: 0}, teams.Alpha.secret); await call('answer', {question: id, value: 'yes', wager: 5}, teams.Bravo.secret); await call('answer', {question: id, value: 'no', wager: 3}, teams.Charlie.secret);
  assert.equal((await state()).suddenDeath.status, null, 'not until the wagers are settled');
  assert.equal((await call('host/settings', {ended: true})).status, 409);
  let s = await state(); assert.deepEqual([await score(), names(s.suddenDeath.teams), s.settings.ended], [{Alpha: 5, Bravo: 5, Charlie: -3}, ['Alpha', 'Bravo'], false]);
  assert.equal(s.tie, null, 'the old tie-breaker prompt stays out of it');
  await next(); assert.equal((await call('host/settings', {ended: true})).status, 409); assert.equal((await state()).question.live, true, 'and it isn’t cut short');
  await answer({Alpha: '1', Bravo: '300'}); await call('host/close'); await reveal();
  assert.equal((await state()).nextStep, 'finish'); assert.equal((await call('host/settings', {ended: true})).status, 200);
  assert.deepEqual((await board()).teams.map(t => [t.name, t.score, t.rank]), [['Bravo', 6, 1], ['Alpha', 5, 2], ['Charlie', -3, 3]]);
  const saved = JSON.parse(db().prepare('SELECT data FROM event_results').get().data);
  assert.deepEqual([saved[0].name, saved[0].points, saved[0].answered], ['Bravo', 6, 2], 'the tie-breaker isn’t counted as a question');
  assert.equal((await call('host/report')).questions.length, 2);
}));

test('finished without revealing it: the winner still has the point', () => fixture(quizOf([[text('a')]]), ABC, async ({call, play, next, answer, board}) => {
  await play({Alpha: 'yes', Bravo: 'yes'}); await next(); await answer({Bravo: '330', Alpha: '1'}); await call('host/close'); await call('host/settings', {ended: true});
  assert.deepEqual((await board()).teams.slice(0, 2).map(t => [t.name, t.score]), [['Bravo', 3], ['Alpha', 2]]);
}));

test('a secret final round: its recap comes first, then Sudden Death', () => {
  const quiz = quizOf([[text('a')]]); quiz.rounds[0].secret = true;
  return fixture(quiz, ABC, async ({call, play, next, answer, state, board, tick, reveal}) => {
    await play({Alpha: 'yes', Bravo: 'yes'}); await reveal(); tick(60000);
    assert.equal((await board()).suddenDeath, null, 'nothing given away'); assert.equal((await state()).nextStep, 'recap');
    await call('host/recap', {action: 'start'}); await call('host/recap', {action: 'next'}); assert.equal((await state()).nextStep, 'suddenDeath');
    await next(); await answer({Alpha: '330'}); await call('host/close'); await reveal();
    const tv = await board(); assert.deepEqual([tv.suddenDeath.winner.name, tv.teams], ['Alpha', []], 'the board stays hidden until the end');
    await call('host/settings', {ended: true}); assert.equal((await board()).teams[0].name, 'Alpha');
  });
});

test('votes and practice rounds aren’t scored rounds; switched off or not in the quiz, nothing changes', async () => {
  await fixture(quizOf([[text('v', {type: 'vote', options: ['A', 'B'], answer: ''})], [text('p', {points: 0})]]), ABC, async ({play, state}) => {
    await play({}); assert.equal((await state()).suddenDeath.status, null); await play({}); assert.equal((await state()).suddenDeath.status, null);
  });
  const breaker = {id: 'tb', text: 'Old tie-breaker?', type: 'nearest', seconds: 30, points: 0, answer: '10', tieBreaker: true};
  for (const setting of [null, {enabled: false, questions: pool}]) await fixture(quizOf([[text('a')], [text('b')], [breaker]], setting), ABC, async ({call, play, state, answer, now, board, act, tick, reveal}) => {
    await play({Alpha: 'yes', Bravo: 'yes'}); await reveal(); tick(20000);
    let s = await state(); assert.equal(s.suddenDeath?.status ?? null, null); assert.equal(s.nextStep, 'show'); assert.equal((await board()).suddenDeath, null); assert.equal((await act('start')).status, 409);
    await play({Alpha: 'yes', Bravo: 'yes'}); s = await state(); assert.equal(s.tie.breaker.id, 'tb');
    await call('host/start', {id: 'tb', expectedQuestion: await now()}); await answer({Alpha: '10', Bravo: '20', Charlie: '10'}); await call('host/close');
    s = await state(); assert.deepEqual(s.teams.map(t => [t.name, t.score, t.rank]), [['Alpha', 4, 1], ['Bravo', 4, 2], ['Charlie', 0, 3]], 'orders them, scores nothing');
  });
});

test('the quiz file: checked, kept apart from the questions, and unchanged by a round trip', async () => {
  const load = suddenDeath => validateLibrary(quizOf([[text('a')], [text('b')]], suddenDeath), os.tmpdir());
  const kept = load({enabled: true, questions: pool});
  assert.deepEqual(kept.suddenDeath, {enabled: true, seconds: 30, questions: pool}); assert.deepEqual(validateLibrary(JSON.parse(JSON.stringify(kept)), os.tmpdir()), kept);
  assert.deepEqual(suddenDeathPool(kept), {count: 3, rounds: 2, recommended: 4, short: true}, 'a short pool warns; it still loads');
  assert.equal(load({enabled: true}).suddenDeath.questions.length, 0);
  assert.ok(!('suddenDeath' in load(null)), 'an older quiz stays as it was');
  const shared = checkQuizFile(quizOf([[text('a')], [text('b')]])); assert.deepEqual([shared.questions, shared.quiz.suddenDeath.questions.length], [2, 3]);
  for (const [bad, why] of [[{answer: '330 m'}, /plain number/], [{answer: 330}, /plain number/], [{answer: ''}, /plain number/], [{id: 'a'}, /unique/], [{id: 'sd2'}, /unique/], [{text: ''}, /1–1,000/], [{text: pool[1].text.toUpperCase()}, /twice/], [{unit: 'x'.repeat(31)}, /30/]]) assert.throws(() => load({enabled: true, questions: [{...pool[0], ...bad}, ...pool.slice(1)]}), why, JSON.stringify(bad));
  for (const bad of [{enabled: 'yes'}, {seconds: 2}, {seconds: 30.5}, {questions: {}}, [], 'on']) assert.throws(() => load(bad));
  for (const file of ['examples/example-quiz.json']) assert.ok(JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8')).title);
  assert.ok(RELAY_ROUTES.has('sudden-death'));
  // Saved on the desk, read back and loaded as the next quiz.
  await fixture(quizOf([[text('a')], [text('b')]]), ABC, async ({call}) => {
    const {status, revision, ...saved} = await call('host/library'); assert.deepEqual(saved.suddenDeath.questions, pool);
    assert.equal((await call('host/new-event', {questions: 'load', quiz: saved})).status, 200);
    assert.deepEqual((await call('host/library')).suddenDeath, saved.suddenDeath);
    assert.equal((await call('host/preflight')).checks.find(c => c.id === 'suddenDeath').status, 'warn');
  });
});
