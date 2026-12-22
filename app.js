import { buildPrompt, fileName, formatDate, formatDuration, KINDS, makeTitle, WARN_SECONDS } from './lib.js';
import * as db from './db.js';
import { startRecorder } from './recorder.js';

const $ = (id) => document.getElementById(id);
const LOCK = 'meeting-recording';
const KIND_KEY = 'recording-kind';
const OPEN_DELAY = 1200; // 파일 저장이 시작된 뒤 제미나이로 넘어간다
const ios = /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const computer = !ios && !/Android|Mobile/.test(navigator.userAgent);
const mac = computer && /Mac/.test(navigator.userAgent);

/* ---------- 파일 이름 ---------- */
const readName = () => ({
  kind: document.querySelector('[name=kind]:checked').value,
  brand: $('brand').value.trim(),
  topic: $('topic').value.trim(),
});

function drawName() {
  const name = readName();
  $('topic-label').textContent = `${name.kind} 내용`;
  $('preview').textContent = `${makeTitle(name, live?.meeting.startedAt ?? Date.now())}.mp3`;
}
$('name-form').oninput = () => {
  localStorage.setItem(KIND_KEY, readName().kind);
  drawName();
};
$('name-form').onsubmit = (e) => { e.preventDefault(); document.activeElement.blur(); };

/* ---------- 녹음 ---------- */
let live = null; // { recorder, meeting, seconds, paused, releaseLock }
let busy = false;
let wakeLock = null;

const setStatus = (text) => { $('status').textContent = text; };

function drawTime(seconds) {
  const text = formatDuration(seconds);
  $('timer').textContent = $('blackout-time').textContent = text;
  $('timer').classList.toggle('long', text.length > 5);
}

function drawControls() {
  const on = Boolean(live);
  $('stage').classList.toggle('on', on);
  $('record').setAttribute('aria-label', on ? '녹음 끝내기' : '녹음 시작');
  $('dim').hidden = !on || computer;
  $('resume').hidden = !live?.paused;
  if (!on) { $('blackout').hidden = true; $('meter').firstElementChild.style.transform = ''; }
}

const runningText = () =>
  live.seconds >= WARN_SECONDS
    ? '곧 3시간입니다. 제미나이 한도를 넘지 않게 끝내고 새로 녹음하세요'
    : computer ? '녹음 중 · 컴퓨터가 잠자기로 들어가거나 이 창을 닫으면 끊깁니다'
      : '녹음 중 · 화면을 끄거나 다른 앱으로 가면 끊길 수 있습니다';

async function keepScreenOn() {
  if (!live || document.visibilityState !== 'visible' || !navigator.wakeLock) return;
  try { wakeLock = await navigator.wakeLock.request('screen'); }
  catch (err) { console.warn('화면 켜짐 유지 실패', err); }
}

// 다른 창이 녹음 중인 것을 '중단된 녹음'으로 오해하지 않도록 잠금을 잡는다
function holdLock() {
  if (!navigator.locks) return () => {};
  let release;
  const held = new Promise((r) => { release = r; });
  navigator.locks.request(LOCK, () => held);
  return release;
}

function onLevel(level, seconds) {
  if (!live) return;
  const before = live.seconds;
  live.seconds += seconds;
  drawTime(live.seconds);
  $('meter').firstElementChild.style.transform = `scaleX(${level})`;
  if (before < WARN_SECONDS && live.seconds >= WARN_SECONDS) setStatus(runningText());
}

function onState(state) {
  if (!live) return;
  live.paused = state !== 'running';
  setStatus(live.paused ? '녹음이 멈춰 있습니다. 계속하려면 ‘계속 녹음’을 누르세요' : runningText());
  if (live.paused) $('blackout').hidden = true;
  drawControls();
}

async function begin() {
  const startedAt = Date.now();
  const name = readName();
  const meeting = { id: crypto.randomUUID(), ...name, title: makeTitle(name, startedAt), startedAt, seconds: 0, status: 'recording' };
  $('handoff').hidden = true;
  setStatus('마이크를 준비하고 있습니다');
  navigator.storage?.persist?.().catch(() => {});
  const session = { meeting, seconds: 0, paused: false, releaseLock: holdLock() };
  try {
    await db.saveMeeting(meeting);
    session.recorder = await startRecorder({
      onLevel,
      onState,
      onChunk: async (data, seconds) => {
        session.meeting = { ...session.meeting, seconds };
        await db.appendChunk(session.meeting, data);
      },
      onError: (err) => { console.error(err); if (live === session) end(`녹음이 중단되었습니다: ${err.message}`); },
    });
  } catch (err) {
    session.releaseLock();
    await db.deleteMeeting(meeting.id).catch(console.error);
    throw err;
  }
  live = session;
  drawTime(0);
  setStatus(runningText());
  drawControls();
  keepScreenOn();
}

async function end(problem) {
  const session = live;
  if (!session) return;
  live = null;
  drawControls();
  setStatus('저장하고 있습니다');
  let failure = problem;
  try { await session.recorder.stop(); }
  catch (err) { console.error(err); failure ??= `마지막 부분을 저장하지 못했습니다: ${err.message}`; }
  // 이름은 녹음 중에도 고칠 수 있으므로 끝낼 때의 입력으로 정한다
  const saved = await nameNow(session.meeting);
  try { await db.saveMeeting({ ...saved, status: 'saved' }); }
  catch (err) { console.error(err); failure ??= '저장 공간을 확인해 주세요'; }
  session.releaseLock();
  wakeLock?.release().catch(() => {});
  drawTime(0);
  setStatus(failure ?? '버튼을 누르면 녹음을 시작합니다');
  $('brand').value = $('topic').value = '';
  drawName();
  await drawList();
  await handOff(saved, !failure);
}

async function nameNow(meeting) {
  const name = readName();
  const others = (await db.listMeetings()).filter((m) => m.id !== meeting.id).map((m) => m.title);
  return { ...meeting, ...name, title: makeTitle(name, meeting.startedAt, others) };
}

function startErrorMessage(err) {
  if (err.name === 'NotAllowedError') return '마이크 권한이 꺼져 있습니다. ' + (computer ? '주소창 옆 아이콘이나 컴퓨터의 개인정보 설정에서 마이크를 허용해 주세요' : '휴대폰 설정에서 이 앱(브라우저)의 마이크를 허용해 주세요');
  if (err.name === 'NotFoundError') return '마이크를 찾을 수 없습니다';
  if (err.name === 'NotReadableError') return '다른 앱이 마이크를 쓰고 있습니다. 통화나 녹음 앱을 끄고 다시 눌러 주세요';
  return `녹음을 시작하지 못했습니다: ${err.message}`;
}

$('record').onclick = async () => {
  if (busy) return;
  busy = true;
  try { await (live ? end() : begin()); }
  catch (err) { console.error(err); setStatus(startErrorMessage(err)); drawControls(); }
  finally { busy = false; }
};
$('resume').onclick = () => live?.recorder.resume().catch((err) => setStatus(`다시 시작하지 못했습니다: ${err.message}`));
$('dim').onclick = () => { $('blackout').hidden = false; };
$('blackout').onclick = () => { $('blackout').hidden = true; };
document.addEventListener('visibilitychange', keepScreenOn);
window.addEventListener('beforeunload', (e) => { if (live) e.preventDefault(); });

/* ---------- 제미나이로 넘기기 ---------- */
let handed = null; // 방금 끝낸 녹음 { meeting, file }

const say = (text) => { $('handoff-message').textContent = text; };
const audioFile = async (m) => new File([await db.loadAudio(m.id)], fileName(m, 'mp3'), { type: 'audio/mpeg' });
const copyPrompt = (m) => navigator.clipboard.writeText(buildPrompt(m)).then(() => true, () => false);

/** 저장을 시작했으면 true. 아이폰은 공유 창의 '파일에 저장'이 가장 확실하다. */
async function saveFile(file) {
  if (ios && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; }
    catch (err) { console.warn('공유 창', err); return false; }
  }
  const url = URL.createObjectURL(file);
  Object.assign(document.createElement('a'), { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}

// 컴퓨터용 도우미(확장 프로그램)가 있으면 제미나이에 올리고 전송하는 일까지 맡긴다
const HELPER_VERSION = '1.1.0'; // 이보다 낮은 도우미는 새로 받게 한다
const hasHelper = () => (document.documentElement.dataset.geminiHelper ?? '').localeCompare(HELPER_VERSION, 'en', { numeric: true }) >= 0;
const HELPER_LIMIT = 60000;

function sendToHelper({ meeting, file }) {
  return new Promise((resolve, reject) => {
    const done = (error) => {
      clearTimeout(timer);
      window.removeEventListener('message', listen);
      if (error) reject(new Error(error)); else resolve();
    };
    const listen = (e) => { if (e.source === window && e.data?.type === 'gemini-helper:result') done(e.data.error); };
    const timer = setTimeout(() => done('도우미가 응답하지 않습니다'), HELPER_LIMIT);
    window.addEventListener('message', listen);
    window.postMessage({ type: 'gemini-helper:send', file, prompt: buildPrompt(meeting) }, location.origin);
  });
}

// 도우미가 보내는 진행 상황. 그 사이 다른 녹음을 열었으면 파일 이름을 함께 보여 준다.
window.addEventListener('message', (e) => {
  if (e.source !== window || e.data?.type !== 'gemini-helper:progress' || !handed) return;
  const { name, state, text } = e.data;
  const current = handed.file.name === name;
  if (!current && state === 'working') return;
  say(current ? text : `${name}: ${text}`);
  // 직접 올려야 할 때만 녹음 파일을 다운로드 폴더에 꺼내 준다
  if (current && state === 'failed') saveFile(handed.file);
});

async function automate() {
  say('요약을 준비하는 중입니다');
  try { await sendToHelper(handed); }
  catch (err) { console.warn('도우미 실패', err); $('handoff').querySelector('ol').hidden = false; saveFile(handed.file); say('자동으로 보내지 못했습니다. 위 순서대로 직접 올려 주세요. 앱을 새로고침하면 다시 될 수 있습니다'); }
}

async function handOff(meeting, automatic) {
  const file = await audioFile(meeting);
  if (!file.size) return;
  handed = { meeting, file };
  $('saved-name').textContent = file.name;
  $('step-save').textContent = ios ? '파일 저장을 누르고 ‘파일에 저장’을 고릅니다.' : '녹음 파일은 다운로드 폴더에 저장됩니다.';
  $('save-file').textContent = ios ? '파일 저장' : hasHelper() ? '녹음 파일 저장' : '파일 다시 저장';
  say('');
  $('handoff').querySelector('ol').hidden = hasHelper();
  $('open-gemini').textContent = hasHelper() ? '제미나이로 자동 요약하기' : '문구 복사하고 제미나이 열기';
  $('handoff').hidden = false;
  $('handoff').scrollIntoView({ block: 'start' });
  if (!automatic) return;
  const copied = await copyPrompt(meeting);
  if (hasHelper()) return void automate();
  const saved = await saveFile(file);
  if (!copied) say('아래 버튼을 눌러야 요청 문구가 복사됩니다');
  // 아이폰은 자동으로 여는 것을 막으므로 버튼으로 연다
  if (saved && copied && !ios) setTimeout(() => window.open($('open-gemini').href, '_blank', 'noopener'), OPEN_DELAY);
}

$('save-file').onclick = async () => { if (await saveFile(handed.file) && !hasHelper()) say('저장한 파일을 제미나이에 올려 주세요'); };
$('open-gemini').onclick = async (e) => {
  if (hasHelper()) { e.preventDefault(); await copyPrompt(handed.meeting); await automate(); return; }
  say((await copyPrompt(handed.meeting)) ? '문구를 복사했습니다. 입력창에 붙여넣으세요' : '문구를 복사하지 못했습니다');
};

/* ---------- 목록 ---------- */
function row(m) {
  const add = (tag, text, cls = '') => Object.assign(document.createElement(tag), { textContent: text, className: cls });
  const button = (text, cls, onclick) => Object.assign(add('button', text, cls), { onclick });
  const li = document.createElement('li');
  li.append(add('b', m.title), add('span', `${formatDate(m.startedAt)} · ${formatDuration(m.seconds)}`));
  const actions = document.createElement('div');
  if (!m.audioDropped) actions.append(button('열기', 'get', () => handOff(m, false)));
  // 이전 버전에서 앱이 만든 PDF도 계속 받을 수 있게 한다
  if (m.pdf) actions.append(button('PDF 받기', '', () => saveFile(new File([m.pdf], fileName(m, 'pdf'), { type: 'application/pdf' }))));
  actions.append(button('삭제', 'plain', (e) => removeRow(m.id, e.target)));
  li.append(actions);
  return li;
}

async function removeRow(id, button) {
  // 실수로 지우지 않도록 두 번 눌러야 지운다
  if (!button.dataset.sure) { button.dataset.sure = '1'; button.textContent = '정말 삭제'; return; }
  await db.deleteMeeting(id);
  if (handed?.meeting.id === id) { handed = null; $('handoff').hidden = true; }
  await drawList();
}

async function drawList() {
  const meetings = (await db.listMeetings()).filter((m) => m.status !== 'recording');
  $('empty').hidden = meetings.length > 0;
  $('list').replaceChildren(...meetings.map(row));
}

async function recoverInterrupted() {
  const recover = async () => {
    for (const m of await db.listMeetings()) {
      if (m.status !== 'recording') continue;
      if (m.seconds > 0) await db.saveMeeting({ ...m, status: 'saved', title: `${m.title}_중단됨` });
      else await db.deleteMeeting(m.id);
    }
  };
  if (!navigator.locks) return recover();
  return navigator.locks.request(LOCK, { ifAvailable: true }, (lock) => (lock ? recover() : undefined));
}

/* ---------- 설치 ---------- */
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
if (!installed) {
  $('install').hidden = false;
  if (computer) $('install-title').textContent = '컴퓨터에 설치하기';
  const safari = mac && !/Chrome|Firefox/.test(navigator.userAgent);
  $('install-text').textContent = safari ? 'Safari 메뉴에서 파일 → ‘Dock에 추가’를 누르세요.'
    : computer ? 'Chrome이나 Edge 주소창 오른쪽의 설치 아이콘을 누르세요. 아래에 버튼이 보이면 그 버튼을 눌러도 됩니다.'
    : ios
    ? 'Safari에서 공유 버튼 → ‘홈 화면에 추가’를 누르세요. 그다음 홈 화면의 아이콘으로 열어 주세요.'
    : 'Chrome 메뉴(⋮) → ‘홈 화면에 추가’ 또는 ‘앱 설치’를 누르세요.';
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  $('install-button').hidden = false;
  $('install-button').onclick = () => { e.prompt(); $('install-button').hidden = true; };
});
window.addEventListener('appinstalled', () => { $('install').hidden = true; });

navigator.serviceWorker?.register('sw.js').catch((err) => console.error('오프라인 준비 실패', err));
localStorage.removeItem('gemini-key'); // 이전 버전이 저장한 키는 더 이상 쓰지 않으므로 지운다
const lastKind = localStorage.getItem(KIND_KEY);
if (KINDS.includes(lastKind)) document.querySelector(`[name=kind][value="${lastKind}"]`).checked = true;
$('helper').hidden = !computer || hasHelper();
if (computer) $('paste-how').textContent = `입력창을 누르고 ${mac ? '⌘V' : 'Ctrl+V'}로`;
drawName();
recoverInterrupted().then(drawList).catch((err) => { console.error(err); setStatus('저장된 녹음을 불러오지 못했습니다'); });
