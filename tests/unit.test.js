import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt, fileName, formatDuration, makeTitle } from '../lib.js';
import '../resampler.js';

const meeting = { title: '주간/회의: 1', startedAt: new Date(2026, 0, 5, 9, 3).getTime(), seconds: 3725 };
const tone = (hz, rate, n) => Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate));
const rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
const resampleInBlocks = (input, from, to) => {
  const r = globalThis.createResampler(from, to);
  const out = [];
  for (let i = 0; i < input.length; i += 4096) out.push(...r(input.subarray(i, i + 4096)));
  return out;
};

test('formats durations with hours only when needed', () => {
  assert.equal(formatDuration(65.9), '01:05');
  assert.equal(formatDuration(3725), '1:02:05');
});
const at = meeting.startedAt;
test('names files from brand, topic and date with the kind as fallback', () => {
  const name = (kind, brand, topic) => makeTitle({ kind, brand, topic }, at);
  assert.equal(name('상담', '나이키', '입점 문의'), '나이키_입점 문의_2026-01-05');
  assert.equal(name('상담', '나이키', ''), '나이키_상담_2026-01-05');
  assert.equal(name('회의', '나이키', ''), '나이키_회의_2026-01-05');
  assert.equal(name('상담', '', ''), '상담_2026-01-05');
  assert.equal(name('회의', ' ', '주간'), '주간_2026-01-05');
});
test('numbers repeated names and drops characters phones reject', () => {
  const plain = { kind: '상담', brand: '', topic: '' };
  assert.equal(makeTitle(plain, at, ['상담_2026-01-05', '상담_2026-01-05_2']), '상담_2026-01-05_3');
  assert.equal(makeTitle({ kind: '상담', brand: 'A/B: ', topic: '..' }, at), 'A B_상담_2026-01-05');
});
test('keeps the date in names of recordings from older versions', () => {
  assert.equal(fileName(meeting, 'mp3'), '2026-01-05 주간 회의 1.mp3');
  assert.equal(fileName({ ...meeting, kind: '회의', title: '회의_2026-01-05' }, 'pdf'), '회의_2026-01-05.pdf');
});
test('prompt follows the kind and skips empty fields', () => {
  const p = buildPrompt({ ...meeting, kind: '상담', brand: '나이키', topic: '', title: '나이키_상담_2026-01-05' });
  for (const t of ['상담 녹음', '나이키_상담_2026-01-05.pdf', '브랜드: 나이키', '고객의 요청', '1:02:05', '추측']) assert.ok(p.includes(t), t);
  assert.ok(!p.includes('상담 내용:'));
  assert.ok(buildPrompt({ ...meeting, kind: '회의', brand: '', topic: '' }).includes('안건별'));
});
for (const from of [44100, 48000]) {
  test(`resamples ${from}Hz without gaps at block edges and removes aliases`, () => {
    const speech = resampleInBlocks(tone(1000, from, from * 2), from, 16000);
    const ref = tone(1000, 16000, 32000);
    assert.ok(Math.abs(speech.length - 32000) < 40);
    assert.ok(speech.slice(200, 31000).every((v, i) => Math.abs(v - ref[i + 200]) < 0.03));
    assert.ok(rms(resampleInBlocks(tone(11000, from, from), from, 16000).slice(200)) < 0.01);
  });
}
