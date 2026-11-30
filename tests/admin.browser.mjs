// The admin console's venue dialog: adding an operator by email (their account, or an invitation to choose a
// password). The dialog is modal (the browser's top layer), so the toast that says what happened must show above it,
// or a failed link looks like nothing happened.
//   node tests/admin.browser.mjs
import {mkdtempSync, rmSync} from 'node:fs'; import assert from 'node:assert/strict'; import os from 'node:os'; import path from 'node:path';
import {createService} from '../online/service.js';
import {chromium} from 'playwright';
const dir = mkdtempSync(path.join(os.tmpdir(), 'admin-e2e-'));
const sent = [], service = createService({database: path.join(dir, 'o.sqlite'), publicUrl: 'https://beermat.test', mail: async m => {sent.push(m);},
  // Google Drive, faked: one shared quiz file.
  fetchImpl: async url => new Response(JSON.stringify({title: 'Monday Night Quiz — 30 November 2026', rounds: [{id: 'r1', title: 'Round one', questions: [{id: 'q1', text: 'Capital of Wales?', type: 'text', seconds: 30, points: 1, answer: 'Cardiff'}]}]}), {headers: {'Content-Type': 'application/json'}})}); await new Promise(r => service.server.listen(0, '127.0.0.1', r));
const online = `http://127.0.0.1:${service.server.address().port}`;
const j = async (route, method, body, token) => (await fetch(online + route, {method, headers: {'Content-Type': 'application/json', ...(token && {Authorization: 'Bearer ' + token})}, ...(body && {body: JSON.stringify(body)})})).json();
const password = 'correct horse battery';
await j('/v1/accounts', 'POST', {email: 'root@admin.test', password, displayName: 'Root'});
service.db.prepare("UPDATE accounts SET admin=1 WHERE email='root@admin.test'").run();
await j('/v1/accounts', 'POST', {email: 'landlord@admin.test', password, displayName: 'Landlord'});
const root = (await j('/v1/sessions', 'POST', {email: 'root@admin.test', password})).token;
await j('/v1/venues', 'POST', {name: 'The Plough', town: 'Bath'}, root);

const browser = await chromium.launch(), page = await browser.newPage(), errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.goto(online + '/admin/');
await page.fill('#email', 'root@admin.test'); await page.fill('#password', password); await page.locator('#signInForm button').click();
await page.locator('.tabs button[data-tab=venues]').click();
await page.locator('#venueRows tr', {hasText: 'The Plough'}).getByRole('button', {name: 'Open'}).click();
await page.locator('#venueDialog[open]').waitFor();
// The toast shows above the dialog when it's in the top layer, opened after the dialog. (Hit-testing can't tell: a
// modal dialog makes everything outside it inert, which elementFromPoint skips even when it's drawn on top.)
const toastOnTop = () => page.evaluate(() => {const t = document.getElementById('toast'); return !t.hidden && t.matches(':popover-open');});

sent.length = 0;
await page.fill('#vOperatorEmail', 'jo@plough.test'); await page.locator('#operatorForm button.primary').click();
await page.waitForFunction(() => /Run by jo \(jo@plough.test\)/.test(document.getElementById('vOperator').textContent));
assert.match(await page.locator('#toast').textContent(), /Invited jo@plough.test/);
assert.ok(await toastOnTop(), 'the invitation shows above the venue dialog');
assert.deepEqual(sent.map(m => m.to), ['jo@plough.test']);
console.log('PASS: an email with no account is invited, shown as running the venue, and the admin is told, above the dialog');

await page.fill('#vOperatorEmail', 'Landlord@admin.test'); await page.locator('#operatorForm button.primary').click();
await page.waitForFunction(() => /Run by Landlord/.test(document.getElementById('vOperator').textContent));
await page.waitForFunction(() => document.getElementById('toast').textContent === 'Operator linked');
assert.ok(await toastOnTop(), 'Operator linked shows above the venue dialog');
console.log('PASS: linking an operator’s account shows them as running the venue, and says so');

// Quizzes: one of BeerMat's own from a Google Drive link, under a title without the night's date.
await page.locator('#venueDialog [data-close]').first().click();
await page.locator('.tabs button[data-tab=quizzes]').click();
await page.fill('#quizDrive', 'https://drive.google.com/file/d/173hyIPVfFooFa9BZwIo8nq7-YADtwApA/view?usp=drivesdk');
await page.fill('#quizTitle', 'Monday Night Quiz');
await page.locator('#quizAdd button.primary').click();
await page.waitForFunction(() => document.getElementById('toast').textContent === 'Added to the library');
await page.locator('#quizCards', {hasText: 'Monday Night Quiz'}).waitFor();
assert.equal(await page.locator('#quizDrive').inputValue(), '', 'the form is cleared');
console.log('PASS: a quiz from a Google Drive link goes into the library under the title given');

assert.deepEqual(errors, [], 'no JavaScript errors');
await browser.close(); await service.close(); rmSync(dir, {recursive: true, force: true}); process.exit(0);
