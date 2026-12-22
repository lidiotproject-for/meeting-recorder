// 휴대폰에서 제미나이 API로 직접 녹음을 보내고 회의록을 받는다
import { buildPrompt, MINUTES_SCHEMA, parseMinutes } from './lib.js';

const HOST = 'https://generativelanguage.googleapis.com';
// 앞 모델이 없어졌거나 무료 한도에 걸리면 다음 것을 쓴다
const MODELS = ['gemini-3.8-flash', 'gemini-flash-latest', 'gemini-3.5-flash-lite'];
const UPLOAD_CHUNK = 8 * 1024 * 1024;
const POLL_MS = 2000;
const POLL_LIMIT = 90;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function toError(res) {
  const body = await res.json().catch(() => null);
  const reasons = (body?.error?.details ?? []).map((d) => d.reason);
  const make = (message, extra) => Object.assign(new Error(message), { status: res.status, ...extra });
  console.warn('제미나이 오류', res.status, body?.error?.message);
  if (res.status === 401 || res.status === 403 || reasons.includes('API_KEY_INVALID')) return make('제미나이 연결 키가 맞지 않습니다', { badKey: true });
  if (res.status === 429) return make('무료 사용 한도에 걸렸습니다. 잠시 뒤나 내일 다시 시도해 주세요');
  if (res.status >= 500) return make('제미나이가 응답하지 않습니다. 잠시 뒤 다시 시도해 주세요');
  return make(`제미나이가 요청을 거절했습니다 (${res.status})`);
}

async function call(url, options) {
  let res;
  try { res = await fetch(url, options); }
  catch { throw new Error('인터넷 연결을 확인해 주세요'); }
  if (!res.ok) throw await toError(res);
  return res;
}

const auth = (key) => ({ 'x-goog-api-key': key });

export const checkKey = (key) => call(`${HOST}/v1beta/models?pageSize=1`, { headers: auth(key) });

/** 녹음을 올리고 { name, uri }를 돌려준다. 구글 서버에는 최대 48시간 보관된다. */
export async function uploadAudio(key, blob, onProgress) {
  const start = await call(`${HOST}/upload/v1beta/files`, {
    method: 'POST',
    headers: {
      ...auth(key),
      'Content-Type': 'application/json',
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(blob.size),
      'X-Goog-Upload-Header-Content-Type': 'audio/mpeg',
    },
    body: JSON.stringify({ file: { display_name: 'meeting' } }),
  });
  const url = start.headers.get('x-goog-upload-url');
  if (!url || new URL(url).origin !== HOST) throw new Error('녹음을 올릴 주소를 받지 못했습니다');
  let res;
  for (let offset = 0; offset < blob.size; offset += UPLOAD_CHUNK) {
    const chunk = blob.slice(offset, offset + UPLOAD_CHUNK);
    const last = offset + chunk.size >= blob.size;
    res = await call(url, {
      method: 'POST',
      headers: { 'X-Goog-Upload-Command': last ? 'upload, finalize' : 'upload', 'X-Goog-Upload-Offset': String(offset) },
      body: chunk,
    });
    onProgress((offset + chunk.size) / blob.size);
  }
  const { file } = await res.json();
  if (!file?.name || !file?.uri) throw new Error('녹음을 올리지 못했습니다');
  return { name: file.name, uri: file.uri };
}

async function waitUntilReady(key, name) {
  for (let i = 0; i < POLL_LIMIT; i++) {
    const file = await (await call(`${HOST}/v1beta/${name}`, { headers: auth(key) })).json();
    if (file.state === 'ACTIVE') return;
    if (file.state === 'FAILED') throw new Error('제미나이가 녹음을 읽지 못했습니다');
    await sleep(POLL_MS);
  }
  throw new Error('제미나이가 녹음을 준비하는 데 너무 오래 걸립니다');
}

/** 이벤트 스트림에서 답변 글자만 모은다 (생각 과정은 뺀다) */
export async function readStream(stream) {
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let answer = '';
  let finish;
  const take = (event) => {
    const data = event.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join('');
    if (!data.trim()) return;
    const message = JSON.parse(data);
    if (message.error) throw new Error('제미나이 응답이 중간에 끊겼습니다');
    if (message.promptFeedback?.blockReason) finish = message.promptFeedback.blockReason;
    const candidate = message.candidates?.[0];
    for (const part of candidate?.content?.parts ?? []) if (!part.thought && part.text) answer += part.text;
    finish = candidate?.finishReason ?? finish;
  };
  for (;;) {
    const { done, value } = await reader.read().catch(() => { throw new Error('인터넷 연결이 끊겼습니다'); });
    buffer += value ?? '';
    const events = buffer.split(/\r?\n\r?\n/);
    buffer = events.pop();
    events.forEach(take);
    if (done) break;
  }
  take(buffer);
  if (finish !== 'STOP') throw new Error(`제미나이가 회의록을 끝까지 쓰지 못했습니다 (${finish ?? '연결 끊김'})`);
  return answer;
}

export async function writeMinutes(key, meeting, remote) {
  await waitUntilReady(key, remote.name);
  const body = JSON.stringify({
    contents: [{ role: 'user', parts: [{ fileData: { mimeType: 'audio/mpeg', fileUri: remote.uri } }, { text: buildPrompt(meeting) }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: MINUTES_SCHEMA,
      // 생각 과정을 함께 흘려받아, 긴 녹음에서도 휴대폰이 연결을 끊지 않게 한다
      thinkingConfig: { includeThoughts: true },
    },
  });
  for (const [i, model] of MODELS.entries()) {
    try {
      const res = await call(`${HOST}/v1beta/models/${model}:streamGenerateContent?alt=sse`, {
        method: 'POST', headers: { ...auth(key), 'Content-Type': 'application/json' }, body,
      });
      return parseMinutes(await readStream(res.body));
    } catch (err) {
      if (![404, 429].includes(err.status) || i === MODELS.length - 1) throw err;
    }
  }
}

export const deleteRemote = (key, name) => call(`${HOST}/v1beta/${name}`, { method: 'DELETE', headers: auth(key) });
