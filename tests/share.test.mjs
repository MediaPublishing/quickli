import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const root = mkdtempSync(path.join(tmpdir(), 'quickli-test-'));
const folder = path.join(root, 'quickli-private-media', '00000000-0000-0000-0000-000000000001');
mkdirSync(folder, {recursive:true});
writeFileSync(path.join(folder, 'part-1.mp4'), '0123456789');

function request(query, method = 'GET', range = '') {
  const reply = execFileSync('php-cgi', ['-n'], { encoding:'utf8', env: {
    PATH:process.env.PATH,
    SCRIPT_FILENAME: fileURLToPath(new URL('wp-fixture.php', import.meta.url)),
    REDIRECT_STATUS:'200', REQUEST_METHOD:method, QUERY_STRING:query,
    HTTP_RANGE:range, QUICKLI_FIXTURE:'synthetic', FIXTURE_ROOT:root,
  }});
  const [headers, body] = reply.split('\r\n\r\n');
  assert.doesNotMatch(reply, /Fatal error|Warning:|Deprecated:/);
  return {status:Number(headers.match(/Status: (\d+)/i)?.[1] || 200), headers, body};
}

test('private create and update preserve URL, password and expiry; check per-share capabilities', () => {
  assert.deepEqual(JSON.parse(request('api=1&invalid=1').body), [400,400]);
  assert.deepEqual(JSON.parse(request('api=1').body), [200,200,true,true,true,403,403,403,403]);
});
test('restoring previous HTML via upsert retains URL, ID, expiry and password protection', () => {
  assert.deepEqual(JSON.parse(request('restore=1').body), [200,'second',200,'first',true,true]);
});
test('HTML: lock, authorized read, expiration and withdrawn publication', () => {
  const locked = request('');
  assert.match(locked.body, /fixture-lock/);
  assert.doesNotMatch(locked.body, /first/);
  assert.equal(request('unlocked=1').body, 'first');
  assert.equal(request('expired=1&unlocked=1').status, 410);
  assert.equal(request('draft=1&unlocked=1').status, 404);
});
test('revocation removes access; unsuccessful revocation is reported as failure', () => {
  assert.equal(request('revoke=1&unlocked=1').status, 404);
  assert.deepEqual(JSON.parse(request('revoke=1&fail=1').body), [500,true]);
});

const media = 'quickli_media=42&part=1';
const unlocked = media + '&unlocked=1';
test('media: no bytes without access, even after password removal or revocation', () => {
  for (const query of [media, ...['draft','expired','cleared','revoke'].map(k=>unlocked+'&'+k+'=1')]) {
    const res = request(query);
    assert.equal(res.status, 403, query);
    assert.equal(res.body, '');
    assert.match(res.headers, /Cache-Control: no-store/i);
  }
  assert.equal(request(media,'HEAD').status, 403);
  assert.equal(request(unlocked,'POST').status, 405);
  assert.equal(request('quickli_media=42&part=2&unlocked=1').status, 404);
});
test('media: GET, HEAD, partial reads and out-of-range requests', () => {
  const res = request(unlocked);
  assert.equal(res.status, 200);
  assert.equal(res.body, '0123456789');
  assert.match(res.headers, /Cache-Control: private, no-store/i);
  const head = request(unlocked, 'HEAD');
  assert.equal(head.body, '');
  assert.match(head.headers, /Content-Length: 10/i);
  const range = request(unlocked, 'GET', 'bytes=2-5');
  assert.equal(range.status, 206);
  assert.match(range.headers, /Content-Range: bytes 2-5\/10/i);
  assert.equal(range.body, '2345');
  assert.equal(request(unlocked, 'GET', 'bytes=-2').body, '89');
  assert.equal(request(unlocked, 'GET', 'bytes=10-').status, 416);
});

test('release staging includes the required WordPress media file', () => {
  const script = readFileSync(new URL('../scripts/build-release-assets.sh', import.meta.url), 'utf8');
  assert.ok(script.includes('"$wordpress_stage/quickli-private-media.php"'));
});

test('Obsidian Share button preserves protection and expiry on update; explicit controls still work', async () => {
  const buttons = {}, inputs = [];
  const el = {
    empty(){}, createDiv(){return this},
    createEl(tag) {
      const input = {value:'', checked:false, addClass(){}, addEventListener(){}};
      if (tag === 'input') inputs.push(input);
      return input;
    }
  };
  class Modal {
    contentEl = el;
    open(){ if ('file' in this) this.onOpen(); }
    close(){}
  }
  class ButtonComponent {
    buttonEl = {focus(){}};
    setButtonText(text){this.text=text;return this}
    setCta(){return this}
    onClick(cb){buttons[this.text]=cb;return this}
  }
  const module = {};
  const obsidian = {Modal, ButtonComponent, Plugin:class{}, PluginSettingTab:class{},
    Notice:class { constructor(message){throw Error(message)} }};
  runInNewContext(readFileSync(new URL('../obsidian-plugin/main.js',import.meta.url),'utf8'),
    {module,require(name){assert.equal(name,'obsidian');return obsidian}});
  const plugin = new module.exports.default();
  const file = {path:'sample.md',basename:'sample'};
  plugin.app = {workspace:{getActiveFile:()=>file},vault:{read:async()=>'sample'}};
  plugin.settings = {baseUrl:'https://fixture.invalid',username:'test',appPassword:'test',defaultExpiry:'7 days'};
  plugin.data = {shares:{'sample.md':{shareId:42,passwordProtected:true}}};
  plugin.renderMarkdownToHtml = async()=>'<p>sample</p>';
  plugin.saveData = async()=>{};
  let payload;
  plugin.requestJson = async (url,method,data)=>{
    payload=data;
    return {share_id:42,url:'https://fixture.invalid/q/test/',password_protected:true};
  };
  await plugin.openShareOptions();
  await buttons.Share();
  assert.equal(payload.share_id,42);
  assert.ok(!('password' in payload));
  assert.ok(!('expires_in' in payload));
  await plugin.updatePassword(file,'');
  assert.equal(payload.password,'');
  await plugin.shareNote(file,{clearExpiry:true,password:'replacement'});
  assert.equal(payload.expires_at,0);
  assert.equal(payload.password,'replacement');
});
