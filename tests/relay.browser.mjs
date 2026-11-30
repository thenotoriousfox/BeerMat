// The phone deck relayed through BeerMat Online (/relay-deck), as a phone gets it when it can't reach the laptop
// directly: the page waits for the laptop's first state, shows the quiz, and its buttons reach the laptop.
//   node tests/relay.browser.mjs
import {mkdtempSync, rmSync} from 'node:fs'; import assert from 'node:assert/strict'; import os from 'node:os'; import path from 'node:path';
import {generateKeyPairSync} from 'node:crypto';
import {createService} from '../online/service.js';
import {createQuiz} from '../server/server.js';
import {chromium} from 'playwright';
const k = generateKeyPairSync('ed25519'), priv = k.privateKey.export({type: 'pkcs8', format: 'der'}).toString('base64'), pub = k.publicKey.export({type: 'spki', format: 'der'}).toString('base64');
const dir = mkdtempSync(path.join(os.tmpdir(), 'relay-e2e-'));
const service = createService({database: path.join(dir, 'o.sqlite'), licenceKey: priv}); await new Promise(r => service.server.listen(0, '127.0.0.1', r));
const quiz = createQuiz({plan: 'pro', hostKey: 'relay-e2e-host-key', database: path.join(dir, 'q.sqlite'), mediaDir: dir, packDir: dir, soundsDir: dir, licenceKey: pub}); await new Promise(r => quiz.server.listen(0, '127.0.0.1', r));
const online = `http://localhost:${service.server.address().port}`, base = `http://127.0.0.1:${quiz.server.address().port}`;
const j = async (url, method, body, token) => (await fetch(url, {method, headers: {'Content-Type': 'application/json', ...(token && {Authorization: 'Bearer ' + token})}, ...(body && {body: JSON.stringify(body)})})).json();
const desk = (await j(base + '/api/login', 'POST', {key: 'relay-e2e-host-key'})).key, host = (r, b = {}) => j(base + '/api/host/' + r, 'POST', b, desk);
await j(online + '/v1/accounts', 'POST', {email: 'a@relay.test', password: 'correct horse battery', displayName: 'A'});
const token = (await j(online + '/v1/sessions', 'POST', {email: 'a@relay.test', password: 'correct horse battery'})).token;
await host('settings', {onlineService: online, title: 'Relay night'}); await host('online/signin', {email: 'a@relay.test', password: 'correct horse battery'});
await host('link');
const venueKey = (await j(online + '/v1/me/desks', 'GET', null, token)).desks[0].venueKey;
await host('open', {text: 'Capital of Wales?', type: 'text', answer: 'Cardiff', seconds: 60, points: 1});
const relay = await j(online + '/v1/relay/connect', 'POST', {venueKey}, token);
assert.ok(relay.keyId);
const browser = await chromium.launch(), page = await browser.newPage(), errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.goto(`${online}/relay-deck#keyId=${relay.keyId}&token=${encodeURIComponent(relay.token)}`);
for (let i = 0; i < 10; i++) {await host('link'); await page.waitForTimeout(700); if (await page.locator('#question').textContent().catch(() => '') === 'Capital of Wales?') break;}
assert.ok(await page.locator('#deck').isVisible(), 'the deck shows once the laptop sends its state');
assert.equal(await page.locator('#question').textContent(), 'Capital of Wales?');
console.log('PASS: the relayed deck waits for the laptop, then shows the quiz');
await page.locator('#controls button', {hasText: 'Close answers'}).click();
for (let i = 0; i < 10 && (await host('state')).question.open; i++) {await host('link'); await page.waitForTimeout(700);}
assert.equal((await host('state')).question.open, false, 'Close answers on the phone closed them on the laptop');
console.log('PASS: its buttons reach the laptop through the relay');
assert.deepEqual(errors, [], 'no JavaScript errors');
await browser.close(); await quiz.close(); await service.close(); rmSync(dir, {recursive: true, force: true}); process.exit(0);
