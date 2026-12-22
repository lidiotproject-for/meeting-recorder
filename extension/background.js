// 앱에서 받은 녹음을 최소화된 제미나이 창에 넘기고, 결과 PDF만 내려받게 한다.
// 사람이 직접 해야 할 일이 생겼을 때만 그 창을 화면에 띄운다.
const APP = 'https://lidiotproject-for.github.io/meeting-recorder/';
const GEMINI = 'https://gemini.google.com/';
const LIFE = 60 * 60 * 1000;
const START_LIMIT = 60 * 1000; // 이 안에 제미나이 화면이 응답하지 않으면 창을 띄운다
const PDF_LIMIT = 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let opened;
function open() {
  opened ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('jobs', 1);
    req.onupgradeneeded = () => { req.result.createObjectStore('jobs', { keyPath: 'id' }); req.result.createObjectStore('parts'); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opened;
}
async function run(store, mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = work(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
const jobs = () => run('jobs', 'readonly', (s) => s.getAll());
const putJob = (job) => run('jobs', 'readwrite', (s) => s.put(job));
const dropParts = (id) => run('parts', 'readwrite', (s) => s.delete(IDBKeyRange.bound([id, 0], [id, Infinity])));
async function drop(id) {
  await dropParts(id);
  await run('jobs', 'readwrite', (s) => s.delete(id));
}

// 앱 화면이 이미 닫혔으면 알릴 곳이 없으므로 넘어간다
const notify = (job, state, text) => chrome.tabs.sendMessage(job.app, { type: 'progress', id: job.id, name: job.name, state, text }).catch(() => {});

async function giveUp(job, text) {
  await drop(job.id);
  await notify(job, 'failed', text);
  await chrome.windows.update(job.window, { state: 'normal', focused: true }).catch(() => {});
}

/* 결과 PDF 내려받기. 한 번에 하나만 기다린다. */
let expecting = null;
const isResult = (item) => (/pdf/i.test(item.mime) || /\.pdf$/i.test(item.filename)) &&
  /^(blob:)?https:\/\/([\w-]+\.)*(google|googleusercontent|googleapis)\.com\//.test(item.finalUrl || item.url);

chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  if (!expecting || expecting.id !== undefined || !isResult(item)) return;
  expecting.id = item.id;
  suggest({ filename: expecting.filename, conflictAction: 'uniquify' });
});
chrome.downloads.onChanged.addListener(({ id, state }) => {
  if (!expecting || id !== expecting.id || !state) return;
  if (state.current === 'complete') expecting.settle(true);
  if (state.current === 'interrupted') expecting.settle(false);
});
async function expectPdf(name) {
  while (expecting) await sleep(500);
  const mine = { filename: name.replace(/\.mp3$/, '.pdf').replace(/[\\/:*?"<>|]/g, '_') };
  mine.saved = new Promise((resolve) => { mine.settle = (ok) => { if (expecting === mine) expecting = null; resolve(ok); }; });
  setTimeout(() => mine.settle(false), PDF_LIMIT);
  expecting = mine;
}

const fromApp = {
  async begin({ name, size, prompt, parts }) {
    for (const old of await jobs()) if (Date.now() - old.at > LIFE) await drop(old.id);
    const id = crypto.randomUUID();
    await putJob({ id, name: String(name).slice(0, 200), size: Number(size), prompt: String(prompt).slice(0, 10000), parts: Number(parts), at: Date.now() });
    return { id };
  },
  async part({ id, index, data }) { await run('parts', 'readwrite', (s) => s.put(data, [id, index])); return {}; },
  async commit({ id }, sender) {
    const job = (await jobs()).find((j) => j.id === id);
    if (!job) throw new Error('녹음을 찾지 못했습니다');
    const win = await chrome.windows.create({ url: `${GEMINI}app`, state: 'minimized' });
    const [tab] = win.tabs;
    await putJob({ ...job, app: sender.tab.id, window: win.id, tab: tab.id, openedAt: Date.now() });
    await chrome.tabs.update(tab.id, { autoDiscardable: false });
    return {};
  },
  // 앱이 주기적으로 묻는다. 로그인 화면으로 넘어가는 등 제미나이가 시작되지 않으면 창을 띄운다.
  async check({ id }) {
    const job = (await jobs()).find((j) => j.id === id);
    if (job?.openedAt && !job.claimed && Date.now() - job.openedAt > START_LIMIT) {
      await giveUp(job, '제미나이가 열리지 않았습니다. 로그인한 뒤 ‘제미나이로 자동 요약하기’를 다시 눌러 주세요');
    }
    return { running: Boolean(job) };
  },
};

// 직접 연 탭의 일감만 내준다. 사용자가 따로 연 제미나이 창은 건드리지 않는다.
const mine = async (sender) => (await jobs()).find((j) => j.tab === sender.tab.id && Date.now() - j.at < LIFE);
const need = async (sender) => {
  const job = await mine(sender);
  if (!job) throw new Error('녹음을 찾지 못했습니다');
  return job;
};
const fromGemini = {
  async claim(_, sender) {
    const job = await mine(sender);
    if (!job || job.claimed) return { job: null }; // 새로고침해도 두 번 보내지 않는다
    await putJob({ ...job, claimed: true });
    return { job };
  },
  async read({ index }, sender) {
    const job = await need(sender);
    return { data: await run('parts', 'readonly', (s) => s.get([job.id, index])) };
  },
  // 최소화된 창에서는 타이머가 느려지므로 여기서 대신 재 준다
  async wait({ ms }) { await sleep(Math.min(Number(ms) || 0, 5000)); return {}; },
  async progress({ text }, sender) { await notify(await need(sender), 'working', text); return {}; },
  async sent(_, sender) { await dropParts((await need(sender)).id); return {}; },
  async expectPdf(_, sender) { await expectPdf((await need(sender)).name); return {}; },
  async savedPdf() { return { saved: expecting ? await expecting.saved : false }; },
  async done(_, sender) {
    const job = await need(sender);
    await drop(job.id);
    await notify(job, 'done', 'PDF를 다운로드 폴더에 저장했습니다');
    await chrome.windows.remove(job.window);
    return {};
  },
  async stuck({ text }, sender) { await giveUp(await need(sender), text); return {}; },
};

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const job = (await jobs()).find((j) => j.tab === tabId);
  if (!job) return;
  await drop(job.id);
  await notify(job, 'failed', '작업하던 제미나이 창이 닫혔습니다. ‘제미나이로 자동 요약하기’를 다시 눌러 주세요');
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const table = sender.url?.startsWith(APP) ? fromApp : sender.url?.startsWith(GEMINI) ? fromGemini : {};
  if (!sender.tab || !Object.hasOwn(table, message.type)) return false;
  table[message.type](message, sender).then((r) => reply({ ok: true, ...r }), (err) => reply({ ok: false, error: err.message }));
  return true;
});
