import {existsSync} from 'node:fs';
import path from 'node:path';

export class QuizError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
export const requireValue = (condition, message, status = 400) => {
  if (!condition) throw new QuizError(message, status);
};
const text = (value, max, required = true) => typeof value === 'string' && value.length <= max && (!required || value.trim().length > 0);
const integer = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
export const normalise = value => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-GB');
export const matches = (value, answers) => answers.some(answer => normalise(value) === normalise(answer));
export const numberPattern = /^-?\d{1,15}(\.\d{1,6})?$/;
// Moments the TV can play a sound for; the quizmaster supplies the files (or a sound theme).
export const soundSlots = ['startRound', 'questionStart', 'timerMusic', 'countdown', 'timeUp', 'endRound', 'correct', 'wrong', 'reveal', 'bingoCall', 'bingo', 'applause'];
export const audioPath = media => typeof media === 'string' && mediaPattern.test(media) && /\.(mp3|ogg|wav)$/i.test(media);
export const spotifyPattern = /^spotify:track:[A-Za-z0-9]{22}$/;
// A Spotify track as a spotify:track: id or an open.spotify.com link (as "Share → Copy song link" gives), stored as the id.
export const spotifyTrack = value => {
  const match = typeof value === 'string' && /^(?:spotify:track:|https:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/)([A-Za-z0-9]{22})(?:[?#].*)?$/.exec(value.trim());
  return match ? `spotify:track:${match[1]}` : null;
};
export const mediaPattern = /^\/media\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(png|jpg|jpeg|webp|mp3|ogg|wav|mp4|webm)$/i;
const pictureExtensions = ['.png', '.jpg', '.jpeg', '.webp'], audioExtensions = ['.mp3', '.ogg', '.wav'], videoExtensions = ['.mp4', '.webm'];

// Question types. Keypad formats follow common pub-quiz handset conventions:
// letters (first letter of the answer), numbers, multiple choice and sequence.
export const types = ['text', 'choice', 'multi', 'letter', 'number', 'nearest', 'sequence', 'pinpoint', 'wordsnake', 'tiles', 'vote', 'buzzer', 'bingo', 'musicbingo', 'clips', 'picture', 'audio', 'sheet', 'clues', 'list', 'pairs', 'sort', 'links', 'survey', 'video'];
export const speedTypes = ['text', 'choice', 'multi', 'letter', 'number', 'sequence', 'pinpoint', 'wordsnake', 'tiles', 'picture', 'audio', 'video', 'bingo', 'musicbingo', 'clips'];
// Buzzer questions stay open until the quizmaster rules on them; the timer only limits buzzing.
// Formats the server marks right or wrong by itself: these can use Risk It and a fixed speed bonus.
// Two-button Multiple choice (pair): true or false, before or after. The stored values stay English; phones and TVs
// label the buttons in the quiz's language.
export const PAIRS = {trueFalse: ['True', 'False'], beforeAfter: ['Before', 'After']};
export const autoMarked = q => ['multi', 'sequence', 'pinpoint', 'wordsnake', 'tiles', 'list', 'pairs', 'sort', 'links', 'survey'].includes(q.type) || (['text', 'choice', 'letter', 'number', 'picture', 'audio', 'clues', 'video'].includes(q.type) && !!q.answer);
export const speedBonusOf = q => q.fastestFingers ? q.speedBonus || 0 : 0;
export const hostDriven = type => ['buzzer', 'bingo', 'musicbingo', 'clips'].includes(type);
export const isBingo = type => type === 'bingo' || type === 'musicbingo';

// A clip is an uploaded audio file, or a Spotify track played from a start time (for clipSeconds, or its own seconds).
function clipList(clips, mediaDir) {
  return clips.map(c => {
    requireValue(c && typeof c === 'object', 'Invalid clip');
    const spotify = c.spotify && spotifyTrack(c.spotify);
    if (c.spotify) {
      requireValue(spotify && integer(c.start ?? 0, 0, 3600), 'Spotify clips need a track and a start time of 0–3,600 seconds');
      requireValue(c.seconds === undefined || integer(c.seconds, 3, 60), 'A clip plays for 3–60 seconds');
    } else requireValue(typeof c.media === 'string' && mediaPattern.test(c.media) && audioExtensions.includes(path.extname(c.media).toLowerCase()) && existsSync(path.join(mediaDir, path.basename(c.media))), 'Each clip needs an uploaded audio file or a Spotify track');
    requireValue(c.label === undefined || text(c.label, 100, false), 'Clip names must be up to 100 characters');
    return c.spotify ? {spotify, start: c.start ?? 0, ...(c.seconds !== undefined && {seconds: c.seconds}), label: c.label?.trim() || ''} : {media: c.media, label: c.label?.trim() || ''};
  });
}

export function validateQuestion(q, mediaDir) {
  // A wager's points are its most stake, so they can be left out.
  if (q?.wager && q.points === undefined) q = {...q, points: Math.min(100, Number(q.wager) || 0)};
  // A survey's points are its top answer's, so they can be left out.
  if (q?.type === 'survey' && q.points === undefined && Array.isArray(q.survey)) q = {...q, points: Math.min(100, Math.max(0, ...q.survey.map(s => Number(s?.[1]) || 0)))};
  requireValue(q && typeof q === 'object', 'Question required');
  requireValue(text(q.text, 1000), 'Question text must be 1–1,000 characters');
  requireValue(types.includes(q.type), 'Unknown question type');
  requireValue(integer(q.seconds, 5, 7200), 'Duration must be 5–7,200 seconds');
  // A full bingo game's points come from its stage points, so `points` may be left out.
  if (q.mode === 'progressive' && isBingo(q.type) && q.points === undefined) q = {...q, points: Array.isArray(q.stagePoints) ? q.stagePoints[2] : 3};
  requireValue(integer(q.points, 0, 100), 'Points must be a whole number from 0 to 100');
  requireValue(q.answer === undefined || text(q.answer, 300, false), 'Invalid correct answer');
  requireValue(q.answerNote === undefined || text(q.answerNote, 300, false), 'Answer note must be up to 300 characters');
  const aliases = q.aliases ?? [];
  requireValue(Array.isArray(aliases) && aliases.length <= 20 && aliases.every(a => text(a, 300)), 'Invalid alternative answers');
  const result = {text: q.text.trim(), type: q.type, seconds: q.seconds, points: q.points,
    answer: q.answer?.trim() || '', answerNote: q.answerNote?.trim() || '', aliases: [], options: [], items: [], itemAnswers: [], media: null,
    speedBonus: q.speedBonus ?? 0, round: typeof q.round === 'string' ? q.round.slice(0, 100) : ''};
  requireValue(integer(result.speedBonus, 0, 100) && (speedTypes.includes(q.type) || result.speedBonus === 0), 'Speed bonus must be 0–100 (zero for this format)');
  // Fastest fingers first: without it, answering quickly earns nothing extra (the bonus value is kept but unused).
  result.fastestFingers = q.fastestFingers === true;
  // Speed bonus: sliding (fades over the time allowed) or fixed (only the fastest correct answers get it).
  result.bonusMode = q.bonusMode ?? 'sliding'; result.bonusPlaces = q.bonusPlaces ?? 1;
  requireValue(['sliding', 'fixed'].includes(result.bonusMode), 'Speed bonus must be sliding or fixed');
  requireValue(integer(result.bonusPlaces, 1, 50), 'Fastest answers given the fixed bonus must be 1–50');
  // Risk It: a wrong answer loses the question's points.
  result.evil = q.evil === true;
  // Phones never show the question's text (the quizmaster reads it out): for wording that would give the answer away.
  result.hideText = q.hideText === true;
  // Asked on the fly: the quizmaster reads out a question that isn't saved and sets its answer after answers close.
  if (q.onTheFly === true) result.onTheFly = true;
  if (['text', 'picture', 'audio', 'clues', 'video'].includes(q.type)) result.aliases = aliases;
  // List answers: teams fill up to `slots` boxes; each box matching an accepted answer not already used scores the
  // points. An accepted answer may give alternatives: "UK | United Kingdom".
  if (q.type === 'list') {
    requireValue(Array.isArray(q.accepted) && q.accepted.length >= 2 && q.accepted.length <= 50 && q.accepted.every(a => text(a, 200)), 'Give 2–50 accepted answers');
    result.accepted = q.accepted.map(a => a.trim()); result.slots = q.slots ?? Math.min(result.accepted.length, 10);
    requireValue(integer(result.slots, 1, Math.min(20, result.accepted.length)), `Boxes for teams: 1–${Math.min(20, result.accepted.length)}`);
  }
  // Survey: the answers people gave, each worth its points (alternatives with |); a team's answer scores the points of
  // the one it matches. The question's points are the most any answer scores.
  if (q.type === 'survey') {
    requireValue(Array.isArray(q.survey) && q.survey.length >= 2 && q.survey.length <= 12 && q.survey.every(s => Array.isArray(s) && s.length === 2 && text(s[0], 120) && integer(s[1], 0, 100)), 'Give 2–12 survey answers, each with its points (0–100)');
    result.survey = q.survey.map(([a, p]) => [a.trim(), p]).sort((a, b) => b[1] - a[1]);
    result.points = result.survey[0][1];
    requireValue(result.points > 0, 'The top survey answer needs some points');
  }
  // Link groups: 2–4 groups of 2–5 items, each with its link (alternatives with |). Teams sort the items, shown
  // shuffled, into groups and name each link: points for each group found, linkPoints for each link named.
  if (q.type === 'links') {
    requireValue(Array.isArray(q.linkGroups) && q.linkGroups.length >= 2 && q.linkGroups.length <= 4, 'Give 2–4 groups');
    result.linkGroups = q.linkGroups.map(g => {
      requireValue(g && text(g.link, 120) && Array.isArray(g.items) && g.items.length >= 2 && g.items.length <= 5 && g.items.every(i => text(i, 80)), 'Each group needs a link and 2–5 items');
      return {link: g.link.trim(), items: g.items.map(i => i.trim())};
    });
    const all = result.linkGroups.flatMap(g => g.items.map(i => i.toLowerCase()));
    requireValue(new Set(all).size === all.length && all.length <= 16, 'Every item must be different (16 at most)');
    result.linkPoints = q.linkPoints ?? result.points;
    requireValue(integer(result.linkPoints, 0, 100), 'Points for each link must be 0–100');
  }
  // Sorting into categories: each item belongs to one of 2–5 categories (in the order they first appear); a point for
  // each item put in the right one.
  if (q.type === 'sort') {
    requireValue(Array.isArray(q.sorting) && q.sorting.length >= 2 && q.sorting.length <= 16 && q.sorting.every(p => Array.isArray(p) && p.length === 2 && p.every(v => text(v, 120))), 'Give 2–16 items, each with its category');
    result.sorting = q.sorting.map(p => p.map(v => v.trim()));
    result.categories = [...new Set(result.sorting.map(p => p[1]))];
    requireValue(result.categories.length >= 2 && result.categories.length <= 5, 'Sort into 2–5 groups');
    requireValue(new Set(result.sorting.map(p => p[0].toLowerCase())).size === result.sorting.length, 'Each item must be different');
  }
  // Matching pairs: each left item has one right item; teams match them (the right ones shuffled), a point a pair.
  if (q.type === 'pairs') {
    requireValue(Array.isArray(q.pairs) && q.pairs.length >= 2 && q.pairs.length <= 8 && q.pairs.every(p => Array.isArray(p) && p.length === 2 && p.every(v => text(v, 120))), 'Give 2–8 pairs, each a left and a right');
    result.pairs = q.pairs.map(p => p.map(v => v.trim()));
    requireValue(new Set(result.pairs.map(p => p[1].toLowerCase())).size === result.pairs.length && new Set(result.pairs.map(p => p[0].toLowerCase())).size === result.pairs.length, 'Each side of the pairs must be different');
  }
  // Progressive clues: one more every clueSeconds; an answer on the first clue scores the points, each later one less.
  if (q.type === 'clues') {
    requireValue(Array.isArray(q.clues) && q.clues.length >= 2 && q.clues.length <= 8 && q.clues.every(c => text(c, 200)), 'Give 2–8 clues');
    result.clues = q.clues.map(c => c.trim()); result.clueSeconds = q.clueSeconds ?? 10;
    requireValue(integer(result.clueSeconds, 5, 120), 'Seconds between clues must be 5–120');
    requireValue(result.answer, 'Progressive clues need the answer');
    requireValue(result.seconds >= result.clueSeconds * (result.clues.length - 1) + 5, `Give teams at least ${result.clueSeconds * (result.clues.length - 1) + 5} seconds, so every clue shows`);
  }
  if (q.type === 'choice' && q.pair) {
    requireValue(Object.hasOwn(PAIRS, q.pair), 'Buttons must be true or false, or before or after');
    q = {...q, options: PAIRS[q.pair], fiftyFifty: false}; result.pair = q.pair;
    if (result.answer) result.answer = PAIRS[q.pair].find(o => o.toLowerCase() === result.answer.toLowerCase()) ?? result.answer;
  }
  if (q.type === 'choice' || q.type === 'vote' || q.type === 'multi') {
    requireValue(Array.isArray(q.options) && q.options.length >= 2 && q.options.length <= 8 && q.options.every(o => text(o, 200)) && new Set(q.options).size === q.options.length, 'Supply 2–8 distinct choices');
    result.options = q.options.map(o => o.trim());
    if (q.type === 'vote') result.answer = '';
    else if (q.type === 'multi') {
      requireValue(Array.isArray(q.correct) && q.correct.length >= 1 && q.correct.every(c => result.options.includes(c)) && new Set(q.correct).size === q.correct.length, 'Tick at least one correct choice');
      result.correct = result.options.filter(o => q.correct.includes(o)); result.answer = result.correct.join(', ');
      // Wipeout: a single wrong tick scores nothing at all.
      result.wipeout = q.wipeout === true;
    }
    else requireValue(!result.answer || result.options.includes(result.answer), 'Correct answer must match a choice');
    // 50/50: a team can take away half the wrong choices; a right answer then scores fiftyPoints.
    if (q.type === 'choice') {
      result.fiftyFifty = q.fiftyFifty === true; result.fiftyPoints = q.fiftyPoints ?? 0;
      requireValue(integer(result.fiftyPoints, 0, 100), '50/50 points must be 0–100');
      requireValue(!result.fiftyFifty || (result.options.length >= 3 && result.answer), 'A 50/50 needs three or more choices and the right one set');
    }
  }
  if (q.type === 'letter') {
    requireValue(/^[a-z]?$/i.test(result.answer), 'Letter answer must be a single letter A–Z');
    result.answer = result.answer.toUpperCase();
  }
  if (q.type === 'number' || q.type === 'nearest') {
    requireValue(q.type === 'number' && !result.answer || numberPattern.test(result.answer), 'Correct answer must be a number');
  }
  // Number: answers within ± tolerance count (tolerancePercent: that percentage of the answer).
  if (q.type === 'number' && q.tolerance) {
    requireValue(typeof q.tolerance === 'number' && q.tolerance > 0 && q.tolerance <= 1e9, 'Tolerance must be a number above 0');
    result.tolerance = q.tolerance; if (q.tolerancePercent === true) result.tolerancePercent = true;
  }
  // Nearest wins, closest without going over: answers above the answer score nothing.
  if (q.type === 'nearest' && q.notOver === true) result.notOver = true;
  if (q.type === 'nearest') {
    result.places = q.places ?? 1;
    requireValue(integer(result.places, 1, 20), 'Places scored must be 1–20');
    // A tie-breaker scores nothing: it only orders teams level on points, closest first.
    result.tieBreaker = q.tieBreaker === true;
    if (result.tieBreaker) result.points = 0;
  }
  if (q.type === 'sequence') {
    requireValue(Array.isArray(q.items) && q.items.length >= 2 && q.items.length <= 8 && q.items.every(i => text(i, 200)) && new Set(q.items).size === q.items.length, 'Supply 2–8 distinct items in their correct order');
    result.items = q.items.map(i => i.trim());
    result.answer = '';
    // Ordering audio clips (songs by release year, say): a clip for each item, in the same order, which the desk plays
    // in the order phones see the items (never the right one).
    if (Array.isArray(q.clips) && q.clips.length) {
      requireValue(q.clips.length === result.items.length, 'Give a clip for each item, in the same order');
      result.clips = clipList(q.clips, mediaDir); result.clipSeconds = q.clipSeconds ?? 15;
      requireValue(integer(result.clipSeconds, 3, 60), 'Each clip plays for 3–60 seconds');
    }
  }
  if (q.type === 'pinpoint') {
    const fraction = v => typeof v === 'number' && v >= 0 && v <= 1, area = t => {
      requireValue(t && fraction(t.x) && fraction(t.y) && typeof t.r === 'number' && t.r >= 0.01 && t.r <= 0.5, 'Click the picture to set the target area');
      requireValue(t.aspect === undefined || (typeof t.aspect === 'number' && t.aspect >= 0.1 && t.aspect <= 10), 'Invalid picture shape');
      return {x: t.x, y: t.y, r: t.r, aspect: t.aspect ?? 1};
    };
    // Several places to find (targets): a tap for each, and the question's points for each found. The first is also
    // its target, for screens that only know one.
    if (Array.isArray(q.targets) && q.targets.length) {
      requireValue(q.targets.length >= 2 && q.targets.length <= 10, 'Place 2–10 targets');
      requireValue(q.goWide !== true, 'A second guess is for a single target');
      result.targets = q.targets.map(area); result.target = result.targets[0];
    } else result.target = area(q.target);
  }
  if (q.type === 'wordsnake') {
    result.answer = result.answer.toUpperCase().replace(/[^A-Z]/g, '');
    requireValue(result.answer.length >= 3 && result.answer.length <= 20, 'Word trail answers need 3–20 letters (A–Z)');
  }
  if (q.type === 'wordsnake' || q.type === 'pinpoint') {
    result.goWide = q.goWide === true; result.goWidePoints = q.goWidePoints ?? 0;
    requireValue(integer(result.goWidePoints, 0, 100), 'Hint or second-guess points must be 0–100');
  }
  if (q.type === 'tiles') {
    const letters = result.answer.toUpperCase().replace(/[^A-Z ]/g, '').replace(/\s+/g, ' ').trim();
    requireValue(letters.replace(/ /g, '').length >= 4 && letters.length <= 40, 'Tile answers need 4–40 letters');
    result.tiles = splitTiles(letters.replace(/ /g, '')); result.wordLengths = letters.split(' ').map(w => w.length);
  }
  if (q.type === 'clips') {
    requireValue(Array.isArray(q.clips) && q.clips.length >= 2 && q.clips.length <= 30, 'Add 2–30 audio clips');
    result.clips = clipList(q.clips, mediaDir);
    result.clipSeconds = q.clipSeconds ?? 15;
    requireValue(integer(result.clipSeconds, 3, 60), 'Each clip plays for 3–60 seconds');
    result.targetClip = q.targetClip;
    requireValue(integer(q.targetClip, 0, result.clips.length - 1), 'Pick which clip teams should tap for');
  }
  if (q.type === 'musicbingo') {
    requireValue(Array.isArray(q.songs) && q.songs.length >= 15 && q.songs.length <= 300, 'Music bingo needs 15–300 songs');
    result.songs = q.songs.map(song => {
      requireValue(song && text(song.title, 100), 'Every song needs a title of up to 100 characters');
      const media = song.media || null, spotify = song.spotify ? spotifyTrack(song.spotify) : null;
      requireValue(!media || (typeof media === 'string' && mediaPattern.test(media) && audioExtensions.includes(path.extname(media).toLowerCase()) && existsSync(path.join(mediaDir, path.basename(media)))), 'Song audio must be an uploaded MP3, Ogg or WAV');
      requireValue(!song.spotify || spotify, 'Invalid Spotify track — use a spotify:track: id or an open.spotify.com/track/ link');
      requireValue(!(media && spotify), 'A song plays either an uploaded file or Spotify, not both');
      // A song can have its own start point and play time, instead of the game's.
      requireValue(song.start === undefined || integer(song.start, 0, 3600), 'A song\'s start time must be 0–3,600 seconds');
      requireValue(song.seconds === undefined || integer(song.seconds, 3, 600), 'A song plays for 3–600 seconds');
      return {title: song.title.trim(), media, ...(spotify ? {spotify} : {}), ...(song.start !== undefined && {start: song.start}), ...(song.seconds !== undefined && {seconds: song.seconds})};
    });
    // Each song starts this far in (e.g. at the chorus) and plays for songSeconds (0 = the whole song);
    // with autoNext the desk then plays the next song by itself.
    result.startAt = q.startAt ?? 0; result.songSeconds = q.songSeconds ?? 0; result.autoNext = q.autoNext === true;
    requireValue(integer(result.startAt, 0, 600), 'Song start time must be 0–600 seconds');
    requireValue(result.songSeconds === 0 || integer(result.songSeconds, 3, 600), 'Play each song for 3–600 seconds, or 0 for the whole song');
    requireValue(!result.autoNext || result.songSeconds > 0 || result.songs.every(s => s.seconds), 'Set how long each song plays to move on automatically');
    requireValue(new Set(result.songs.map(s => s.title.toLowerCase())).size === result.songs.length, 'Song titles must all be different');
    result.revealNow = q.revealNow === true;
    // The reaction table: a team dabbing the song now playing on its ticket logs how quickly it knew it; the quickest
    // team on each song scores reactionPoints.
    result.reactions = q.reactions === true; result.reactionPoints = q.reactionPoints ?? 0;
    requireValue(integer(result.reactionPoints, 0, 10), 'Reaction points must be 0–10');
  }
  if (isBingo(q.type)) {
    result.mode = q.mode ?? 'line';
    requireValue(['progressive', 'line', 'twoLines', 'fullHouse'].includes(result.mode), 'Bingo needs a full game, one line, two lines or full house');
    // Full game: points for the line, two lines and full house (the question's points are the full house's).
    if (result.mode === 'progressive') {
      result.stagePoints = q.stagePoints ?? [Math.max(1, Math.round(q.points / 3)), Math.max(1, Math.round(q.points * 2 / 3)), q.points];
      requireValue(Array.isArray(result.stagePoints) && result.stagePoints.length === 3 && result.stagePoints.every(p => integer(p, 0, 100)), 'Set points for the line, two lines and full house (0–100 each)');
      result.points = result.stagePoints[2];
    }
    // Numbers (or songs) called each time the quizmaster calls: more than one makes a shorter game.
    result.perCall = q.perCall ?? 1;
    requireValue(integer(result.perCall, 1, 3) && (q.type === 'bingo' || result.perCall === 1), 'Call 1–3 numbers at a time (music bingo plays one song at a time)');
    // Speed bingo: only numbers on a team's ticket are called, so lines come sooner.
    result.speed = q.type === 'bingo' && q.speed === true;
  }
  if (q.type === 'buzzer') {
    result.variation = q.variation ?? 'classic';
    requireValue(['classic', 'advanced'].includes(result.variation), 'Buzzer variation must be classic or advanced');
    for (const [field, fallback, max] of [['penalty', 0, 100], ['passPenalty', 0, 100], ['agreePoints', 0, 100], ['agreeSeconds', 10, 60]]) {
      result[field] = q[field] ?? fallback;
      requireValue(integer(result[field], field === 'agreeSeconds' ? 5 : 0, max), `Invalid ${field}`);
    }
  }
  if (q.media !== undefined && q.media !== null && q.media !== '') {
    requireValue(typeof q.media === 'string' && mediaPattern.test(q.media) && existsSync(path.join(mediaDir, path.basename(q.media))), 'Upload or select an existing media file');
    const extension = path.extname(q.media).toLowerCase();
    // A video only for a video question (it plays on the TV; phones say to watch it), and only a video there.
    requireValue(q.type === 'picture' ? pictureExtensions.includes(extension) : q.type === 'audio' ? audioExtensions.includes(extension) : q.type === 'video' ? videoExtensions.includes(extension) : !videoExtensions.includes(extension), 'Media format does not match question type');
    result.media = q.media;
  }
  // An audio question (or a sheet, e.g. "artist" and "title" for one song) can play a Spotify track instead of a
  // file: the desk plays it from `start` for `seconds`.
  if (['audio', 'sheet'].includes(q.type) && q.clip !== undefined && q.clip !== null) {
    const c = q.clip, spotify = c && spotifyTrack(c.spotify);
    requireValue(spotify && integer(c.start ?? 0, 0, 3600) && integer(c.seconds ?? 30, 3, 600), 'A Spotify clip needs a track, a start time of 0–3,600 seconds and a play time of 3–600 seconds');
    requireValue(!result.media, 'An audio question plays either a file or Spotify, not both');
    result.clip = {spotify, start: c.start ?? 0, seconds: c.seconds ?? 30};
  }
  requireValue(!['picture', 'audio', 'pinpoint', 'video'].includes(q.type) || result.media || result.clip, 'Upload or select an existing media file');
  // A picture can start hidden and show itself over the question's time: blurred, or under twelve tiles.
  if (q.reveal !== undefined && q.reveal !== null && q.reveal !== '') {
    requireValue(['blur', 'tiles'].includes(q.reveal), 'A picture reveal is blur or tiles');
    requireValue(result.media && pictureExtensions.includes(path.extname(result.media).toLowerCase()) && q.type !== 'pinpoint', 'Only a picture can be revealed bit by bit');
    result.reveal = q.reveal;
    // revealSeconds: the picture shows itself over its first N seconds, then stays whole for the rest; a sliding speed
    // bonus is earned only while it's still uncovering.
    if (q.revealSeconds) {
      requireValue(integer(q.revealSeconds, 3, 7200) && q.revealSeconds <= q.seconds, 'Reveal the picture over 3 seconds up to the question\'s time');
      result.revealSeconds = q.revealSeconds;
    }
  }
  requireValue(!q.revealSeconds || result.reveal, 'A reveal time needs a picture reveal (blur or tiles)');
  requireValue(q.type !== 'pinpoint' || pictureExtensions.includes(path.extname(result.media).toLowerCase()), 'Pinpoint needs a picture');
  if (q.type === 'sheet') {
    requireValue(Array.isArray(q.items) && q.items.length >= 1 && q.items.length <= 50 && q.items.every(i => text(i, 500)), 'Supply 1–50 sheet questions');
    result.items = q.items;
    const answers = q.itemAnswers ?? q.items.map(() => '');
    requireValue(Array.isArray(answers) && answers.length === q.items.length && answers.every(a => text(a, 300, false)), 'Sheet answers must match its questions');
    result.itemAnswers = answers.map(a => a.trim());
    // Other accepted answers for each item, as `aliases` are for a typed answer.
    const itemAliases = q.itemAliases ?? q.items.map(() => []);
    requireValue(Array.isArray(itemAliases) && itemAliases.length === q.items.length && itemAliases.every(list => Array.isArray(list) && list.length <= 20 && list.every(a => text(a, 300))), 'Sheet alternative answers must match its questions (up to 20 each)');
    result.itemAliases = itemAliases.map(list => list.map(a => a.trim()));
    // How the parts score: a point for each (the default), the question's points shared between them, or the
    // question's points only when every part is right.
    result.partScoring = q.partScoring ?? 'each';
    requireValue(['each', 'split', 'all'].includes(result.partScoring), 'Part scoring must be each, split or all');
    // Missing keys are left for the host to mark.
    if (result.partScoring === 'each') result.points = q.items.length;
  }
  requireValue(!result.evil || autoMarked(result), 'Risk It needs a format with a correct answer set, so wrong answers can be spotted');
  // Wager: each team stakes 0 to wager points with its answer; right wins the stake, anything else loses it. The
  // question's points are its most. Not with Risk It, a speed bonus or a 50/50 (the stake is the whole score).
  if (q.wager) {
    requireValue(integer(q.wager, 1, 100), 'The most a team can stake is 1–100 points');
    requireValue(autoMarked(result), 'A wager needs a format with a correct answer set');
    requireValue(!result.evil && !result.fastestFingers && !result.fiftyFifty && !result.tieBreaker, 'A wager is the whole score: no Risk It, speed bonus or 50/50 with it');
    result.wager = q.wager; result.points = q.wager;
  }
  requireValue(result.bonusMode === 'sliding' || autoMarked(result), 'A fixed speed bonus needs a format with a correct answer set');
  return result;
}

// A sheet's points from its per-item marks (1 right, 0 wrong, null not marked yet).
export function sheetPoints(marks, q) {
  const right = marks.filter(m => m === 1).length;
  if (q.partScoring === 'split') return Math.round(q.points * right / marks.length * 100) / 100;
  if (q.partScoring === 'all') return right === marks.length ? q.points : 0;
  return right;
}

// Parses and checks a submitted value. Drafts (final=false) may be incomplete.
export function answerValue(value, q, final = true) {
  if (q.type === 'sheet') {
    requireValue(Array.isArray(value) && value.length === q.items.length && value.every(x => typeof x === 'string' && x.length <= 300), 'Answer sheet must contain one answer per question');
    return JSON.stringify(value.map(x => x.trim()));
  }
  if (q.type === 'sequence') {
    requireValue(Array.isArray(value) && value.every(i => integer(i, 0, q.items.length - 1)) && new Set(value).size === value.length, 'Invalid sequence');
    requireValue(!final || value.length === q.items.length, 'Place every item in order');
    return JSON.stringify(value);
  }
  if (q.type === 'multi') {
    requireValue(Array.isArray(value) && value.every(v => q.options.includes(v)) && new Set(value).size === value.length && (!final || value.length), 'Tick at least one choice');
    return JSON.stringify(q.options.filter(o => value.includes(o)));
  }
  if (q.type === 'wordsnake' || q.type === 'tiles') {
    const max = q.type === 'tiles' ? q.tiles.length : 25;
    requireValue(Array.isArray(value) && value.every(i => integer(i, 0, max - 1)) && new Set(value).size === value.length, q.type === 'tiles' ? 'Invalid tiles' : 'Invalid letters');
    requireValue(!final || value.length, q.type === 'tiles' ? 'Place the tiles first' : 'Trace the word first');
    return JSON.stringify(value);
  }
  if (q.type === 'links') {
    // {items: {item: group number as text, or ''}, links: [what links group 1, 2…]}, kept in the quiz's own item order.
    const items = q.linkGroups.flatMap(g => g.items), labels = q.linkGroups.map((_, i) => String(i + 1));
    requireValue(value && typeof value === 'object' && !Array.isArray(value) && value.items && typeof value.items === 'object' && Array.isArray(value.links), 'Sort the items into groups');
    requireValue(Object.entries(value.items).every(([k, v]) => items.includes(k) && (v === '' || labels.includes(v))), 'Sort the items into groups');
    requireValue(value.links.length <= labels.length && value.links.every(l => typeof l === 'string' && l.length <= 120), 'Name each link');
    return JSON.stringify({items: items.map(i => value.items[i] || ''), links: labels.map((_, i) => (value.links[i] || '').trim())});
  }
  if (q.type === 'sort') {
    requireValue(Array.isArray(value) && value.length === q.sorting.length && value.every(v => v === '' || q.categories.includes(v)), 'Sort each item');
    return JSON.stringify(value);
  }
  if (q.type === 'pairs') {
    const rights = q.pairs.map(p => p[1]);
    requireValue(Array.isArray(value) && value.length === q.pairs.length && value.every(v => v === '' || rights.includes(v)), 'Match each item');
    return JSON.stringify(value);
  }
  if (q.type === 'list') {
    requireValue(Array.isArray(value) && value.length <= q.slots && value.every(v => typeof v === 'string' && v.length <= 300), 'One answer per box');
    return JSON.stringify(value.map(v => v.trim()));
  }
  if (q.type === 'pinpoint') {
    const point = p => Array.isArray(p) && p.length === 2 && p.every(v => typeof v === 'number' && v >= 0 && v <= 1);
    requireValue(Array.isArray(value) && value.length <= (q.targets?.length || (q.goWide ? 2 : 1)) && value.every(point) && (!final || value.length), 'Tap the picture');
    return JSON.stringify(value.map(p => p.map(v => Math.round(v * 10000) / 10000)));
  }
  requireValue(!['buzzer', 'bingo', 'musicbingo', 'clips'].includes(q.type), 'Use the buttons for this question');
  requireValue(typeof value === 'string' && value.length <= 300 && (!final || value.trim()), 'Answer must contain 1–300 characters');
  if (!final && value === '') return '';
  // Six fixed buttons (fixedSix): a letter past the last option is a wrong answer, stored as #E, #F.
  if (q.type === 'choice' && q.fixedSix && /^#[A-F]$/.test(value) && 'ABCDEF'.indexOf(value[1]) >= q.options.length) return value;
  if (q.type === 'choice' || q.type === 'vote') requireValue(q.options.includes(value), 'Select a valid choice');
  if (q.type === 'letter') requireValue(/^[a-z]$/i.test(value.trim()), 'Choose a single letter');
  if (q.type === 'number' || q.type === 'nearest') requireValue(numberPattern.test(value.trim()), 'Enter a number');
  return q.type === 'letter' ? value.trim().toUpperCase() : value.trim();
}

// Progressive clues: points for a right answer when `shown` clues were showing (all of them on the first, one share
// less with each clue after it, at least 1).
export const cluePoints = (q, shown) => Math.max(1, Math.round(q.points * (q.clues.length - shown + 1) / q.clues.length));

// How far from a Number question's answer still counts.
export const tolerance = q => !q.tolerance ? 0 : q.tolerancePercent ? Math.abs(Number(q.answer)) * q.tolerance / 100 : q.tolerance;

// Whether a single answer is correct, or null when only the quizmaster (or a ranking) can decide.
export function isCorrect(value, q) {
  if (q.type === 'sequence') return JSON.stringify(JSON.parse(value)) === JSON.stringify(q.items.map((_, i) => i));
  if (q.type === 'multi') return JSON.parse(value).join('\n') === q.correct.join('\n');
  if (q.type === 'list') return listFound(JSON.parse(value), q) === q.slots;
  if (q.type === 'pairs') return pairsMatched(JSON.parse(value), q) === q.pairs.length;
  if (q.type === 'sort') return itemsSorted(JSON.parse(value), q) === q.sorting.length;
  if (q.type === 'survey') return surveyPoints(value, q) > 0;
  if (q.type === 'links') {const r = linksFound(JSON.parse(value), q); return r.groups === q.linkGroups.length && r.named === q.linkGroups.length;}
  if (q.type === 'pinpoint') return q.targets ? targetsFound(JSON.parse(value), q.targets) === q.targets.length : hits(JSON.parse(value)[0], q.target);
  if (q.type === 'wordsnake') {const {path} = JSON.parse(value); return validSnake(path, q.snake) && path.map(i => q.snake.grid[i]).join('') === q.answer;}
  if (q.type === 'tiles') return JSON.parse(value).map(i => q.pieces[i]).join('') === q.tiles.join('');
  if (['vote', 'nearest', 'buzzer', 'bingo', 'musicbingo', 'clips', 'sheet'].includes(q.type) || !q.answer) return null;
  if (q.type === 'number') return Math.abs(Number(value) - Number(q.answer)) <= tolerance(q) + 1e-9;
  if (q.type === 'choice' || q.type === 'letter') return value === q.answer;
  return matches(value, [q.answer, ...(q.aliases || [])]);
}

// Pinpoint coordinates are fractions of the picture; the target circle's radius is a fraction of its width.
// aspect is the picture's height / width, which turns vertical fractions into width units.
export const hits = (point, target) => !!point && Math.hypot(point[0] - target.x, (point[1] - target.y) * (target.aspect || 1)) <= target.r;

// Points before any speed bonus. Multi-tap: right picks minus wrong picks, as a share of the points.
// Pinpoint: full points for the first tap, go-wide points if only the second tap lands.
export function basePoints(value, q) {
  if (q.type === 'multi') {
    const picks = JSON.parse(value), right = picks.filter(p => q.correct.includes(p)).length;
    if (q.wipeout && right < picks.length) return 0;
    return Math.max(0, Math.round(q.points * (right - (picks.length - right)) / q.correct.length));
  }
  if (q.type === 'wordsnake') return isCorrect(value, q) ? JSON.parse(value).wide ? q.goWidePoints : q.points : 0;
  if (q.type === 'list') return listFound(JSON.parse(value), q) * q.points;
  if (q.type === 'pairs') return pairsMatched(JSON.parse(value), q) * q.points;
  if (q.type === 'sort') return itemsSorted(JSON.parse(value), q) * q.points;
  if (q.type === 'survey') return surveyPoints(value, q);
  if (q.type === 'links') {const r = linksFound(JSON.parse(value), q); return r.groups * q.points + r.named * q.linkPoints;}
  if (q.type === 'pinpoint' && q.targets) return targetsFound(JSON.parse(value), q.targets) * q.points;
  if (q.type === 'pinpoint') {
    const [first, second] = JSON.parse(value);
    return hits(first, q.target) ? q.points : hits(second, q.target) ? q.goWidePoints : 0;
  }
  return isCorrect(value, q) ? q.points : 0;
}

// Survey: the points of the survey answer a team's answer matches (0 if none).
export const surveyPoints = (value, q) => q.survey.find(([a]) => matches(value, alternatives(a)))?.[1] ?? 0;

// Link groups: how many groups a team put together exactly (no item missing, none extra), and how many of those it
// named (its link for that group matching the link or an alternative).
export function linksFound(value, q) {
  let at = 0, groups = 0, named = 0;
  for (const g of q.linkGroups) {
    const mine = value.items.slice(at, at + g.items.length), label = mine[0]; at += g.items.length;
    if (!label || mine.some(l => l !== label) || value.items.filter(l => l === label).length !== g.items.length) continue;
    groups++;
    if (matches(value.links[Number(label) - 1] || '', alternatives(g.link))) named++;
  }
  return {groups, named};
}

// Sorting into categories: how many items went in their own category.
export const itemsSorted = (values, q) => q.sorting.filter((p, i) => values[i] === p[1]).length;

// Matching pairs: how many left items were given their own right one.
export const pairsMatched = (values, q) => q.pairs.filter((p, i) => values[i] === p[1]).length;

// List answers: how many boxes match an accepted answer, each accepted answer counting once.
export const alternatives = accepted => accepted.split('|').map(a => a.trim()).filter(Boolean);
export function listFound(values, q) {
  const used = new Set();
  return values.filter(v => {const i = q.accepted.findIndex((a, k) => !used.has(k) && v.trim() && matches(v, alternatives(a))); if (i < 0) return false; used.add(i); return true;}).length;
}

// Several places to find: how many targets the taps found, each tap counting for one target at most.
export function targetsFound(taps, targets) {
  const used = new Set();
  return targets.filter(t => {const i = taps.findIndex((p, k) => !used.has(k) && hits(p, t)); if (i < 0) return false; used.add(i); return true;}).length;
}

// Letter tiles: the answer's letters cut into at most seven pieces, longest first.
export function splitTiles(letters) {
  const count = Math.min(7, letters.length), base = Math.floor(letters.length / count), extra = letters.length % count, tiles = [];
  for (let i = 0, at = 0; i < count; i++) {const size = base + (i < extra ? 1 : 0); tiles.push(letters.slice(at, at + size)); at += size;}
  return tiles;
}
// Tiles are shown shuffled (chosen when the question opens); the stored order is the answer.
export function shuffleTiles(tiles, random = Math.random) {
  const pieces = [...tiles];
  for (let i = pieces.length - 1; i > 0; i--) {const j = Math.floor(random() * (i + 1)); [pieces[i], pieces[j]] = [pieces[j], pieces[i]];}
  return pieces.join('') === tiles.join('') ? [...pieces.slice(1), pieces[0]] : pieces;
}
// Word trail: the answer runs through the grid one neighbouring square at a time (diagonals allowed);
// every other square holds a decoy letter.
const neighbours = (i, size) => {
  const r = Math.floor(i / size), c = i % size, out = [];
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if ((dr || dc) && r + dr >= 0 && r + dr < size && c + dc >= 0 && c + dc < size) out.push((r + dr) * size + c + dc);
  return out;
};
export function snakeGrid(word, random = Math.random) {
  const size = word.length <= 9 ? 4 : 5, cells = size * size;
  const shuffle = list => {for (let i = list.length - 1; i > 0; i--) {const j = Math.floor(random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]];} return list;};
  const walk = path => {
    if (path.length === word.length) return path;
    for (const next of shuffle(neighbours(path.at(-1), size).filter(n => !path.includes(n)))) {const found = walk([...path, next]); if (found) return found;}
    return null;
  };
  let path = null;
  for (const start of shuffle(Array.from({length: cells}, (_, i) => i))) if ((path = walk([start]))) break;
  const decoys = 'EEAAIOTNSRLDUCMHGBPKYW' + word;
  const grid = Array.from({length: cells}, () => decoys[Math.floor(random() * decoys.length)]);
  path.forEach((cell, i) => {grid[cell] = word[i];});
  return {size, grid, path};
}
export const validSnake = (path, snake) => Array.isArray(path) && new Set(path).size === path.length && path.every((cell, i) => Number.isInteger(cell) && cell >= 0 && cell < snake.grid.length && (i === 0 || neighbours(path[i - 1], snake.size).includes(cell)));

// UK-style 90-ball ticket: 3 rows of 9 columns, 5 numbers per row, column c holds c*10..c*10+9 (1–9, 80–90).
// Seeded so a team always sees the same ticket for a question without storing it.
export function bingoCard(seed) {
  let h = 2166136261; for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const random = () => {h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296;};
  const pick = (list, n) => {const copy = [...list]; for (let i = copy.length - 1; i > 0; i--) {const j = Math.floor(random() * (i + 1)); [copy[i], copy[j]] = [copy[j], copy[i]];} return copy.slice(0, n);};
  let columns;
  do columns = [0, 1, 2].map(() => pick([0, 1, 2, 3, 4, 5, 6, 7, 8], 5)); while (new Set(columns.flat()).size < 9);
  const rows = [[], [], []].map(() => Array(9).fill(null));
  for (let c = 0; c < 9; c++) {
    const used = [0, 1, 2].filter(r => columns[r].includes(c)), low = c === 0 ? 1 : c * 10, high = c === 8 ? 90 : c * 10 + 9;
    const numbers = pick(Array.from({length: high - low + 1}, (_, i) => low + i), used.length).sort((a, b) => a - b);
    used.forEach((r, i) => {rows[r][c] = numbers[i];});
  }
  return rows;
}
// Music bingo ticket: 3 rows of 5 different songs (1-based song numbers), seeded per team.
export function musicCard(seed, songs) {
  let h = 2166136261; for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const pool = Array.from({length: songs}, (_, i) => i + 1);
  for (let i = pool.length - 1; i > 0; i--) {h = Math.imul(h ^ (h >>> 15), 2246822507) ^ i; const j = (h >>> 0) % (i + 1); [pool[i], pool[j]] = [pool[j], pool[i]];}
  return [0, 1, 2].map(r => pool.slice(r * 5, r * 5 + 5));
}
export const bingoLines = (card, called) => card.filter(row => row.every(n => n === null || called.has(n))).length;
export const bingoNeeded = mode => ({line: 1, twoLines: 2, fullHouse: 3})[mode];
// A full game plays line, two lines and full house in turn; the other modes are a single prize.
export const bingoStages = mode => mode === 'progressive' ? ['line', 'twoLines', 'fullHouse'] : [mode];
export const stagePoints = q => q.mode === 'progressive' ? q.stagePoints : [q.points];

// Nearest wins: rank by distance, ties to the earlier answer; top places score on a sliding scale. Without going over
// (notOver), answers above the answer rank after every other and score nothing.
export function rankNearest(q, answers) {
  const target = Number(q.answer), over = a => q.notOver && Number(a.value) > target;
  const ranked = answers.filter(a => numberPattern.test(a.value)).map(a => ({...a, distance: Math.abs(Number(a.value) - target), over: over(a)}))
    .sort((a, b) => a.over - b.over || a.distance - b.distance || a.submitted - b.submitted);
  return ranked.map((a, i) => ({team: a.team, distance: a.distance, points: !a.over && i < q.places ? Math.round(q.points * (q.places - i) / q.places) : 0}));
}

// Round-End Sudden Death: whenever teams are level for first place at the end of a scored round, they (and nobody else)
// answer a number question from the quiz's own pool, kept apart from its rounds; the closest wins one point.
export const SUDDEN_DEATH_SECONDS = 30;
// A pool question as it's played: a nearest-wins tie-breaker (so it's left out of the question counts and reports), with
// no points of its own. The server marks who may answer it and awards the bonus point.
export const suddenDeathQuestion = (q, seconds) => ({text: q.text, type: 'nearest', seconds, points: 0, answer: q.answer, answerNote: q.answerNote || '', tieBreaker: true, round: 'Sudden Death'});
function validateSuddenDeath(input, id) {
  requireValue(typeof input === 'object' && !Array.isArray(input), 'Sudden Death needs its settings and questions');
  requireValue(input.enabled === undefined || typeof input.enabled === 'boolean', 'Sudden Death is on or off (enabled: true or false)');
  const seconds = input.seconds ?? SUDDEN_DEATH_SECONDS, pool = input.questions ?? [];
  requireValue(integer(seconds, 5, 7200), 'Sudden Death answer time must be 5–7,200 seconds');
  requireValue(Array.isArray(pool) && pool.length <= 200, 'Sudden Death takes up to 200 tie-breakers');
  const asked = new Set();
  const questions = pool.map((item, i) => {
    requireValue(item && typeof item === 'object', `Sudden Death tie-breaker ${i + 1} isn’t a question`);
    const problem = message => `Sudden Death tie-breaker ${i + 1}: ${message}`;
    requireValue(text(item.text, 1000), problem('the question must be 1–1,000 characters'));
    requireValue(typeof item.answer === 'string' && numberPattern.test(item.answer.trim()), problem('the answer must be a plain number, such as 330 (its units go in unit)'));
    requireValue(item.unit === undefined || item.unit === null || text(item.unit, 30, false), problem('the unit is up to 30 characters'));
    requireValue(item.answerNote === undefined || item.answerNote === null || text(item.answerNote, 300, false), problem('the answer note must be up to 300 characters'));
    requireValue(!asked.has(normalise(item.text)), problem('it’s in the list twice'));
    asked.add(normalise(item.text));
    const unit = item.unit?.trim(), answerNote = item.answerNote?.trim();
    return {id: id(item.id), text: item.text.trim(), answer: item.answer.trim(), ...unit && {unit}, ...answerNote && {answerNote}};
  });
  return {enabled: input.enabled === true, seconds, questions};
}
// A round teams can score in (a vote or a tie-breaker scores nothing).
const scoring = ['points', 'speedBonus', 'linkPoints', 'goWidePoints', 'fiftyPoints', 'penalty', 'passPenalty', 'agreePoints', 'reactionPoints'];
export const scoredRound = round => round.questions.some(q => !q.tieBreaker && q.type !== 'vote' && scoring.some(k => q[k] > 0));
// How many tie-breakers a quiz should have: one for each scored round and two in reserve.
export function suddenDeathPool(library) {
  const rounds = library.rounds.filter(scoredRound).length, count = library.suddenDeath?.questions.length || 0;
  return {count, rounds, recommended: rounds + 2, short: !!library.suddenDeath?.enabled && count < rounds + 2};
}
// Who was closest, above or below alike. Whole millionths, so 0.2 and 0.4 are exactly as far from 0.3 as each other (a
// floating-point distance isn't). `closest` has every team equally close; answering sooner doesn't matter.
export function suddenDeathRanking(q, answers) {
  const millionths = value => {
    const [, sign, whole, part = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
    return BigInt(whole + part.padEnd(6, '0')) * (sign ? -1n : 1n);
  };
  const target = millionths(q.answer), ranked = answers.filter(a => typeof a.value === 'string' && numberPattern.test(a.value))
    .map(a => {const d = millionths(a.value) - target; return {team: a.team, value: a.value, off: d < 0n ? -d : d};})
    .sort((a, b) => a.off < b.off ? -1 : a.off > b.off ? 1 : 0)
    .map(a => ({...a, distance: Number(a.off) / 1e6}));
  return {ranked: ranked.map(({off, ...a}) => a), closest: ranked.filter(a => a.off === ranked[0].off).map(a => a.team)};
}

export function validateLibrary(input, mediaDir) {
  if (Array.isArray(input)) input = {title: 'Imported quiz', rounds: [{id: 'imported', title: 'Round 1', questions: input.map((q, i) => ({...q, id: `q-${i + 1}`}))}]};
  requireValue(input && text(input.title, 100) && Array.isArray(input.rounds) && input.rounds.length <= 60, 'Quiz needs a title and up to 60 rounds');
  const ids = new Set(); let count = 0;
  const id = value => {
    requireValue(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value) && !ids.has(value), 'Quiz and round IDs must be unique');
    ids.add(value); return value;
  };
  const rounds = input.rounds.map(round => {
    requireValue(round && typeof round === 'object', 'Invalid round');
    const roundId = id(round.id);
    requireValue(text(round.title, 100) && Array.isArray(round.questions), 'Round needs a title and question list');
    const questions = round.questions.map(q => {
      requireValue(++count <= 1000, 'Maximum 1,000 questions per quiz');
      return {...validateQuestion(q, mediaDir), id: id(q.id)};
    });
    // How the round works, for the quizmaster to read out before it starts (the desks show it; the TV doesn't).
    requireValue(round.intro === undefined || round.intro === null || text(round.intro, 1000, false), 'A round\'s intro is up to 1,000 characters');
    const intro = typeof round.intro === 'string' ? round.intro.trim() : '';
    return {id: roundId, title: round.title.trim(), questions, ...round.secret === true && {secret: true}, ...intro && {intro}};
  });
  const suddenDeath = input.suddenDeath === undefined || input.suddenDeath === null ? null : validateSuddenDeath(input.suddenDeath, id);
  return {title: input.title.trim(), rounds, ...suddenDeath && {suddenDeath}};
}
