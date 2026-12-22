// 저역 통과 필터를 거쳐 표본율을 낮춘다 (휴대폰 마이크 44.1/48kHz -> 16kHz)
(function (root) {
  const HALF = 32;
  const PHASES = 256;

  function buildTable(cutoff) {
    return Array.from({ length: PHASES }, (_, p) => {
      const taps = Float32Array.from({ length: HALF * 2 }, (_, i) => {
        const x = i - HALF + 1 - p / PHASES;
        const sinc = x === 0 ? cutoff : Math.sin(Math.PI * cutoff * x) / (Math.PI * x);
        return sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / HALF));
      });
      const sum = taps.reduce((a, b) => a + b, 0);
      return taps.map((t) => t / sum);
    });
  }

  root.createResampler = function (from, to) {
    if (from === to) return (input) => input;
    const step = from / to;
    const table = buildTable(Math.min(1, to / from) * 0.92);
    let tail = new Float32Array(HALF);
    let pos = HALF;
    return (input) => {
      const data = new Float32Array(tail.length + input.length);
      data.set(tail);
      data.set(input, tail.length);
      const out = [];
      while (Math.floor(pos) + HALF < data.length) {
        const base = Math.floor(pos);
        const taps = table[Math.floor((pos - base) * PHASES)];
        let acc = 0;
        for (let i = 0; i < HALF * 2; i++) acc += taps[i] * data[base - HALF + 1 + i];
        out.push(acc);
        pos += step;
      }
      const keepFrom = Math.max(0, Math.floor(pos) - HALF);
      tail = data.slice(keepFrom);
      pos -= keepFrom;
      return Float32Array.from(out);
    };
  };
})(globalThis);
