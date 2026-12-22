// 가짜 마이크와 가짜 제미나이로 연결 -> 녹음 -> PDF -> 실패/복구/오프라인을 실제 브라우저에서 확인한다
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = path.resolve(import.meta.dirname, '..');
const outDir = process.env.OUT_DIR;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, s) => {
  const p = path.join(root, q.url === '/' ? 'index.html' : decodeURIComponent(q.url.split('?')[0]));
  if (!p.startsWith(root) || !fs.existsSync(p)) return s.writeHead(404).end();
  s.writeHead(200, { 'content-type': types[path.extname(p)] ?? 'text/plain' }).end(fs.readFileSync(p));
}).listen(0);
const url = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch({ env: { ...process.env, LC_ALL: 'C.UTF-8' }, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['microphone'] });
ctx.setDefaultTimeout(20000);

const KEY = 'test-key-1234567890-abcdef';
const minutes = {
  hasSpeech: true, title: '매장 운영 개선 회의', summary: ['신규 매장 오픈 일정을 1월 15일로 확정했습니다. (02:10)', '청소 용역 단가는 월 3,200,000원으로 협의합니다. (14:32)'],
  attendees: ['김민수', '화자2', '화자3'], decisions: ['오픈일은 1월 15일로 한다.', '홍보물은 기존 디자인을 수정해 쓴다.'],
  todos: [{ task: '용역 계약서 초안을 작성해 법무 검토를 요청하고 결과를 전체에 공유', owner: '김민수', due: '12월 28일' }, { task: '간판 견적 비교', owner: '미정', due: '미정' }],
  topics: Array.from({ length: 9 }, (_, i) => ({ title: `안건 ${i + 1}. 인력 배치와 교대 근무`, points: ['주말 근무 인원을 두 명에서 세 명으로 늘리자는 의견이 있었습니다. 비용 부담이 커서 한 달 동안 시범 운영한 뒤 다시 정하기로 했습니다. (21:05)', 'POS 장비 교체는 2027년 상반기에 검토합니다. 😀'] })),
  open: ['주차장 임대 조건은 다음 회의에서 다시 논의합니다.'],
};
const sent = { bytes: 0, generate: [], deleted: 0 };
let failNext = 0;
await ctx.route('https://generativelanguage.googleapis.com/**', async (route) => {
  const req = route.request();
  const h = req.headers();
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': 'x-goog-upload-url,x-goog-upload-status' };
  const reply = (status, body, extra = {}) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json', ...extra }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const u = new URL(req.url());
  if (req.method() === 'OPTIONS') return reply(200, {});
  if (u.searchParams.has('upload_id')) {
    sent.bytes += req.postDataBuffer().length;
    return reply(200, { file: { name: 'files/abc', uri: 'https://generativelanguage.googleapis.com/v1beta/files/abc' } });
  }
  if (h['x-goog-api-key'] !== KEY) return reply(400, { error: { message: 'bad', details: [{ reason: 'API_KEY_INVALID' }] } });
  if (u.pathname === '/upload/v1beta/files') return reply(200, {}, { 'x-goog-upload-url': `${u.origin}/upload/v1beta/files?upload_id=1` });
  if (u.pathname.includes(':streamGenerateContent')) {
    if (u.pathname.includes('gemini-3.8-flash')) return reply(404, { error: { message: 'model gone' } });
    if (failNext-- > 0) return reply(429, { error: { message: 'quota' } });
    sent.generate.push(req.postDataJSON());
    const text = JSON.stringify(minutes);
    const ev = (t, f) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] }, finishReason: f }] })}\r\n\r\n`;
    return reply(200, ev(text.slice(0, 99)) + ev(text.slice(99), 'STOP'), { 'content-type': 'text/event-stream' });
  }
  if (req.method() === 'DELETE') { sent.deleted++; return reply(200, {}); }
  if (u.pathname.startsWith('/v1beta/files/')) return reply(200, { state: 'ACTIVE' });
  return reply(200, { models: [] });
});

const errors = [];
const watch = (p) => { p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text())); return p; };
const page = watch(await ctx.newPage());
const shot = (n) => outDir && page.screenshot({ path: `${outDir}/${n}.png`, fullPage: true });
const timerIs = (p, t) => p.waitForFunction((v) => document.querySelector('#timer').textContent === v, t);
const listHas = (p, t) => p.waitForFunction((v) => document.querySelector('#list').textContent.includes(v), t);
const record = async (p, until) => { await p.click('#record'); await timerIs(p, until); await p.click('#record'); };
try {
  await page.goto(url);
  assert.ok(await page.isHidden('#record'), '연결 전에는 녹음 버튼이 없다');
  await page.fill('#key', 'wrong-key-1234567890-abc');
  await page.click('#key-save');
  await page.waitForFunction(() => document.querySelector('#key-message').textContent.includes('맞지 않습니다'));
  await shot('connect');
  await page.fill('#key', KEY);
  await page.click('#key-save');
  await page.waitForSelector('#record');
  assert.ok(await page.isHidden('#connect'));

  await record(page, '00:03');
  await page.waitForSelector('#list .get');
  await shot('done');
  assert.ok(sent.bytes > 10000);
  assert.equal(sent.deleted, 1, '구글에 올린 임시 파일을 지운다');
  assert.equal(sent.generate[0].contents[0].parts[0].fileData.mimeType, 'audio/mpeg');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#list .get')]);
  assert.match(dl.suggestedFilename(), /매장 운영 개선 회의\.pdf$/);
  assert.equal(fs.readFileSync(await dl.path()).subarray(0, 5).toString(), '%PDF-');
  if (outDir) await dl.saveAs(`${outDir}/minutes.pdf`);

  // 한도에 걸리면 다른 무료 모델로 넘어가고, 모두 걸리면 녹음을 다시 보내지 않고 이어서 한다
  failNext = 1;
  await record(page, '00:02');
  await page.waitForFunction(() => document.querySelectorAll('#list .get').length === 2);

  failNext = 2;
  await record(page, '00:02');
  await listHas(page, '사용 한도');
  await shot('failed');
  const before = sent.bytes;
  await page.click('#list button:text-is("다시 시도")');
  await page.waitForFunction(() => document.querySelectorAll('#list .get').length === 3);
  assert.equal(sent.bytes, before);

  // 녹음 중 앱이 강제로 꺼져도, 다시 열면 회의록까지 만든다
  await page.click('#record');
  await timerIs(page, '00:05');
  const second = watch(await ctx.newPage());
  await second.goto(url);
  await second.waitForSelector('#list li');
  assert.equal(await second.locator('#list li').count(), 3, '다른 창이 진행 중인 녹음을 건드리지 않는다');
  await page.close();
  await second.reload();
  await second.waitForFunction(() => document.querySelectorAll('#list .get').length === 4);

  // 인터넷이 없으면 녹음만 하고, 연결되면 저절로 만든다
  await second.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
  await ctx.setOffline(true);
  server.close(); server.closeAllConnections();
  await second.reload();
  await record(second, '00:02');
  await listHas(second, '인터넷에 연결되면');
  await ctx.setOffline(false);
  await second.waitForFunction(() => document.querySelectorAll('#list .get').length === 5);
  assert.deepEqual(errors, []);
  console.log('e2e 통과: 연결, 녹음, 회의록, PDF, 재시도, 중단 복구, 오프라인');
} finally { await browser.close(); server.close(); }
