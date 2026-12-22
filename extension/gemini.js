// 도우미가 연 최소화된 제미나이 창에서 녹음 파일과 요청 문구를 넣어 전송하고 PDF를 받는다.
// 제미나이 화면이 바뀌면 아래 SELECTORS만 고치면 된다. 확신이 없으면 전송하지 않고 멈춘다.
const SELECTORS = {
  editor: 'rich-textarea [role="textbox"][contenteditable="true"], [role="textbox"][contenteditable="true"]',
  inputArea: 'input-container, .input-area-container, form',
  attachment: 'uploader-file-preview, [class*="file-preview"], [class*="attachment"], [data-test-id*="file-preview"]',
  busy: '[role="progressbar"], mat-spinner, mat-progress-spinner, .gem-attachment-content.loading',
  failed: 'uploader-file-preview [class*="error"]',
  send: '.send-button.submit button, button.send-button, button[aria-label*="메시지 보내기"], button[aria-label*="Send message" i], button[aria-label="보내기"], button[aria-label="전송"]',
  answer: 'model-response, [data-test-id="model-response"]',
};
const MINUTE = 60 * 1000;
const QUIET_LIMIT = 4 * MINUTE; // 답변이 이만큼 그대로인데 PDF가 없으면 끝난 것으로 본다
const sleep = (ms) => ask({ type: 'wait', ms }).catch(() => new Promise((r) => setTimeout(r, ms)));
const visible = (el) => Boolean(el?.getClientRects().length);
const find = (selector, root = document) => [...root.querySelectorAll(selector)].find(visible);

async function until(test, limit, step = 300) {
  for (const end = Date.now() + limit; Date.now() < end; await sleep(step)) {
    const value = test();
    if (value) return value;
  }
  return null;
}
async function ask(message) {
  const res = await chrome.runtime.sendMessage(message);
  if (!res?.ok) throw new Error(res?.error ?? '도우미가 응답하지 않습니다');
  return res;
}

let banner;
function tell(text) {
  ask({ type: 'progress', text }).catch(() => {});
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'meeting-helper';
    banner.setAttribute('role', 'status');
    banner.style.cssText = 'position:fixed;z-index:99999;top:16px;left:50%;transform:translateX(-50%);max-width:min(560px,90vw);background:#000;color:#fff;padding:14px 20px;font:600 15px/1.5 sans-serif;cursor:pointer';
    banner.title = '누르면 닫힙니다';
    banner.onclick = () => { banner.remove(); banner = null; };
    document.body.append(banner);
  }
  banner.textContent = text;
}

async function loadFile(job) {
  const chunks = [];
  for (let index = 0; index < job.parts; index++) {
    const { data } = await ask({ type: 'read', index });
    chunks.push(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
  }
  const file = new File(chunks, job.name, { type: 'audio/mpeg' });
  if (file.size !== job.size) throw new Error('녹음 파일을 온전히 읽지 못했습니다');
  return file;
}

// 제미나이는 준비되거나 파일을 받을 때 입력창을 새 요소로 바꾸므로, 쓸 때마다 다시 찾는다
const currentEditor = () => find(SELECTORS.editor);
const inputArea = () => {
  const editor = currentEditor();
  return editor?.closest(SELECTORS.inputArea) ?? editor?.parentElement?.parentElement ?? document.body;
};

function attached(name) {
  const stem = name.replace(/\.mp3$/, '');
  const area = inputArea();
  const editor = currentEditor();
  if (find(SELECTORS.attachment, area)) return true;
  return [...area.querySelectorAll('*')].some((el) => !editor?.contains(el) && visible(el) &&
    [el.title, el.getAttribute('aria-label'), el.childElementCount ? '' : el.textContent].some((t) => t?.includes(stem)));
}

async function attach(file) {
  const data = () => { const d = new DataTransfer(); d.items.add(file); return d; };
  const ways = [
    () => {
      const inputs = [...document.querySelectorAll('input[type="file"]')];
      const input = inputs.find((i) => /mp3|audio/.test(i.accept)) ?? inputs.find((i) => !/image|video/.test(i.accept));
      if (!input) return;
      input.files = data().files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    },
    (editor) => editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data(), bubbles: true, cancelable: true })),
    (editor) => ['dragenter', 'dragover', 'drop'].forEach((type) => editor.dispatchEvent(new DragEvent(type, { dataTransfer: data(), bubbles: true, cancelable: true }))),
  ];
  for (const way of ways) {
    const editor = await until(currentEditor, 5000);
    if (!editor) return false;
    editor.focus();
    way(editor);
    if (await until(() => attached(file.name), 5000)) return true;
  }
  return false;
}

async function typePrompt(prompt) {
  const editor = await until(currentEditor, 5000);
  if (!editor) return false;
  editor.focus();
  document.execCommand('insertText', false, prompt);
  // 제미나이가 "1." 같은 번호를 목록으로 바꾸므로 글자가 똑같지는 않다
  const squash = (t) => t.replace(/\s+/g, '');
  return until(() => {
    const typed = squash(currentEditor()?.innerText ?? '');
    return typed.includes(squash(prompt).slice(0, 40)) && typed.length > squash(prompt).length * 0.8;
  }, 5000);
}

const usable = (b) => b && !b.disabled && b.getAttribute('aria-disabled') !== 'true';
async function waitToSend() {
  let calm = 0;
  // 파일이 다 올라가고 전송 버튼이 2초 동안 그대로 켜져 있을 때만 보낸다
  return until(() => {
    if (find(SELECTORS.failed)) return 'failed';
    const button = find(SELECTORS.send);
    calm = usable(button) && !find(SELECTORS.busy, inputArea()) ? calm + 1 : 0;
    return calm > 6 ? button : null;
  }, 15 * MINUTE);
}

const pdfButton = () => {
  const last = [...document.querySelectorAll(SELECTORS.answer)].at(-1);
  if (!last || !/pdf/i.test(last.textContent)) return null;
  return [...last.querySelectorAll('button, a')].find((b) => visible(b) && usable(b) && /다운로드|download/i.test(`${b.getAttribute('aria-label') ?? ''} ${b.textContent}`));
};

async function work(job) {
  tell('녹음을 제미나이에 올리는 중입니다');
  if (!(await until(currentEditor, 5 * MINUTE))) throw new Error('제미나이 입력창을 찾지 못했습니다. 로그인되어 있는지 확인해 주세요');
  const file = await loadFile(job);
  await sleep(1500); // 화면이 다 준비되기 전에 넣은 파일은 버려질 수 있다
  if (!(await attach(file))) {
    await typePrompt(job.prompt);
    throw new Error('파일을 자동으로 올리지 못했습니다. 다운로드 폴더의 파일을 직접 올리고 전송해 주세요');
  }
  if (!(await typePrompt(job.prompt))) throw new Error('요청 문구를 넣지 못했습니다. Ctrl+V로 붙여넣고 전송해 주세요');
  tell('파일이 다 올라가기를 기다리는 중입니다');
  const button = await waitToSend();
  if (button === 'failed') throw new Error('제미나이가 파일을 받지 않았습니다. 로그인되어 있는지 확인하고 파일을 직접 올려 주세요');
  if (!button) throw new Error('파일이 다 올라가면 전송 버튼을 눌러 주세요');
  await ask({ type: 'sent' });
  const answers = document.querySelectorAll(SELECTORS.answer).length;
  button.click();
  tell('제미나이가 듣고 요약하는 중입니다. 몇 분 걸릴 수 있습니다');
  if (!(await waitForPdf(answers))) throw new Error('PDF를 찾지 못했습니다. 답변에 PDF가 있으면 직접 받고, 없으면 "PDF 파일로 만들어 줘"라고 요청해 주세요');
  tell('PDF를 내려받는 중입니다');
  await sleep(1500);
  await ask({ type: 'expectPdf' });
  pdfButton()?.click();
  const { saved } = await ask({ type: 'savedPdf' });
  if (!saved) throw new Error('PDF가 자동으로 받아지지 않았습니다. 답변의 PDF를 직접 눌러 주세요');
  await ask({ type: 'done' });
}

async function waitForPdf(answers) {
  let text = '';
  let changed = Date.now();
  const result = await until(() => {
    const all = document.querySelectorAll(SELECTORS.answer);
    if (all.length <= answers) return null;
    if (pdfButton()) return 'ready';
    const now = [...all].at(-1).textContent;
    if (now !== text) { text = now; changed = Date.now(); }
    return Date.now() - changed > QUIET_LIMIT ? 'none' : null;
  }, 25 * MINUTE, 1000);
  return result === 'ready';
}

(async () => {
  let job = null;
  for (let i = 0; i < 4 && !job; i++) { // 탭이 등록되기 전에 화면이 먼저 뜰 수 있다
    job = (await ask({ type: 'claim' }).catch(() => ({}))).job;
    if (!job) await sleep(700);
  }
  if (!job) return;
  try { await work(job); } catch (err) {
    tell(err.message);
    await ask({ type: 'stuck', text: err.message });
  }
})();
