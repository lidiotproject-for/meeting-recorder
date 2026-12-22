import { defaultTitle, fileName, formatDate, formatDuration, WARN_SECONDS } from './lib.js';
import * as db from './db.js';
import { startRecorder } from './recorder.js';
import { checkKey, deleteRemote, uploadAudio, writeMinutes } from './gemini.js';
import { buildPdf } from './pdf.js';

const $ = (id) => document.getElementById(id);
const LOCK = 'meeting-recording';
const KEY_NAME = 'gemini-key';
const HOUR = 60 * 60 * 1000;
const REMOTE_LIFE = 40 * HOUR; // 구글 보관 48시간보다 짧게 잡는다
const KEEP_AUDIO = 30 * 24 * HOUR;

const getKey = () => localStorage.getItem(KEY_NAME);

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
  $('dim').hidden = !on;
  $('resume').hidden = !live?.paused;
  if (!on) { $('blackout').hidden = true; $('meter').firstElementChild.style.transform = ''; }
}

const runningText = () =>
  live.seconds >= WARN_SECONDS
    ? '곧 3시간입니다. 제미나이 한도를 넘지 않게 끝내고 새로 녹음하세요'
    : '녹음 중 · 화면을 끄거나 다른 앱으로 가면 끊길 수 있습니다';

async function keepScreenOn() {
  if (!(live || working) || document.visibilityState !== 'visible' || !navigator.wakeLock) return;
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
  const meeting = { id: crypto.randomUUID(), title: defaultTitle(startedAt), startedAt, seconds: 0, status: 'recording', auto: true };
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
  try { await db.saveMeeting({ ...session.meeting, status: 'saved' }); }
  catch (err) { console.error(err); failure ??= '저장 공간을 확인해 주세요'; }
  session.releaseLock();
  drawTime(0);
  setStatus(failure ?? '저장했습니다. 회의록을 만들고 있으니 화면을 켜 두세요');
  await drawList();
  work();
}

function startErrorMessage(err) {
  if (err.name === 'NotAllowedError') return '마이크 권한이 꺼져 있습니다. 휴대폰 설정에서 이 앱(브라우저)의 마이크를 허용해 주세요';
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

/* ---------- 회의록 만들기 ---------- */
let working = null; // { id, text }

function progress(text) {
  working = { ...working, text };
  const cell = document.querySelector(`[data-id="${working.id}"] .state`);
  if (cell) cell.textContent = text;
}

async function makeMinutes(id) {
  let meeting = await db.getMeeting(id);
  const save = async (change) => { meeting = { ...meeting, ...change }; await db.saveMeeting(meeting); };
  const key = getKey();
  let minutes = typeof meeting.minutes === 'string' && meeting.minutes ? { text: meeting.minutes } : meeting.minutes;
  if (!minutes) {
    if (!meeting.remote || Date.now() - meeting.remote.at > REMOTE_LIFE) {
      progress('녹음을 보내는 중');
      const blob = await db.loadAudio(id);
      if (!blob.size) throw Object.assign(new Error('녹음 내용이 비어 있습니다'), { permanent: true });
      const file = await uploadAudio(key, blob, (r) => progress(`녹음을 보내는 중 ${Math.round(r * 100)}%`));
      await save({ remote: { ...file, at: Date.now() } });
    }
    progress('회의록을 쓰는 중');
    try { minutes = await writeMinutes(key, meeting, meeting.remote); }
    catch (err) {
      // 구글에 올린 파일이 이미 지워졌으면 다음 시도에서 새로 올린다
      if (err.status >= 400 && err.status < 500 && err.status !== 429) await save({ remote: undefined });
      throw err;
    }
    await save({ minutes, title: minutes.title || meeting.title });
    deleteRemote(key, meeting.remote.name).catch((err) => console.warn('구글 임시 파일 삭제 실패', err));
  }
  progress('PDF를 만드는 중');
  await save({ pdf: await buildPdf(meeting, minutes), madeAt: Date.now(), error: undefined, remote: undefined });
}

const waiting = (m) => m.status === 'saved' && m.auto && !m.pdf && !m.error;

async function runQueue() {
  // 녹음 중에는 녹음에 집중한다. 끝나면 이어서 처리한다.
  while (!live && getKey() && navigator.onLine) {
    const next = (await db.listMeetings()).filter(waiting).at(-1);
    if (!next) break;
    working = { id: next.id, text: '준비 중' };
    keepScreenOn();
    await drawList();
    try { await makeMinutes(next.id); }
    catch (err) {
      console.warn('회의록 실패', err);
      if (err.badKey) { showConnect('연결 키가 맞지 않습니다. 새 키를 넣어 주세요'); break; }
      await db.saveMeeting({ ...(await db.getMeeting(next.id)), error: err.message, permanent: Boolean(err.permanent) });
    } finally { working = null; }
    if (!live) setStatus('버튼을 누르면 녹음을 시작합니다');
    await drawList();
  }
  await drawList();
}

let queue = null;
let again = false; // 처리 도중 새 일이 들어오면 끝난 뒤 한 번 더 돈다
function work() {
  if (queue) { again = true; return queue; }
  const locked = () => (navigator.locks ? navigator.locks.request('meeting-minutes', { ifAvailable: true }, (l) => (l ? runQueue() : undefined)) : runQueue());
  queue = locked()
    .catch((err) => { console.error(err); setStatus('회의록을 저장하지 못했습니다. 저장 공간을 확인해 주세요'); })
    .finally(() => {
      queue = null;
      if (again) { again = false; work(); }
      else if (!live) wakeLock?.release().catch(() => {});
    });
  return queue;
}
window.addEventListener('online', () => work());

/* ---------- 목록 ---------- */
const ios = /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

async function getPdf(meeting) {
  const file = new File([meeting.pdf], fileName(meeting, 'pdf'), { type: 'application/pdf' });
  // 아이폰은 공유 창의 '파일에 저장'이 가장 확실하다
  if (ios && navigator.canShare?.({ files: [file] })) {
    try { return await navigator.share({ files: [file] }); }
    catch (err) { if (err.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file);
  Object.assign(document.createElement('a'), { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function retry(id) {
  const m = await db.getMeeting(id);
  await db.saveMeeting({ ...m, auto: true, error: undefined });
  await drawList();
  work();
}

function stateText(m) {
  if (working?.id === m.id) return working.text;
  if (m.error) return m.error;
  if (!m.auto) return '';
  if (!getKey()) return '제미나이를 연결하면 만들어집니다';
  return navigator.onLine ? '차례를 기다리는 중' : '인터넷에 연결되면 만들어집니다';
}

function row(m) {
  const add = (tag, text, cls = '') => Object.assign(document.createElement(tag), { textContent: text, className: cls });
  const button = (text, cls, onclick) => Object.assign(add('button', text, cls), { onclick });
  const li = document.createElement('li');
  li.dataset.id = m.id;
  li.append(add('b', m.title), add('span', `${formatDate(m.startedAt)} · ${formatDuration(m.seconds)}`));
  const actions = document.createElement('div');
  if (m.pdf) actions.append(button('PDF 받기', 'get', () => getPdf(m)));
  else {
    const idle = working?.id !== m.id && (m.error || !m.auto);
    li.append(add('span', stateText(m), m.error && idle ? 'state bad' : 'state'));
    if (idle) actions.append(button(m.error ? '다시 시도' : 'PDF 만들기', '', () => retry(m.id)), button('삭제', 'plain', (e) => removeRow(m.id, e.target)));
  }
  li.append(actions);
  return li;
}

async function removeRow(id, button) {
  // 실수로 지우지 않도록 두 번 눌러야 지운다
  if (!button.dataset.sure) { button.dataset.sure = '1'; button.textContent = '정말 삭제'; return; }
  await db.deleteMeeting(id);
  await drawList();
}

async function drawList() {
  const meetings = (await db.listMeetings()).filter((m) => m.status !== 'recording');
  $('empty').hidden = meetings.length > 0;
  $('list').replaceChildren(...meetings.map(row));
}

async function cleanUp() {
  const recover = async () => {
    for (const m of await db.listMeetings()) {
      if (m.status !== 'recording') continue;
      if (m.seconds > 0) await db.saveMeeting({ ...m, status: 'saved', title: `${m.title} (중단됨)` });
      else await db.deleteMeeting(m.id);
    }
  };
  if (!navigator.locks) await recover();
  else await navigator.locks.request(LOCK, { ifAvailable: true }, (lock) => (lock ? recover() : undefined));
  for (const m of await db.listMeetings()) {
    // 연결 문제로 멈춘 것은 앱을 다시 열 때 저절로 이어서 한다
    if (m.error && !m.permanent) await db.saveMeeting({ ...m, error: undefined });
    if (m.pdf && !m.audioDropped && Date.now() - m.madeAt > KEEP_AUDIO) await db.dropAudio(m);
  }
}

/* ---------- 연결 ---------- */
function showConnect(message = '') {
  $('connect').hidden = false;
  $('recorder').hidden = !getKey();
  $('foot').hidden = !getKey();
  $('key-message').textContent = message;
}
function showRecorder() {
  $('connect').hidden = true;
  $('recorder').hidden = $('foot').hidden = false;
}
$('change-key').onclick = () => { showConnect(); $('key').focus(); };
$('key-form').onsubmit = async (e) => {
  e.preventDefault();
  const key = $('key').value.trim();
  if (!/^[\x21-\x7e]{20,200}$/.test(key)) { $('key-message').textContent = '키 전체를 다시 복사해 붙여넣어 주세요'; return; }
  $('key-save').disabled = true;
  $('key-message').textContent = '확인하는 중';
  try {
    await checkKey(key);
    localStorage.setItem(KEY_NAME, key);
    $('key').value = '';
    showRecorder();
    work();
  } catch (err) { $('key-message').textContent = err.message; }
  finally { $('key-save').disabled = false; }
};

/* ---------- 설치 ---------- */
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
if (!installed) {
  $('install').hidden = false;
  $('install-text').textContent = ios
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
if (getKey()) showRecorder();
else if (installed || !ios) showConnect(); // 아이폰은 설치한 앱에서 연결해야 저장이 이어진다
cleanUp().then(drawList).then(work).catch((err) => { console.error(err); setStatus('저장된 녹음을 불러오지 못했습니다'); });
