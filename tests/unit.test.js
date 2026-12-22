import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt, fileName, formatDuration } from '../lib.js';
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
test('removes characters that phones reject in file names', () => {
  assert.equal(fileName(meeting, 'mp3'), '2026-01-05 주간 회의 1.mp3');
  assert.match(fileName({ ...meeting, title: '///' }, 'mp3'), /회의\.mp3$/);
});
test('prompt carries the meeting details', () => {
  const p = buildPrompt(meeting);
  for (const s of ['주간/회의: 1', '2026-01-05 09:03', '1:02:05', '추측']) assert.ok(p.includes(s));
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
