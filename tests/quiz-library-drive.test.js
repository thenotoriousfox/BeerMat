// BeerMat's own quizzes added from a Google Drive link in the admin console: BeerMat Online downloads the file itself
// (shared as "Anyone with the link"), checks it as any quiz file and puts it straight into the library, under a title
// given in the console if there is one. Google Drive is faked here; nothing leaves the machine.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createService} from '../online/service.js';

const FILE_ID = '173hyIPVfFooFa9BZwIo8nq7-YADtwApA';
const quiz = {title: 'Monday Night Quiz — 30 November 2026', rounds: [{id: 'r1', title: 'Quick off the Mark', questions: [
  {id: 'q1', text: 'Who wrote The Handmaid’s Tale?', type: 'text', seconds: 30, points: 1, answer: 'Margaret Atwood'}]}]};

test('an admin adds a quiz from a Google Drive link', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'quiz-drive-')), asked = [];
  // Google Drive: the shared file as JSON; a private one as its sign-in page; anything else missing.
  const drive = {[FILE_ID]: new Response(JSON.stringify(quiz), {headers: {'Content-Type': 'application/json'}}),
    privateFile0000000000000000: new Response('<html>Sign in</html>', {headers: {'Content-Type': 'text/html; charset=utf-8'}}),
    notAQuizFile000000000000000: new Response('hello', {headers: {'Content-Type': 'application/octet-stream'}})};
  const fetchImpl = async url => {
    asked.push(String(url));
    const id = new URL(url).searchParams.get('id');
    return drive[id] || new Response('Not found', {status: 404, headers: {'Content-Type': 'text/html'}});
  };
  const service = createService({database: path.join(dir, 'online.sqlite'), fetchImpl});
  await new Promise(r => service.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${service.server.address().port}`;
  const api = async (method, route, body, token) => {
    const response = await fetch(base + route, {method, headers: {'Content-Type': 'application/json', ...(token && {Authorization: 'Bearer ' + token})}, ...(body && {body: JSON.stringify(body)})});
    return {status: response.status, ...await response.json().catch(() => ({}))};
  };
  try {
    const signUp = async email => (await api('POST', '/v1/accounts', {email, password: 'correct horse battery', displayName: email.split('@')[0]})).token;
    const admin = await signUp('root@example.com'), someone = await signUp('someone@example.com');
    service.db.prepare("UPDATE accounts SET admin=1 WHERE email='root@example.com'").run();
    const add = (body, token = admin) => api('POST', '/v1/admin/quizzes', body, token);

    assert.equal((await add({drive: `https://drive.google.com/file/d/${FILE_ID}/view`}, someone)).status, 403, 'admins only');
    assert.equal(asked.length, 0, 'nothing fetched for someone who isn’t an admin');

    const added = await add({drive: `https://drive.google.com/file/d/${FILE_ID}/view?usp=drivesdk`, title: 'Monday Night Quiz', description: 'General knowledge.'});
    assert.equal(added.status, 201, JSON.stringify(added));
    assert.deepEqual([added.title, added.by, added.description], ['Monday Night Quiz', 'BeerMat', 'General knowledge.']);
    assert.equal(asked[0], `https://drive.usercontent.google.com/download?id=${FILE_ID}&export=download&confirm=t`);
    assert.deepEqual((await api('GET', '/v1/quizzes')).quizzes.map(q => q.title), ['Monday Night Quiz'], 'straight into the library');

    const refused = async (body, error) => {const r = await add(body); assert.equal(r.status, 400, JSON.stringify(r)); assert.match(r.error, error);};
    await refused({drive: 'https://example.com/quiz.json'}, /Google Drive file link/);
    await refused({drive: 'https://drive.google.com/file/d/privateFile0000000000000000/view'}, /Anyone with the link/);
    await refused({drive: 'https://drive.google.com/open?id=notAQuizFile000000000000000'}, /isn’t a BeerMat quiz file/);
    await refused({drive: 'https://drive.google.com/file/d/missingFile0000000000000000/view'}, /Anyone with the link/);
    assert.equal((await api('GET', '/v1/quizzes')).quizzes.length, 1, 'nothing added by a refused link');
  } finally {await service.close(); rmSync(dir, {recursive: true, force: true});}
});
