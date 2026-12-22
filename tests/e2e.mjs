// 가짜 마이크로 이름 입력 -> 녹음 -> 저장 -> 제미나이 열기 -> 복구/오프라인을 실제 브라우저에서 확인한다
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
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['microphone', 'clipboard-read', 'clipboard-write'] });
ctx.setDefaultTimeout(20000);

const today = new Date().toLocaleDateString('sv');
const errors = [];
const opened = [];
await ctx.route('https://gemini.google.com/**', (r) => { opened.push(r.request().url()); return r.fulfill({ contentType: 'text/html', body: 'gemini' }); });
const watch = (p) => { p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text())); return p; };
const page = watch(await ctx.newPage());
const shot = (n) => outDir && page.screenshot({ path: `${outDir}/${n}.png` });
const timerIs = (p, t) => p.waitForFunction((v) => document.querySelector('#timer').textContent === v, t);
const count = (p, n) => p.waitForFunction((v) => document.querySelectorAll('#list li').length === v, n);
const preview = () => page.textContent('#preview');
try {
  await page.goto(url);
  assert.equal(await preview(), `상담_${today}.mp3`);
  await page.click('#kinds label:has-text("회의")');
  assert.equal(await preview(), `회의_${today}.mp3`);
  assert.equal(await page.textContent('#topic-label'), '회의 내용');
  await page.click('#kinds label:has-text("상담")');
  await page.fill('#brand', '나이키');
  assert.equal(await preview(), `나이키_상담_${today}.mp3`);
  await shot('v4-home');

  await page.click('#record');
  await timerIs(page, '00:02');
  await page.fill('#topic', '입점 문의'); // 녹음 중에 적어도 반영된다
  await timerIs(page, '00:04');
  await shot('v4-recording');
  const [dl, gemini] = await Promise.all([page.waitForEvent('download'), ctx.waitForEvent('page'), page.click('#record')]);
  assert.equal(dl.suggestedFilename(), `나이키_입점 문의_${today}.mp3`);
  assert.ok(fs.statSync(await dl.path()).size > 10000);
  await gemini.waitForLoadState();
  assert.deepEqual(opened, ['https://gemini.google.com/app']);
  await gemini.close();
  await page.bringToFront();
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(prompt.includes(`나이키_입점 문의_${today}.pdf`) && prompt.includes('브랜드: 나이키'));
  assert.equal(await page.inputValue('#brand'), '', '다음 녹음을 위해 칸을 비운다');
  await shot('v4-done');
  await count(page, 1);

  // 목록에서 다시 열기
  await page.reload();
  await page.click('#list .get');
  const [again] = await Promise.all([page.waitForEvent('download'), page.click('#save-file')]);
  assert.equal(again.suggestedFilename(), dl.suggestedFilename());

  // 녹음 중 앱이 강제로 꺼진 경우
  await page.click('#record');
  await timerIs(page, '00:05');
  const second = watch(await ctx.newPage());
  await second.goto(url);
  await second.waitForSelector('#list li');
  await count(second, 1);
  await page.close();
  await second.reload();
  await second.waitForFunction(() => document.querySelector('#list').textContent.includes('중단됨'));
  await second.click('#list li:first-child .plain');
  await second.click('#list li:first-child .plain');
  await count(second, 1);

  // 인터넷이 없어도 녹음하고 저장한다
  await second.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
  await ctx.setOffline(true);
  server.close(); server.closeAllConnections();
  await second.reload();
  await second.click('#record');
  await timerIs(second, '00:02');
  const [offline] = await Promise.all([second.waitForEvent('download'), second.click('#record')]);
  assert.equal(offline.suggestedFilename(), `상담_${today}.mp3`);
  assert.deepEqual(errors, []);
  console.log('e2e 통과: 이름, 녹음, 저장, 문구 복사, 제미나이 열기, 중단 복구, 삭제, 오프라인');
} finally { await browser.close(); server.close(); }
