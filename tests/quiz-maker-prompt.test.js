// docs/QUIZ-MAKER-PROMPT.md is what people hand to a writer (or an AI) to make quiz files. It must keep up with what
// the quiz loader accepts: every question field server/model.js reads is described there, and its example loads.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, mkdtempSync, rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {validateLibrary, types, speedTypes, autoMarked, suddenDeathPool} from '../server/model.js';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const doc = read('docs/QUIZ-MAKER-PROMPT.md');
// Fields the server makes or keeps for itself, never written in a quiz file.
const internal = new Set(['round', 'onTheFly', 'fixedSix', 'tiles', 'snake', 'pieces']);

test('every question field the loader reads is in the quiz maker prompt', () => {
  const fields = new Set([...read('server/model.js').matchAll(/\bq\.([a-zA-Z]+)/g)].map(m => m[1]));
  // Named as code: `field`, `field: true` or "field" (in an example).
  const missing = [...fields].filter(f => !internal.has(f) && !new RegExp(`[\`"]${f}[\`":]`).test(doc));
  assert.deepEqual(missing, []);
});

test('the prompt’s example quiz loads', () => {
  const json = doc.match(/## Example\s+```json\n([\s\S]*?)\n```/)[1];
  const dir = mkdtempSync(path.join(os.tmpdir(), 'quiz-prompt-'));
  try {
    const quiz = validateLibrary(JSON.parse(json), dir);
    assert.ok(quiz.rounds.flatMap(r => r.questions).length >= 10);
    // A round's intro (read out before it starts) is described and kept.
    assert.match(doc, /`intro`/);
    assert.ok(quiz.rounds.some(r => r.intro));
  } finally {rmSync(dir, {recursive: true, force: true});}
});

test('the prompt’s Round-End Sudden Death example loads: six rounds, and the eight tie-breakers it asks for', () => {
  const quiz = validateLibrary(JSON.parse(doc.match(/## Example with Round-End Sudden Death[\s\S]*?```json\n([\s\S]*?)\n```/)[1]));
  assert.equal(quiz.rounds.length, 6);
  assert.deepEqual([quiz.suddenDeath.enabled, quiz.suddenDeath.seconds, quiz.suddenDeath.questions.length], [true, 30, 8]);
  assert.equal(suddenDeathPool(quiz).recommended, 8);
  // Every field of the pool, and of a tie-breaker, is described.
  for (const field of ['suddenDeath', 'enabled', 'seconds', 'questions', 'id', 'text', 'answer', 'unit', 'answerNote']) assert.match(doc, new RegExp(`\\| \`${field}\` \\||\`${field}\``));
});

// Which formats an option works on: the prompt's lists are the loader's.
const listed = sentence => sentence.replace(/,? and /g, ', ').split(/,\s*/).map(x => x.trim()).filter(Boolean).sort();
test('the prompt lists the formats speed bonuses and Risk It work on, as the loader does', () => {
  assert.deepEqual(listed(doc.match(/`speedBonus` is allowed on: ([^.]+)\./)[1]), [...speedTypes].sort());
  const [always, withAnswer] = [...doc.matchAll(/only work on questions BeerMat can mark by itself\. Those are:\n- ([^;]+);\n- ([^,]+(?:, [^,]+)*), but only when they have an `answer`/g)][0].slice(1);
  assert.deepEqual(listed(always), types.filter(t => autoMarked({type: t})).sort());
  assert.deepEqual(listed(withAnswer), types.filter(t => !autoMarked({type: t}) && autoMarked({type: t, answer: 'x'})).sort());
});
