// 앱에서 받은 녹음을 잠시 보관했다가, 직접 연 제미나이 탭에만 넘겨준다
const APP = 'https://lidiotproject-for.github.io/meeting-recorder/';
const GEMINI = 'https://gemini.google.com/';
const LIFE = 60 * 60 * 1000;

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
async function drop(id) {
  await run('parts', 'readwrite', (s) => s.delete(IDBKeyRange.bound([id, 0], [id, Infinity])));
  await run('jobs', 'readwrite', (s) => s.delete(id));
}

const fromApp = {
  async begin({ name, size, prompt, parts }) {
    for (const old of await jobs()) if (Date.now() - old.at > LIFE) await drop(old.id);
    const id = crypto.randomUUID();
    await putJob({ id, name: String(name).slice(0, 200), size: Number(size), prompt: String(prompt).slice(0, 10000), parts: Number(parts), at: Date.now() });
    return { id };
  },
  async part({ id, index, data }) { await run('parts', 'readwrite', (s) => s.put(data, [id, index])); return {}; },
  async commit({ id }) {
    const job = (await jobs()).find((j) => j.id === id);
    if (!job) throw new Error('녹음을 찾지 못했습니다');
    const tab = await chrome.tabs.create({ url: `${GEMINI}app` });
    await putJob({ ...job, tab: tab.id });
    return {};
  },
};

// 직접 연 탭의 일감만 내준다. 사용자가 따로 연 제미나이 창은 건드리지 않는다.
const mine = async (sender) => (await jobs()).find((j) => j.tab === sender.tab.id && Date.now() - j.at < LIFE);
const fromGemini = {
  async claim(_, sender) { return { job: (await mine(sender)) ?? null }; },
  async read({ index }, sender) {
    const job = await mine(sender);
    if (!job) throw new Error('녹음을 찾지 못했습니다');
    return { data: await run('parts', 'readonly', (s) => s.get([job.id, index])) };
  },
  async finish(_, sender) { const job = await mine(sender); if (job) await drop(job.id); return {}; },
};

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const table = sender.url?.startsWith(APP) ? fromApp : sender.url?.startsWith(GEMINI) ? fromGemini : {};
  if (!sender.tab || !Object.hasOwn(table, message.type)) return false;
  table[message.type](message, sender).then((r) => reply({ ok: true, ...r }), (err) => reply({ ok: false, error: err.message }));
  return true;
});
