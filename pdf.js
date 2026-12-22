// 회의록을 A4 PDF로 만든다. 휴대폰 안에서만 처리한다.
import { formatDate, formatDuration } from './lib.js';

const PAGE = [595.28, 841.89];
const MARGIN = 56;
const WIDTH = PAGE[0] - MARGIN * 2;
const BOTTOM = 64;

async function loadTools() {
  const get = async (path) => {
    const res = await fetch(path);
    if (!res.ok) throw new Error('글꼴을 불러오지 못했습니다');
    return res.arrayBuffer();
  };
  const [pdf, , body, bold] = await Promise.all([
    import('./vendor/pdf-lib.esm.min.js'), import('./vendor/fontkit.umd.min.js'),
    get('fonts/MinutesSans-Medium.ttf'), get('fonts/MinutesSans-SemiBold.ttf'),
  ]);
  return { pdf, fontkit: globalThis.fontkit, body, bold };
}

/** 단어 단위로 줄을 나누고, 한 줄보다 긴 단어만 글자 단위로 자른다 */
export function wrap(text, width, measure) {
  const lines = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const joined = line ? `${line} ${word}` : word;
    if (measure(joined) <= width) { line = joined; continue; }
    if (line) lines.push(line);
    line = '';
    for (const ch of word) {
      if (line && measure(line + ch) > width) { lines.push(line); line = ''; }
      line += ch;
    }
  }
  return line ? [...lines, line] : lines;
}

export async function buildPdf(meeting, minutes) {
  const { pdf, fontkit, body, bold } = await loadTools();
  const doc = await pdf.PDFDocument.create();
  doc.registerFontkit(fontkit);
  const fonts = { body: await doc.embedFont(body, { subset: true }), bold: await doc.embedFont(bold, { subset: true }) };
  const known = new Set(fonts.body.getCharacterSet());
  const clean = (t) => [...t.normalize('NFC').replace(/\s+/g, ' ')].map((c) => (known.has(c.codePointAt(0)) ? c : '□')).join('');
  const gray = (v) => pdf.rgb(v, v, v);
  let page;
  let y;
  const newPage = () => { page = doc.addPage(PAGE); y = PAGE[1] - MARGIN; };
  const room = (height) => { if (y - height < BOTTOM) newPage(); };
  const rule = (color, thickness) => page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + WIDTH, y }, color: gray(color), thickness });
  const split = (t, font, size, width) => wrap(clean(t), width, (s) => font.widthOfTextAtSize(s, size));

  function write(t, { font = fonts.body, size = 10.5, color = 0.2, indent = 0, lead = 1.65, after = 4, bullet = false } = {}) {
    split(t, font, size, WIDTH - indent).forEach((line, i) => {
      room(size * lead);
      y -= size * lead;
      if (bullet && i === 0) page.drawText('·', { x: MARGIN + indent - 10, y, size, font: fonts.bold, color: gray(0) });
      page.drawText(line, { x: MARGIN + indent, y, size, font, color: gray(color) });
    });
    y -= after;
  }
  function heading(t) {
    room(80); // 제목만 쪽 끝에 남지 않게 한다
    y -= 22;
    write(t, { font: fonts.bold, size: 13, color: 0, after: 6 });
    rule(0, 0.8);
    y -= 6;
  }
  const bullets = (items) => items.forEach((t) => write(t, { indent: 12, bullet: true }));

  function todoTable(todos) {
    const size = 10;
    const cols = [{ key: 'task', name: '할 일', x: 0, w: WIDTH - 170 }, { key: 'owner', name: '담당', x: WIDTH - 158, w: 72 }, { key: 'due', name: '기한', x: WIDTH - 76, w: 76 }];
    const row = (cells, font, color) => {
      const lines = cols.map((c, i) => split(cells[i], font, size, c.w));
      const height = Math.max(...lines.map((l) => l.length)) * size * 1.55 + 10;
      room(height);
      cols.forEach((c, i) => lines[i].forEach((line, n) =>
        page.drawText(line, { x: MARGIN + c.x, y: y - 4 - size * 1.55 * (n + 1) + 3, size, font, color: gray(color) })));
      y -= height;
      rule(0.88, 0.5);
    };
    row(cols.map((c) => c.name), fonts.bold, 0.45);
    todos.forEach((t) => row(cols.map((c) => t[c.key]), fonts.body, 0.15));
    y -= 6;
  }

  newPage();
  write('회의록', { font: fonts.bold, size: 10, color: 0.45, after: 2 });
  write(meeting.title, { font: fonts.bold, size: 22, color: 0, lead: 1.35, after: 8 });
  write(`${formatDate(meeting.startedAt)}  |  녹음 ${formatDuration(meeting.seconds)}`, { size: 10, color: 0.45 });
  if (minutes.attendees?.length) write(`참석  ${minutes.attendees.join(', ')}`, { size: 10, color: 0.45 });

  if (typeof minutes.text === 'string') {
    heading('내용');
    minutes.text.split('\n').filter((l) => l.trim()).forEach((l) => write(l));
  } else {
    if (minutes.summary.length) { heading('핵심 요약'); bullets(minutes.summary); }
    if (minutes.decisions.length) { heading('결정 사항'); bullets(minutes.decisions); }
    if (minutes.todos.length) { heading('할 일'); todoTable(minutes.todos); }
    if (minutes.topics.length) {
      heading('논의 내용');
      for (const topic of minutes.topics) {
        room(48);
        y -= 4;
        write(topic.title, { font: fonts.bold, size: 11, color: 0 });
        bullets(topic.points);
      }
    }
    if (minutes.open.length) { heading('미결 사항 · 다음 일정'); bullets(minutes.open); }
  }

  const pages = doc.getPages();
  pages.forEach((p, i) => {
    p.drawText('AI가 녹음을 듣고 작성했습니다. 중요한 내용은 확인해 주세요.', { x: MARGIN, y: 34, size: 8, font: fonts.body, color: gray(0.55) });
    const no = `${i + 1} / ${pages.length}`;
    p.drawText(no, { x: MARGIN + WIDTH - fonts.body.widthOfTextAtSize(no, 8), y: 34, size: 8, font: fonts.body, color: gray(0.55) });
  });
  doc.setTitle(meeting.title);
  return (await doc.save()).slice().buffer;
}
