// online/deploy.sh copies only what BeerMat Online needs: every file from web/ that the service reads must be in its
// list, or the server answers Not Found (the relayed phone deck's page did, until its files were added).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('the deploy copies every file from web/ that BeerMat Online serves', () => {
  const deploy = readFileSync(new URL('../online/deploy.sh', import.meta.url), 'utf8');
  const copied = new Set(/cp "\$repo"\/web\/\{([^}]+)\} "\$stage\/web\/"/.exec(deploy)[1].split(','));
  const service = readFileSync(new URL('../online/service.js', import.meta.url), 'utf8');
  const read = new Set([...service.matchAll(/'\.\.', 'web', '([\w.-]+)'/g)].map(m => m[1]));
  const deckFiles = /const deckFiles = \{([^}]+)\}/.exec(service)[1];
  for (const m of deckFiles.matchAll(/: '([\w.-]+)'/g)) read.add(m[1]);
  assert.ok(read.has('deck.html') && read.has('qr.js'), 'found what the service reads');
  assert.deepEqual([...read].filter(f => !copied.has(f)), [], 'files the service reads that the deploy leaves out');
});
