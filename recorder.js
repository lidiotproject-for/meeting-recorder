import { SAMPLE_RATE, KBPS } from './lib.js';

const LEVEL_GAIN = 6;
const DRAIN_MS = 100;

/**
 * 녹음을 시작한다.
 * onChunk(data, seconds): 저장할 MP3 조각 / onLevel(0~1, 초) / onState('running'|'stopped') / onError(err)
 */
export async function startRecorder({ onChunk, onLevel, onState, onError }) {
  // 회의실의 먼 목소리가 잡음으로 지워지지 않도록 통화용 보정은 끈다
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true },
  });
  const release = [() => stream.getTracks().forEach((t) => t.stop())];
  const cleanup = () => release.forEach((fn) => fn());
  try {
    const ctx = new AudioContext();
    release.push(() => ctx.close().catch(() => {}));
    await ctx.audioWorklet.addModule('pcm-worklet.js');
    const worker = new Worker('encoder-worker.js');
    release.push(() => worker.terminate());
    worker.postMessage({ type: 'init', inputRate: ctx.sampleRate, rate: SAMPLE_RATE, kbps: KBPS });

    let finish;
    let fail;
    const finished = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
    finished.catch(() => {});
    let writes = Promise.resolve();
    worker.onmessage = ({ data }) => {
      writes = writes.then(() => onChunk(data.data, data.seconds));
      writes.catch((err) => { fail(err); onError(err); });
      if (data.type === 'done') writes.then(finish, () => {});
    };
    worker.onerror = (e) => { const err = new Error(e.message || '변환 오류'); fail(err); onError(err); };

    const tap = new AudioWorkletNode(ctx, 'pcm-tap');
    tap.port.onmessage = ({ data: pcm }) => {
      const energy = pcm.reduce((a, v) => a + v * v, 0) / pcm.length;
      onLevel(Math.min(1, Math.sqrt(energy) * LEVEL_GAIN), pcm.length / ctx.sampleRate);
      worker.postMessage({ type: 'pcm', pcm }, [pcm.buffer]);
    };
    ctx.createMediaStreamSource(stream).connect(tap).connect(ctx.destination);

    ctx.onstatechange = () => onState(ctx.state === 'running' ? 'running' : 'stopped');
    const [track] = stream.getAudioTracks();
    track.onended = () => onError(new Error('마이크 연결이 끊겼습니다'));
    await ctx.resume();

    return {
      pause: () => ctx.suspend(),
      resume: () => ctx.resume(),
      async stop() {
        ctx.onstatechange = null;
        track.onended = null;
        try {
          if (ctx.state === 'running') await ctx.suspend();
          // 이미 보낸 소리가 인코더에 먼저 도착하도록 기다린다
          await new Promise((r) => setTimeout(r, DRAIN_MS));
          worker.postMessage({ type: 'finish' });
          await finished;
        } finally { cleanup(); }
      },
    };
  } catch (err) {
    cleanup();
    throw err;
  }
}
