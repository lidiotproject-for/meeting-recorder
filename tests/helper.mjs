// 도우미를 실제 크롬에 넣고, 제미나이를 흉내 낸 화면에서 올리기 -> 전송 -> PDF 받기를 확인한다
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = path.resolve(import.meta.dirname, '..');
const APP = 'https://lidiotproject-for.github.io/meeting-recorder/';
// 워커가 읽는 파일은 가로채지지 않아 배포된 사이트에서 받는다. 진짜 제미나이로 가는 길만 막는다.
const upstream = process.env.HTTPS_PROXY ? `PROXY ${new URL(process.env.HTTPS_PROXY).host}` : 'DIRECT';
const pac = `function FindProxyForURL(u, h) { return h === 'gemini.google.com' ? 'PROXY 127.0.0.1:9' : '${upstream}'; }`;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };

// 진짜 제미나이처럼 파일을 받으면 입력창 요소가 새것으로 바뀐다.
// way: 화면이 파일을 받는 방법. 'none'이면 어떤 방법도 듣지 않는다.
const fakeGemini = (way) => `<!doctype html><meta charset=utf-8><body><div id=log></div>
<input-container><input type=file accept='image/*' hidden><input type=file id=f accept='.txt,.mp3' hidden><div id=chips></div><rich-textarea><div class=ql-editor contenteditable=true role=textbox style="min-height:40px"></div></rich-textarea>
<button class=send-button aria-label="메시지 보내기" aria-disabled=true>send</button></input-container><script>
window.got={files:[],sends:0};let ed=document.querySelector('.ql-editor'),b=document.querySelector('.send-button');let up=false;
const add=async(f)=>{if(!f)return;const n=ed.cloneNode(false);ed.replaceWith(n);ed=n;ed.addEventListener('input',ref);const chip=document.createElement('div');chip.className='x';chip.title=f.name;chip.textContent='file';const s=document.createElement('div');s.setAttribute('role','progressbar');s.textContent='...';chip.append(s);chips.append(chip);
const bytes=new Uint8Array(await f.arrayBuffer());got.files.push({name:f.name,type:f.type,size:f.size,head:bytes[0]});setTimeout(()=>{s.remove();up=true;ref()},1500)};
const ref=()=>b.setAttribute('aria-disabled',String(!(up&&ed.innerText.trim())));ed.addEventListener('input',ref);
document.querySelector('#f').onchange=e=>{if('${way}'==='input')add(e.target.files[0])};ed.addEventListener('paste',e=>{e.preventDefault();if('${way}'==='paste')add(e.clipboardData.files[0])});
document.addEventListener('dragover',e=>e.preventDefault());document.addEventListener('drop',e=>{e.preventDefault();if('${way}'==='drop')add(e.dataTransfer.files[0])});
b.onclick=()=>{if(b.getAttribute('aria-disabled')==='true')return;got.sends++;got.early=!up;got.prompt=ed.innerText;ed.textContent='';chips.replaceChildren();ref();
setTimeout(()=>{const m=document.createElement('model-response');m.textContent='요약했습니다. 회의.pdf ';const d=document.createElement('button');d.setAttribute('aria-label','다운로드');d.textContent='받기';d.onclick=()=>{got.pdf=(got.pdf||0)+1};m.append(d);log.append(m)},800)}</script>`;

async function scenario(way) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-'));
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', env: { ...process.env, LC_ALL: 'C.UTF-8' }, permissions: ['microphone', 'clipboard-read', 'clipboard-write'], serviceWorkers: 'block', viewport: { width: 1100, height: 900 },
    args: [`--disable-extensions-except=${root}/extension`, `--load-extension=${root}/extension`, '--use-fake-device-for-media-stream', `--proxy-pac-url=data:application/x-ns-proxy-autoconfig;base64,${Buffer.from(pac).toString('base64')}`, '--use-fake-ui-for-media-stream'],
  });
  ctx.setDefaultTimeout(45000);
  try {
    await ctx.route(`${APP}**`, (r) => {
      const f = path.join(root, new URL(r.request().url()).pathname.replace('/meeting-recorder/', '') || 'index.html');
      return fs.existsSync(f) ? r.fulfill({ contentType: types[path.extname(f)] ?? 'application/octet-stream', body: fs.readFileSync(f) }) : r.fulfill({ status: 404 });
    });
    await ctx.route('https://gemini.google.com/**', (r) => r.fulfill({ contentType: 'text/html', body: fakeGemini(way) }));
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(APP);
    assert.ok(await page.isHidden('#helper'), '도우미가 있으면 설치 안내를 숨긴다');
    await page.fill('#brand', '나이키');
    await page.click('#record');
    await page.waitForFunction(() => document.querySelector('#timer').textContent === '00:03');
    const [dl, gemini] = await Promise.all([page.waitForEvent('download'), ctx.waitForEvent('page'), page.click('#record')]);
    // 확장 프로그램이 연 탭은 가로채기 전에 떠날 수 있어, 진짜 제미나이로 가지 못하게 막고 같은 탭에서 다시 연다
    await gemini.goto('https://gemini.google.com/app').catch(() => gemini.goto('https://gemini.google.com/app'));
    const size = fs.statSync(await dl.path()).size;
    const banner = (t) => gemini.waitForFunction((v) => document.querySelector('#meeting-helper')?.textContent.includes(v), t, { timeout: 30000 }).catch(async (e) => {
      throw new Error(`${way}: ${await gemini.evaluate(() => `${document.querySelector('#meeting-helper')?.textContent} ${JSON.stringify(window.got)} ${location.href}`)} (${e.message})`);
    });
    if (way === 'none') {
      await banner('직접 올리고');
      assert.equal(await gemini.evaluate(() => window.got.sends), 0, '파일이 안 올라가면 보내지 않는다');
      return;
    }
    await banner('PDF를 받았습니다');
    const got = await gemini.evaluate(() => window.got);
    assert.equal(got.files.length, 1);
    assert.deepEqual([got.files[0].name, got.files[0].size, got.files[0].head], [dl.suggestedFilename(), size, 255]);
    assert.ok(got.prompt.includes('브랜드: 나이키') && got.prompt.includes('PDF 파일로'));
    assert.deepEqual([got.sends, got.early, got.pdf], [1, false, 1]);
    await gemini.reload();
    await gemini.waitForTimeout(4000);
    assert.deepEqual(await gemini.evaluate(() => [window.got.sends, window.got.files.length]), [0, 0], '새로고침해도 다시 보내지 않는다');
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); fs.rmSync(profile, { recursive: true, force: true }); }
}
await Promise.all(['input', 'paste', 'drop', 'none'].map(scenario));
console.log('도우미 통과: 파일 선택, 붙여넣기, 끌어놓기, 실패 시 멈춤, 중복 전송 방지');
