// 도우미를 실제 크롬에 넣고, 가짜 제미나이 서버로 최소화된 창 -> 올리기 -> 전송 -> PDF 저장 -> 창 닫기를 확인한다
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = path.resolve(import.meta.dirname, '..');
const APP = 'https://lidiotproject-for.github.io/meeting-recorder/';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// way: 화면이 파일을 받는 방법(input, paste, drop). none이면 받지 않고, noPdf면 PDF 버튼이 듣지 않는다.
// 진짜 제미나이처럼 파일을 받으면 입력창 요소가 새것으로 바뀐다.
const fakeGemini = (way) => `<!doctype html><meta charset=utf-8><body><div id=log></div>
<input-container><input type=file accept='image/*' hidden><input type=file id=f accept='.txt,.mp3' hidden><div id=chips></div><rich-textarea><div class=ql-editor contenteditable=true role=textbox style="min-height:40px"></div></rich-textarea>
<button class=send-button aria-label="메시지 보내기" aria-disabled=true>send</button></input-container><script>
const way='${way}',tellServer=(o)=>fetch('/event',{method:'POST',body:JSON.stringify(o)});tellServer({type:'open',seen:document.visibilityState});
let ed=document.querySelector('.ql-editor');const b=document.querySelector('.send-button');let up=false;
const add=async(f)=>{if(!f)return;const n=ed.cloneNode(false);ed.replaceWith(n);ed=n;ed.addEventListener('input',ref);const chip=document.createElement('div');chip.className='x';chip.title=f.name;chip.textContent='file';const s=document.createElement('div');s.setAttribute('role','progressbar');s.textContent='...';chip.append(s);chips.append(chip);
const bytes=new Uint8Array(await f.arrayBuffer());tellServer({type:'file',name:f.name,mime:f.type,size:f.size,head:bytes[0]});setTimeout(()=>{s.remove();up=true;ref()},1500)};
const ref=()=>b.setAttribute('aria-disabled',String(!(up&&ed.innerText.trim())));ed.addEventListener('input',ref);
document.querySelector('#f').onchange=e=>{if(!['paste','drop','none'].includes(way))add(e.target.files[0])};
document.addEventListener('paste',e=>{e.preventDefault();if(way==='paste')add(e.clipboardData.files[0])});
document.addEventListener('dragover',e=>e.preventDefault());document.addEventListener('drop',e=>{e.preventDefault();if(way==='drop')add(e.dataTransfer.files[0])});
b.onclick=()=>{if(b.getAttribute('aria-disabled')==='true')return;tellServer({type:'send',early:!up,prompt:ed.innerText});ed.textContent='';chips.replaceChildren();ref();
setTimeout(()=>{const m=document.createElement('model-response');m.textContent='요약했습니다. 회의.pdf ';const d=document.createElement('button');d.setAttribute('aria-label','다운로드');d.textContent='받기';
d.onclick=()=>{if(way==='noPdf')return;const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['%PDF-1.4 test'],{type:'application/pdf'}));a.download='회의.pdf';a.click()};m.append(d);log.append(m)},800)}</script>`;

function makeCertificate(dir) {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=test', '-keyout', `${dir}/key.pem`, '-out', `${dir}/cert.pem`], { stdio: 'ignore' });
  return { key: fs.readFileSync(`${dir}/key.pem`), cert: fs.readFileSync(`${dir}/cert.pem`) };
}

async function startServer(dir, way, events) {
  const server = https.createServer(makeCertificate(dir), async (req, res) => {
    const { pathname } = new URL(req.url, 'https://x');
    if (req.headers.host.startsWith('accounts.')) return res.end('login');
    if (req.headers.host.startsWith('gemini.')) {
      if (req.method === 'POST') { let body = ''; for await (const c of req) body += c; events.push(JSON.parse(body)); return res.end(); }
      if (way === 'login') return res.writeHead(302, { location: 'https://accounts.google.com/' }).end();
      return res.writeHead(200, { 'content-type': 'text/html' }).end(fakeGemini(way));
    }
    const file = path.join(root, pathname.replace('/meeting-recorder/', '') || 'index.html');
    if (!fs.existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' }).end(fs.readFileSync(file));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return server;
}

// 시험이 오래 걸리지 않도록 기다리는 시간만 줄인 사본을 쓴다. hidden은 창이 완전히 가려진 상태를 만든다.
function copyExtension(dir, way) {
  fs.cpSync(`${root}/extension`, `${dir}/ext`, { recursive: true });
  const edit = (name, pairs) => {
    let text = fs.readFileSync(`${dir}/ext/${name}`, 'utf8');
    for (const [from, to] of pairs) { assert.ok(text.includes(from), from); text = text.replace(from, to); }
    fs.writeFileSync(`${dir}/ext/${name}`, text);
  };
  edit('background.js', [['START_LIMIT = 60 * 1000', 'START_LIMIT = 4000'], ['PDF_LIMIT = 60 * 1000', 'PDF_LIMIT = 5000'],
    ...(way === 'hidden' ? [["await chrome.windows.create({ url: `${GEMINI}app`, state: 'minimized' })",
      "await (async () => { const w = await chrome.windows.create({ url: 'about:blank' }); const t = await chrome.tabs.create({ windowId: w.id, url: `${GEMINI}app`, active: false }); return { id: w.id, tabs: [t] }; })()"]] : [])]);
  edit('app-bridge.js', [['15000', '2000']]);
  return `${dir}/ext`;
}

async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let last = 0;
  const waiting = new Map();
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m); waiting.delete(m.id); };
  const call = (method, params = {}) => new Promise((resolve) => { waiting.set(++last, resolve); ws.send(JSON.stringify({ id: last, method, params })); });
  return { call, run: async (expression) => (await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })).result?.result?.value };
}

async function eventually(what, test, limit = 40000) {
  let value;
  for (const end = Date.now() + limit; Date.now() < end; await sleep(200)) if ((value = await test())) return value;
  throw new Error(`시간 초과: ${what}`);
}

async function scenario(way) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-'));
  const events = [];
  const server = await startServer(dir, way, events);
  const downloads = `${dir}/downloads`;
  fs.mkdirSync(`${dir}/profile/Default`, { recursive: true });
  fs.mkdirSync(downloads);
  fs.writeFileSync(`${dir}/profile/Default/Preferences`, JSON.stringify({ download: { default_directory: downloads, prompt_for_download: false } }));
  const ext = copyExtension(dir, way);
  const at = `127.0.0.1:${server.address().port}`;
  const chrome = spawn(chromium.executablePath(), ['--headless=new', '--no-sandbox', '--no-first-run', '--no-proxy-server', '--ignore-certificate-errors',
    `--host-resolver-rules=MAP lidiotproject-for.github.io ${at}, MAP gemini.google.com ${at}, MAP accounts.google.com ${at}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--user-data-dir=${dir}/profile`, '--remote-debugging-port=0',
    `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, 'about:blank'], { stdio: 'ignore', env: { ...process.env, LC_ALL: 'C.UTF-8' } });
  try {
    const port = await eventually('크롬 시작', () => fs.existsSync(`${dir}/profile/DevToolsActivePort`) && fs.readFileSync(`${dir}/profile/DevToolsActivePort`, 'utf8').split('\n')[0]);
    const targets = () => fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json());
    await eventually('도우미 시작', async () => (await targets()).some((t) => t.type === 'service_worker'));
    const app = await connect((await targets()).find((t) => t.type === 'page').webSocketDebuggerUrl);
    await app.call('Page.navigate', { url: APP });
    await eventually('앱', () => app.run("document.documentElement.dataset.geminiHelper && document.readyState === 'complete'"));
    await sleep(500);
    assert.equal(await app.run("document.querySelector('#helper').hidden"), true, '도우미가 있으면 설치 안내를 숨긴다');
    await app.run("document.querySelector('#brand').value = '나이키'; document.querySelector('#brand').dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#record').click()");
    await eventually('녹음', () => app.run("document.querySelector('#timer').textContent === '00:03'"));
    await app.run("window.said = []; new MutationObserver(() => said.push(document.querySelector('#handoff-message').textContent)).observe(document.querySelector('#handoff-message'), { childList: true }); document.querySelector('#record').click()");
    const says = (text) => eventually(`${way}: "${text}"`, () => app.run(`said.some((t) => t.includes(${JSON.stringify(text)}))`)).catch(async (e) => { throw new Error(`${e.message} ${await app.run('JSON.stringify(said)')} ${JSON.stringify(events)}`); });
    const isGemini = (t) => t.type === 'page' && /gemini|accounts/.test(t.url);
    const files = () => fs.readdirSync(downloads).filter((f) => !f.endsWith('.crdownload'));
    const windowState = async () => {
      const target = (await targets()).find(isGemini);
      return (await app.call('Browser.getWindowForTarget', { targetId: target.id })).result.bounds.windowState;
    };
    const of = (type) => events.filter((e) => e.type === type);

    if (['none', 'noPdf', 'login'].includes(way)) {
      await says({ none: '직접 올리고', noPdf: '직접 눌러', login: '열리지 않았습니다' }[way]);
      await eventually('창 띄우기', async () => (await windowState()) === 'normal');
      await eventually('녹음 파일 저장', () => files().some((f) => /^나이키_상담_.*\.mp3$/.test(f)));
      assert.equal(of('send').length, way === 'noPdf' ? 1 : 0, '파일이 안 올라가면 보내지 않는다');
      return;
    }
    await eventually('제미나이 창', async () => (await targets()).some(isGemini));
    if (way === 'input') assert.equal(await windowState(), 'minimized', '제미나이 창은 최소화된 채로 열린다');
    await says('다운로드 폴더에 저장했습니다');
    const pdf = files();
    assert.equal(pdf.length, 1, `PDF 하나만 남는다: ${pdf}`);
    assert.match(pdf[0], /^나이키_상담_\d{4}-\d\d-\d\d\.pdf$/);
    assert.match(fs.readFileSync(`${downloads}/${pdf[0]}`, 'utf8'), /^%PDF/);
    await eventually('창 닫기', async () => !(await targets()).some(isGemini));
    assert.deepEqual([of('open').length, of('file').length, of('send').length, of('send')[0].early], [1, 1, 1, false]);
    if (way === 'hidden') assert.equal(of('open')[0].seen, 'hidden');
    const [file] = of('file');
    assert.deepEqual([file.name, file.mime, file.head], [pdf[0].replace('.pdf', '.mp3'), 'audio/mpeg', 255]);
    assert.ok(of('send')[0].prompt.includes('브랜드: 나이키') && of('send')[0].prompt.includes('PDF 파일로'));
    assert.ok(!(await app.run('JSON.stringify(said)')).includes('닫혔습니다'));
  } finally {
    chrome.kill();
    server.close();
    server.closeAllConnections();
    await sleep(500);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
const ways = process.argv[2]?.split(',') ?? ['input', 'paste', 'drop', 'hidden', 'none', 'noPdf', 'login'];
const results = await Promise.allSettled(ways.map(scenario));
results.forEach((r, i) => console.log(r.status === 'fulfilled' ? 'ok  ' : 'FAIL', ways[i], r.reason?.message ?? ''));
process.exit(results.some((r) => r.status === 'rejected') ? 1 : 0);
