/* global importScripts, lamejs, createResampler */
importScripts('vendor/lame.min.js', 'resampler.js');

const FRAME = 1152;
const SAVE_EVERY_SECONDS = 3;
let encoder, resample, rate;
let pending = new Float32Array(0);
let parts = [];
let samples = 0;
let savedAt = 0;

const toInt16 = (f) => Int16Array.from(f, (v) => Math.max(-1, Math.min(1, v)) * 32767);
const keep = (mp3) => { if (mp3.length) parts.push(new Uint8Array(mp3)); };

function emit(type) {
  const data = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) { data.set(p, offset); offset += p.length; }
  parts = [];
  savedAt = samples;
  postMessage({ type, data: data.buffer, seconds: samples / rate }, [data.buffer]);
}

function encode(pcm) {
  const all = new Float32Array(pending.length + pcm.length);
  all.set(pending);
  all.set(pcm, pending.length);
  let at = 0;
  for (; at + FRAME <= all.length; at += FRAME) {
    keep(encoder.encodeBuffer(toInt16(all.subarray(at, at + FRAME))));
    samples += FRAME;
  }
  pending = all.slice(at);
  if (samples - savedAt >= rate * SAVE_EVERY_SECONDS) emit('chunk');
}

onmessage = ({ data }) => {
  if (data.type === 'init') {
    rate = data.rate;
    encoder = new lamejs.Mp3Encoder(1, rate, data.kbps);
    resample = createResampler(data.inputRate, rate);
  } else if (data.type === 'pcm') {
    encode(resample(data.pcm));
  } else if (data.type === 'finish') {
    if (pending.length) keep(encoder.encodeBuffer(toInt16(pending)));
    samples += pending.length;
    pending = new Float32Array(0);
    keep(encoder.flush());
    emit('done');
  }
};
