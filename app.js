import { buildPrompt, defaultTitle, fileName, formatDate, formatDuration, WARN_SECONDS } from './lib.js';
import * as db from './db.js';
import { startRecorder } from './recorder.js';

const $ = (id) => document.getElementById(id);
const LOCK = 'meeting-recording';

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
  $('pause').hidden = $('dim').hidden = !on;
  $('pause').textContent = live?.paused ? '계속 녹음' : '일시정지';
  if (!on) { $('blackout').hidden = true; $('meter').firstElementChild.style.transform = ''; }
}

const runningText = () =>
  live.seconds >= WARN_SECONDS
    ? '곧 3시간입니다. 제미나이 한도를 넘지 않게 끝내고 새로 녹음하세요'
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
  const meeting = { id: crypto.randomUUID(), title: defaultTitle(startedAt), startedAt, seconds: 0, status: 'recording', minutes: '' };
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
  wakeLock?.release().catch(() => {});
  drawTime(0);
  setStatus(failure ?? '저장했습니다');
  await drawList();
  if (!failure) await openDetail(session.meeting.id);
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
$('pause').onclick = () => {
  if (!live) return;
  const action = live.paused ? live.recorder.resume() : live.recorder.pause();
  action.catch((err) => setStatus(`다시 시작하지 못했습니다: ${err.message}`));
};
$('dim').onclick = () => { $('blackout').hidden = false; };
$('blackout').onclick = () => { $('blackout').hidden = true; };
document.addEventListener('visibilitychange', keepScreenOn);
window.addEventListener('beforeunload', (e) => { if (live) e.preventDefault(); });

/* ---------- 목록 ---------- */
async function drawList() {
  const meetings = (await db.listMeetings()).filter((m) => m.status !== 'recording');
  $('empty').hidden = meetings.length > 0;
  $('list').replaceChildren(...meetings.map((m) => {
    const cell = (tag, text, cls = '') => Object.assign(document.createElement(tag), { textContent: text, className: cls });
    const button = document.createElement('button');
    button.append(
      cell('b', m.title), cell('span', formatDuration(m.seconds)),
      cell('span', formatDate(m.startedAt)), cell('span', m.minutes ? '회의록' : '', 'done'),
    );
    button.onclick = () => openDetail(m.id);
    const li = document.createElement('li');
    li.append(button);
    return li;
  }));
}

async function recoverInterrupted() {
  const recover = async () => {
    for (const m of await db.listMeetings()) {
      if (m.status !== 'recording') continue;
      if (m.seconds > 0) await db.saveMeeting({ ...m, status: 'saved', title: `${m.title} (중단됨)` });
      else await db.deleteMeeting(m.id);
    }
  };
  if (!navigator.locks) return recover();
  return navigator.locks.request(LOCK, { ifAvailable: true }, (lock) => (lock ? recover() : undefined));
}

/* ---------- 상세 ---------- */
let current = null; // { meeting, blob, url }
let saving = Promise.resolve();

const say = (text) => { $('message').textContent = text; };

async function openDetail(id) {
  // 공유는 버튼을 누른 순간 바로 실행돼야 하므로 파일을 미리 읽어 둔다
  const [meeting, blob] = await Promise.all([db.getMeeting(id), db.loadAudio(id)]);
  if (current) URL.revokeObjectURL(current.url);
  current = { meeting, blob, url: URL.createObjectURL(blob) };
  $('title').value = meeting.title;
  $('minutes').value = meeting.minutes;
  $('meta').textContent = `${formatDate(meeting.startedAt)} · ${formatDuration(meeting.seconds)} · ${Math.max(0.1, blob.size / 1e6).toFixed(1)}MB`;
  $('player').src = current.url;
  say('');
  $('share-minutes').disabled = !meeting.minutes;
  if (!$('detail').open) $('detail').showModal();
  $('detail').scrollTop = 0;
}

function edit(change) {
  current.meeting = { ...current.meeting, ...change };
  const snapshot = current.meeting;
  saving = saving
    .then(() => db.saveMeeting(snapshot))
    .catch((err) => { console.error(err); say('저장하지 못했습니다. 저장 공간을 확인해 주세요'); });
}

const audioFile = () => new File([current.blob], fileName(current.meeting, 'mp3'), { type: 'audio/mpeg' });
const copyPrompt = () => navigator.clipboard.writeText(buildPrompt(current.meeting));
const showManual = (text) => { $('manual').open = true; say(text); };

$('title').oninput = (e) => edit({ title: e.target.value.trim() || defaultTitle(current.meeting.startedAt) });
$('minutes').oninput = (e) => { edit({ minutes: e.target.value }); $('share-minutes').disabled = !e.target.value; };
$('close').onclick = () => $('detail').close();
$('detail').addEventListener('close', async () => {
  $('player').pause();
  $('player').removeAttribute('src');
  if (current) URL.revokeObjectURL(current.url);
  current = null;
  await saving;
  drawList();
});

$('share').onclick = async () => {
  const files = [audioFile()];
  if (!navigator.canShare?.({ files })) return showManual('이 브라우저는 파일 공유를 지원하지 않습니다. 아래 순서로 올려 주세요');
  // 복사를 기다리면 공유 권한이 만료될 수 있어 두 작업을 동시에 시작한다
  const copied = copyPrompt().then(() => true, () => false);
  const shared = navigator.share({ files }).then(() => null, (err) => err);
  const [ok, err] = await Promise.all([copied, shared]);
  if (err?.name === 'AbortError') return say('');
  if (err) return showManual('공유하지 못했습니다. 아래 순서로 올려 주세요');
  say(ok ? '제미나이 입력창에 붙여넣기 한 뒤 전송하세요' : '파일만 보냈습니다. 아래에서 문구를 복사해 주세요');
  if (!ok) $('manual').open = true;
};
$('copy').onclick = () => copyPrompt().then(() => say('문구를 복사했습니다'), () => say('복사하지 못했습니다'));
$('download').onclick = () => {
  Object.assign(document.createElement('a'), { href: current.url, download: fileName(current.meeting, 'mp3') }).click();
};
$('share-minutes').onclick = async () => {
  const { title, minutes } = current.meeting;
  try {
    if (navigator.share) return await navigator.share({ title, text: minutes });
    await navigator.clipboard.writeText(minutes);
    say('회의록을 복사했습니다');
  } catch (err) { if (err.name !== 'AbortError') say('회의록을 공유하지 못했습니다'); }
};

$('delete').onclick = () => $('confirm').showModal();
$('confirm-no').onclick = () => $('confirm').close();
$('confirm-yes').onclick = async () => {
  $('confirm').close();
  try {
    await saving;
    await db.deleteMeeting(current.meeting.id);
    $('detail').close();
  } catch (err) { console.error(err); say('삭제하지 못했습니다'); }
};

/* ---------- 설치 ---------- */
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
if (!installed) {
  const ios = /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  $('install').hidden = false;
  $('install-text').textContent = ios
    ? 'Safari에서 공유 버튼 → ‘홈 화면에 추가’를 누르세요. 설치 전 녹음은 설치한 앱으로 옮겨지지 않으니 먼저 설치한 뒤 녹음하세요.'
    : 'Chrome 메뉴(⋮) → ‘홈 화면에 추가’ 또는 ‘앱 설치’를 누르세요.';
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  $('install-button').hidden = false;
  $('install-button').onclick = () => { e.prompt(); $('install-button').hidden = true; };
});
window.addEventListener('appinstalled', () => { $('install').hidden = true; });

navigator.serviceWorker?.register('sw.js').catch((err) => console.error('오프라인 준비 실패', err));
recoverInterrupted().then(drawList).catch((err) => { console.error(err); setStatus('저장된 녹음을 불러오지 못했습니다'); });
