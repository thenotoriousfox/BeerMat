// Makes this theme's sounds (sounds/) from scratch: sleigh bells, glockenspiel, celesta, church bells, a music box,
// brass and timpani, all synthesised here, so the files are BeerMat's own (CC0, see CREDITS.md). The tunes are
// traditional and out of copyright: Jingle Bells (1857) and Deck the Halls.
// Needs ffmpeg. Run again after changing it: node library/christmas/make-sounds.mjs
import {writeFileSync, mkdirSync, rmSync, mkdtempSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';

const RATE = 44100, out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sounds');
const note = name => {
  const [, letter, accidental, octave] = /^([A-G])(#|b)?(\d)$/.exec(name);
  const semis = {C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2}[letter] + (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0);
  return 440 * 2 ** ((semis + (Number(octave) - 4) * 12) / 12);
};
const buffer = seconds => new Float64Array(Math.ceil(seconds * RATE));
// A fixed-seed generator, so every run makes the same files.
let seed = 1;
const random = () => ((seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 | 0) >>> 0) / 2 ** 32;

// Adds a tone into `buf` at `at` seconds: `partials` are [ratio, level, decay per second].
function tone(buf, at, freq, length, {partials = [[1, 1, 0]], attack = .01, release = .2, vibrato = 0, rate = 5, glide = null, level = .3} = {}) {
  const start = Math.floor(at * RATE), n = Math.floor((length + release) * RATE), phases = partials.map(() => random() * Math.PI * 2);
  for (let i = 0; i < n && start + i < buf.length; i++) {
    const t = i / RATE, f = (glide ? freq * (glide / freq) ** Math.min(1, t / length) : freq) * (1 + vibrato * Math.sin(2 * Math.PI * rate * t));
    const env = Math.min(1, t / attack) * (t > length ? Math.max(0, 1 - (t - length) / release) : 1);
    let s = 0;
    partials.forEach(([ratio, amp, decay], k) => {phases[k] += 2 * Math.PI * f * ratio / RATE; s += amp * Math.exp(-decay * t) * Math.sin(phases[k]);});
    buf[start + i] += level * env * s;
  }
}
// A church bell's partials: hum, prime, minor third, fifth, nominal and above, the higher ones fading faster.
const bell = {partials: [[.5, .7, .6], [1, 1, .9], [1.19, .55, 1.2], [1.5, .35, 1.4], [2, .5, 1.6], [2.51, .25, 2.2], [3.01, .2, 2.8], [4.07, .1, 3.5]], attack: .004, release: .3};
const musicBox = {partials: [[1, 1, 3], [2.01, .35, 6], [4.03, .15, 9], [5.4, .08, 14]], attack: .002, release: .15};
// A glockenspiel bar and a celesta: bright, ringing, the glockenspiel's overtones far above the note.
const glock = {partials: [[1, 1, 2.2], [2.76, .4, 5], [5.4, .2, 9], [8.93, .08, 14]], attack: .001, release: .6};
const celesta = {partials: [[1, 1, 1.6], [2, .25, 3], [4, .12, 5], [3.01, .08, 6]], attack: .002, release: .5};
// Warm brass for chords: a soft attack and a few even partials.
const brass = {partials: [[1, 1, 0], [2, .55, 0], [3, .35, 0], [4, .2, 0], [5, .1, 0]], attack: .06, release: .4, vibrato: .003, rate: 5};
const pizzicato = {partials: [[1, 1, 7], [2, .4, 10], [3, .15, 14]], attack: .002, release: .1};

// One sleigh bell: a few high, inharmonic partials that die fast, and a tick of noise.
function jingle(buf, at, level = .25) {
  const f = 2400 + random() * 2200;
  tone(buf, at, f, .01, {partials: [[1, 1, 18], [1.52, .6, 22], [2.33, .4, 28], [3.1, .2, 34]], release: .35, level});
  noiseHit(buf, at, .05, {level: level * .8, low: .6});
}
// A shake of sleigh bells: many small bells within a fraction of a second.
function shake(buf, at, length = .12, level = .22, count = 9) {for (let i = 0; i < count; i++) jingle(buf, at + random() * length, level * (.6 + random() * .4));}

function noiseHit(buf, at, length, {level = .4, low = .02} = {}) {
  const start = Math.floor(at * RATE); let lp = 0;
  for (let i = 0; i < length * RATE && start + i < buf.length; i++) {lp += low * ((random() * 2 - 1) - lp); buf[start + i] += level * lp * Math.exp(-6 * i / RATE / length);}
}
function timpani(buf, at, freq, level = .5) {tone(buf, at, freq, .02, {partials: [[1, 1, 3], [1.5, .5, 5], [1.99, .3, 6], [2.44, .2, 8]], release: 1.2, level}); noiseHit(buf, at, .25, {level: level * 1.6, low: .05});}
// A large-room echo: a few feedback delays mixed back in.
function hall(buf, mix = .3) {
  const taps = [[.043, .5], [.071, .45], [.113, .4], [.157, .35]].map(([s, g]) => [Math.floor(s * RATE), g]), wet = new Float64Array(buf.length);
  for (const [d, g] of taps) {const line = new Float64Array(buf.length); for (let i = 0; i < buf.length; i++) {line[i] = buf[i] + (i >= d ? g * line[i - d] : 0); wet[i] += line[i] / taps.length;}}
  for (let i = 0; i < buf.length; i++) buf[i] = buf[i] * (1 - mix) + wet[i] * mix;
}
function write(name, buf, {loop = false} = {}) {
  // As loud as the standard sounds (about -16 dB average), never clipping.
  let peak = 0, power = 0; for (const s of buf) {peak = Math.max(peak, Math.abs(s)); power += s * s;}
  const gain = Math.min(.89 / (peak || 1), 10 ** (-16 / 20) / (Math.sqrt(power / buf.length) || 1)), fade = Math.floor((loop ? .01 : .05) * RATE), pcm = Buffer.alloc(44 + buf.length * 2);
  for (let i = 0; i < buf.length; i++) {const edge = Math.min(1, i / (loop ? fade : 1), (buf.length - 1 - i) / fade); pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, buf[i] * gain * edge)) * 32767), 44 + i * 2);}
  pcm.write('RIFF', 0); pcm.writeUInt32LE(36 + buf.length * 2, 4); pcm.write('WAVEfmt ', 8); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(1, 22);
  pcm.writeUInt32LE(RATE, 24); pcm.writeUInt32LE(RATE * 2, 28); pcm.writeUInt16LE(2, 32); pcm.writeUInt16LE(16, 34); pcm.write('data', 36); pcm.writeUInt32LE(buf.length * 2, 40);
  const wav = path.join(work, name + '.wav'); writeFileSync(wav, pcm);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', wav, '-ac', '1', '-codec:a', 'libmp3lame', '-q:a', '4', path.join(out, name + '.mp3')]);
  console.log(`${name}.mp3  ${(buf.length / RATE).toFixed(1)} s`);
}

const work = mkdtempSync(path.join(os.tmpdir(), 'beermat-christmas-'));
mkdirSync(out, {recursive: true});
try {
  // Start of a round: a shake of sleigh bells, then "Deck the halls with boughs of holly" on the glockenspiel over
  // brass, ending on a bright C major chord.
  let b = buffer(5);
  shake(b, 0, .25, .3, 16);
  const deck = [['G5', 0, .45], ['F5', .45, .15], ['E5', .6, .3], ['D5', .9, .3], ['C5', 1.2, .3], ['D5', 1.5, .3], ['E5', 1.8, .3], ['C5', 2.1, .3],
    ['D5', 2.4, .15], ['E5', 2.55, .15], ['F5', 2.7, .15], ['D5', 2.85, .15], ['E5', 3, .45], ['D5', 3.45, .15], ['C5', 3.6, .3], ['B4', 3.9, .3], ['C5', 4.2, .6]]
    .map(([n, at, len]) => [n, at + .3, len]);
  deck.forEach(([n, at, len]) => tone(b, at, note(n), .02, {...glock, release: len + .4, level: .26}));
  for (const [chord, at, len] of [[['C4', 'E4', 'G4'], .3, 1.1], [['F3', 'A3', 'C4'], 1.5, .55], [['C4', 'E4', 'G4'], 2.1, .3], [['G3', 'B3', 'D4'], 2.4, .9], [['G3', 'B3', 'F4'], 3.6, .6], [['C3', 'G3', 'C4', 'E4'], 4.5, .5]])
    chord.forEach(n => tone(b, at, note(n), len, {...brass, level: .07}));
  shake(b, 4.5, .15, .22, 10);
  hall(b, .3); write('start_round', b);

  // A question opens: a jingle and two celesta notes, like a door with a bell.
  b = buffer(2.2); shake(b, 0, .1, .22, 8); tone(b, .12, note('G6'), .02, {...celesta, release: 1.2, level: .3}); tone(b, .32, note('C7'), .02, {...celesta, release: 1.5, level: .3});
  hall(b, .25); write('question_start', b);

  // While teams answer: Jingle Bells' chorus on a music box, plucked bass and soft sleigh bells on the beat, made to
  // loop (24 s: sixteen bars at 160 crotchets a minute).
  b = buffer(24);
  const q = .375, chorus = [
    ['E5', 1], ['E5', 1], ['E5', 2], ['E5', 1], ['E5', 1], ['E5', 2], ['E5', 1], ['G5', 1], ['C5', 1.5], ['D5', .5], ['E5', 4],
    ['F5', 1], ['F5', 1], ['F5', 1.5], ['F5', .5], ['F5', 1], ['E5', 1], ['E5', 1], ['E5', .5], ['E5', .5], ['E5', 1], ['D5', 1], ['D5', 1], ['E5', 1], ['D5', 2], ['G5', 2],
    ['E5', 1], ['E5', 1], ['E5', 2], ['E5', 1], ['E5', 1], ['E5', 2], ['E5', 1], ['G5', 1], ['C5', 1.5], ['D5', .5], ['E5', 4],
    ['F5', 1], ['F5', 1], ['F5', 1.5], ['F5', .5], ['F5', 1], ['E5', 1], ['E5', 1], ['E5', .5], ['E5', .5], ['G5', 1], ['G5', 1], ['F5', 1], ['D5', 1], ['C5', 4]];
  let beat = 0;
  for (const [n, len] of chorus) {tone(b, beat * q, note(n), .02, {...musicBox, release: Math.min(.9, len * q + .3), level: .24}); beat += len;}
  // The bass: one chord root per bar, on beats 1 and 3, with the fifth.
  const roots = ['C3', 'C3', 'C3', 'C3', 'F3', 'C3', 'D3', 'G2', 'C3', 'C3', 'C3', 'C3', 'F3', 'C3', 'G2', 'C3'];
  roots.forEach((r, bar) => {
    const fifth = note(r) * 1.5;
    tone(b, bar * 4 * q, note(r), .02, {...pizzicato, release: .5, level: .2}); tone(b, (bar * 4 + 2) * q, fifth, .02, {...pizzicato, release: .5, level: .16});
  });
  for (let i = 0; i < 64; i++) jingle(b, i * q + (i % 2 ? .01 : 0), i % 2 ? .05 : .08);
  write('question_music', b, {loop: true});

  // Time's up: the church bell strikes three.
  b = buffer(5.5); for (const at of [0, 1.2, 2.4]) tone(b, at, note('D3'), .01, {...bell, release: 3, level: .45}); hall(b, .3); write('time_up', b);

  // End of a round: brass plays a plagal cadence into C (F to C), with a glockenspiel run up and a last jingle.
  b = buffer(4);
  [[['F3', 'A3', 'C4', 'F4'], 0, .9], [['C3', 'G3', 'C4', 'E4', 'G4'], 1, 1.6]].forEach(([chord, at, len]) => chord.forEach(n => tone(b, at, note(n), len, {...brass, level: .09})));
  ['C5', 'E5', 'G5', 'C6', 'E6', 'G6'].forEach((n, i) => tone(b, 1 + i * .06, note(n), .02, {...glock, release: 1.2, level: .18}));
  shake(b, 1, .2, .18, 12);
  hall(b, .3); write('end_round', b);

  // Right answer: a glockenspiel sparkle up a major chord and a bright jingle.
  b = buffer(1.6);
  ['C6', 'E6', 'G6', 'C7'].forEach((n, i) => tone(b, i * .07, note(n), .02, {...glock, release: .9, level: .26}));
  shake(b, .22, .12, .2, 10);
  hall(b, .2); write('correct', b);

  // Wrong answer: two low brass notes falling a semitone and a half-hearted jingle.
  b = buffer(1.6); tone(b, 0, note('Eb3'), .35, {...brass, level: .3, release: .15}); tone(b, .45, note('D3'), .7, {...brass, level: .3, release: .3, vibrato: .01, rate: 4});
  for (let i = 0; i < 3; i++) jingle(b, .5 + i * .18, .07);
  hall(b, .2); write('incorrect', b);

  // Before a reveal: sleigh bells shaking faster and louder, a timpani hit and a glockenspiel chord (about 3 s).
  b = buffer(3.6);
  for (let t = 0; t < 2.4; t += .09 - t * .025) shake(b, t, .04, .06 + .18 * (t / 2.4), 3);
  timpani(b, 2.5, note('C2'), .6);
  for (const n of ['C5', 'E5', 'G5', 'C6']) tone(b, 2.5, note(n), .02, {...glock, release: 1, level: .14});
  for (const n of ['C3', 'G3', 'C4', 'E4']) tone(b, 2.5, note(n), .5, {...brass, level: .08, release: .5});
  hall(b, .25); write('drum_roll', b);
} finally {rmSync(work, {recursive: true, force: true});}
