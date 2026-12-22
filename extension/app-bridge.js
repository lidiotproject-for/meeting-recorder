// 녹음 앱 화면과 도우미를 잇는다
const PART = 3 * 1024 * 1024; // 3의 배수라야 조각을 이어 붙일 수 있다
const LIMIT = 200 * 1024 * 1024;

document.documentElement.dataset.geminiHelper = chrome.runtime.getManifest().version;

async function ask(message) {
  const res = await chrome.runtime.sendMessage(message);
  if (!res?.ok) throw new Error(res?.error ?? '도우미가 응답하지 않습니다');
  return res;
}
const toBase64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

async function send({ file, prompt }) {
  if (!(file instanceof Blob) || !file.size || file.size > LIMIT) throw new Error('보낼 수 없는 파일입니다');
  const parts = Math.ceil(file.size / PART);
  const { id } = await ask({ type: 'begin', name: file.name, size: file.size, prompt, parts });
  for (let index = 0; index < parts; index++) {
    await ask({ type: 'part', id, index, data: await toBase64(file.slice(index * PART, (index + 1) * PART)) });
  }
  await ask({ type: 'commit', id });
  watch(id);
}

// 도우미가 잠들지 않게 하면서, 제미나이가 시작됐는지도 확인한다
function watch(id) {
  const timer = setInterval(async () => {
    const running = await ask({ type: 'check', id }).then((r) => r.running, () => false);
    if (!running) clearInterval(timer);
  }, 15000);
}

chrome.runtime.onMessage.addListener(({ type, name, state, text }) => {
  if (type === 'progress') window.postMessage({ type: 'gemini-helper:progress', name, state, text }, location.origin);
});

window.addEventListener('message', async (e) => {
  if (e.source !== window || e.origin !== location.origin || e.data?.type !== 'gemini-helper:send') return;
  let error = null;
  try { await send(e.data); } catch (err) { error = err.message; }
  window.postMessage({ type: 'gemini-helper:result', error }, location.origin);
});
