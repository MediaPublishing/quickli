import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/share-html.mjs', import.meta.url));
const auth = {
  QUICKLI_BASE_URL:'https://fixture.invalid',
  QUICKLI_USERNAME:'fixture', QUICKLI_APP_PASSWORD:'fixture', QUICKLI_PASSWORD:'synthetic'
};

// Replace fetch before loading the actual CLI. The child receives only fixture variables.
const stub = `
globalThis.fetch = async (url, options) => {
  console.error('mock-request');
  if (url !== 'https://fixture.invalid/wp-json/quickli-share/v1/share' || options.method !== 'POST')
    throw Error('unexpected endpoint');
  const data = JSON.parse(options.body);
  if (data.password !== 'synthetic' || !data.content_html.includes('noindex')) throw Error('invalid payload');
  if (process.env.EXPECT_UPDATE && data.share_id !== 42) throw Error('missing update ID');
  return Response.json({share_id:42, share_type:'html_document', url:'https://fixture.invalid/q/example/',
    password_protected:!process.env.MISSING_PROTECTION});
};
`;
function run(args, env = {}, requests = 0) {
  const result = spawnSync(process.execPath,
    ['--import', 'data:text/javascript,' + encodeURIComponent(stub), script, ...args],
    {env,encoding:'utf8'});
  if (result.error) throw result.error;
  assert.equal((result.stderr.match(/mock-request/g)||[]).length, requests);
  return result;
}
function dashboard() {
  const dir = mkdtempSync(path.join(tmpdir(), 'quickli-cli-'));
  const file = path.join(dir,'dashboard.html');
  const receipt = path.join(dir,'.quickli-shares.json');
  const image = path.join(dir,'chart.png');
  writeFileSync(image, 'synthetic chart');
  writeFileSync(file, '<html><head></head><body>v1<img src="chart.png"></body></html>');
  return {file, receipt, image};
}

test('CLI stops before publishing with damaged state, invalid ID or empty password', () => {
  const {file,receipt} = dashboard();
  assert.equal(run([file], {...auth, QUICKLI_PASSWORD:''}).status, 1);
  assert.equal(run([file], {...auth, QUICKLI_SHARE_ID:'invalid'}).status, 1);
  writeFileSync(receipt, 'broken');
  assert.equal(run([file], auth).status, 1);
  assert.equal(readFileSync(receipt,'utf8'), 'broken');
});

test('CLI keeps previous receipt if protection was not confirmed', () => {
  const {file, receipt} = dashboard();
  assert.equal(run([file], auth, 1).status, 0);
  const previous = readFileSync(receipt,'utf8');
  writeFileSync(file, '<html><head></head><body>v2</body></html>');
  assert.equal(run([file], {...auth,EXPECT_UPDATE:'1',MISSING_PROTECTION:'1'}, 1).status, 1);
  assert.equal(readFileSync(receipt,'utf8'),previous);
});

test('verify compares the transformed dashboard and inline images against a chosen receipt offline', () => {
  const {file,receipt,image} = dashboard();
  const verify = ['--verify',file];
  assert.equal(run(verify).status,1);
  assert.equal(run([file],auth,1).status,0);
  const backup = receipt+'.backup';
  const original = readFileSync(file);
  const saved = readFileSync(receipt);
  writeFileSync(backup,saved);
  const first = run(verify,auth);
  assert.equal(first.status,0);
  const parsed = JSON.parse(first.stdout);
  assert.deepEqual(parsed,{matchesReceipt:true,sha256:JSON.parse(saved)[file].sha256});
  writeFileSync(image,'updated chart');
  assert.equal(run(verify).status,2);
  writeFileSync(image,'synthetic chart');
  writeFileSync(file,'<html><head></head><body>v2</body></html>');
  assert.equal(run(verify).status,2);
  assert.equal(run([file],{...auth,EXPECT_UPDATE:'1'},1).status,0);
  const latest = readFileSync(receipt);
  writeFileSync(file,original);
  assert.equal(run(verify).status,2);
  assert.equal(run(verify,{QUICKLI_STATE_FILE:backup}).status,0);
  assert.equal(run(verify,{QUICKLI_SHARE_ID:'99'}).status,1);
  assert.equal(run(['--typo',file],auth).status,1);
  assert.equal(run([file,'--verify'],auth).status,1);
  assert.deepEqual(readFileSync(backup),saved);
  assert.deepEqual(readFileSync(receipt),latest);
});
