// 가짜 마이크로 녹음 -> 저장 -> 공유 -> 복구 -> 오프라인까지 실제 브라우저에서 확인한다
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
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['microphone', 'clipboard-read', 'clipboard-write'] });
ctx.setDefaultTimeout(20000);
await ctx.addInitScript(() => {
  navigator.canShare = () => true;
  navigator.share = async (d) => { window.shared = { name: d.files[0].name, type: d.files[0].type }; };
});
const errors = [];
const watch = (p) => { p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => m.type() === 'error' && errors.push(m.text())); return p; };
const page = watch(await ctx.newPage());
const shot = (n) => outDir && page.screenshot({ path: `${outDir}/${n}.png` });
const timerIs = (p, t) => p.waitForFunction((v) => document.querySelector('#timer').textContent === v, t);
try {
  await page.goto(url);
  await shot('home');
  await page.click('#record');
  await timerIs(page, '00:04');
  await shot('recording');
  await page.click('#pause');
  await page.waitForFunction(() => document.querySelector('#pause').textContent === '계속 녹음');
  const t = await page.textContent('#timer');
  await page.waitForTimeout(1500);
  assert.equal(await page.textContent('#timer'), t, '일시정지 중에는 시간이 멈춘다');
  await page.click('#pause');
  await timerIs(page, '00:07');
  await page.click('#record');
  await page.waitForSelector('#detail[open]');
  const duration = await page.waitForFunction(() => { const d = document.querySelector('#player').duration; return d > 0 && d; }).then((h) => h.jsonValue());
  assert.ok(duration > 6.5 && duration < 9, `재생 길이 ${duration}`);
  await shot('detail');
  await page.fill('#title', '주간 회의');
  await page.click('#share');
  const shared = await page.waitForFunction(() => window.shared).then((h) => h.jsonValue());
  assert.match(shared.name, /주간 회의\.mp3$/);
  assert.equal(shared.type, 'audio/mpeg');
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /회의명: 주간 회의/);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.querySelector('#download').click())]);
  if (outDir) await dl.saveAs(`${outDir}/sample.mp3`);
  await page.fill('#minutes', '결정: <b>진행</b>');
  await page.click('#close');
  await page.waitForFunction(() => document.querySelector('#list').textContent.includes('회의록 있음'));

  // 녹음 중 앱이 강제로 꺼진 경우
  await page.click('#record');
  await timerIs(page, '00:05');
  const second = watch(await ctx.newPage());
  await second.goto(url);
  await second.waitForSelector('#list li');
  assert.equal(await second.locator('#list li').count(), 1, '다른 창이 진행 중인 녹음을 건드리지 않는다');
  await page.close();
  await second.reload();
  await second.waitForFunction(() => document.querySelector('#list').textContent.includes('중단됨'));

  await second.click('#list li:first-child button');
  await second.click('#delete');
  await second.click('#confirm-yes');
  await second.waitForFunction(() => document.querySelectorAll('#list li').length === 1);

  await second.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
  await ctx.setOffline(true);
  server.close(); server.closeAllConnections();
  await second.reload();
  await second.click('#record');
  await timerIs(second, '00:02');
  await second.click('#record');
  await second.waitForSelector('#detail[open]');
  assert.deepEqual(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED/.test(e)), []);
  console.log('e2e 통과: 녹음, 일시정지, 재생, 공유, 회의록 보관, 중단 복구, 삭제, 오프라인');
} finally { await browser.close(); server.close(); }
