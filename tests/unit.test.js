import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildPrompt, fileName, formatDuration, parseMinutes } from '../lib.js';
import { readStream } from '../gemini.js';
import { wrap } from '../pdf.js';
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
  for (const s of ['2026-01-05 09:03', '1:02:05', '추측']) assert.ok(p.includes(s));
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

const streamOf = (...chunks) => new ReadableStream({ start(c) { chunks.forEach((t) => c.enqueue(new TextEncoder().encode(t))); c.close(); } });
const event = (part, finishReason) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [part] }, finishReason }] })}\r\n\r\n`;

test('joins answer text across broken chunks and skips thoughts', async () => {
  const all = event({ text: '생각', thought: true }) + event({ text: '{"a":' }) + event({ text: '1}' }, 'STOP');
  assert.equal(await readStream(streamOf(all.slice(0, 40), all.slice(40, 130), all.slice(130))), '{"a":1}');
});
test('rejects an answer that stopped early', async () => {
  await assert.rejects(readStream(streamOf(event({ text: '{' }, 'MAX_TOKENS'))), /MAX_TOKENS/);
  await assert.rejects(readStream(streamOf(event({ text: '{' }))), /연결 끊김/);
});
test('repairs missing fields and reports silence as permanent', () => {
  const m = parseMinutes('{"summary":["요약"],"todos":[{"task":"일"},{"owner":"가"}],"topics":null}');
  assert.deepEqual(m.todos, [{ task: '일', owner: '미정', due: '미정' }]);
  assert.deepEqual(m.topics, []);
  assert.throws(() => parseMinutes('{"hasSpeech":false}'), (e) => e.permanent === true);
  assert.throws(() => parseMinutes('oops'), /형식/);
});
test('wraps at words and splits only over-long words', () => {
  assert.deepEqual(wrap('가나 다라 마바사아자', 5, (s) => s.length), ['가나 다라', '마바사아자']);
  assert.deepEqual(wrap('abcdefgh', 3, (s) => s.length), ['abc', 'def', 'gh']);
});
for (const weight of ['Medium', 'SemiBold']) {
  test(`${weight} PDF font keeps glyphs aligned so subsetting does not drop letters`, () => {
    const font = fs.readFileSync(new URL(`../fonts/MinutesSans-${weight}.ttf`, import.meta.url));
    const table = (tag) => { for (let p = 12; ; p += 16) if (font.toString('latin1', p, p + 4) === tag) return [font.readUInt32BE(p + 8), font.readUInt32BE(p + 12)]; };
    const long = font.readInt16BE(table('head')[0] + 50) === 1;
    const [at, size] = table('loca');
    assert.ok(size > 10000);
    if (long) for (let p = at; p < at + size; p += 4) assert.equal(font.readUInt32BE(p) % 4, 0);
  });
}
