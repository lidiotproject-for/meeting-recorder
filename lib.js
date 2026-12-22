// 화면과 무관한 순수 함수 모음
export const SAMPLE_RATE = 16000;
export const KBPS = 32;
// 제미나이 프로의 음성 합계 한도는 3시간. 넘기 전에 미리 알린다.
export const WARN_SECONDS = 170 * 60;

const pad = (n) => String(n).padStart(2, '0');

export function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const mmss = `${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
  return h > 0 ? `${h}:${mmss}` : mmss;
}

export function formatDate(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const KINDS = ['상담', '회의'];

// 휴대폰 파일 이름에 쓸 수 없는 글자를 뺀다
const safe = (t) => t.normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\s]+/g, ' ').replace(/^[ .]+|[ .]+$/g, '');

/** 브랜드_내용_날짜. 내용이 없으면 그 자리에 상담/회의가 들어가고, 브랜드가 없으면 빠진다. */
export function makeTitle({ kind, brand, topic }, startedAt, taken = []) {
  const base = [safe(brand).slice(0, 40), safe(topic).slice(0, 60) || kind, formatDate(startedAt).slice(0, 10)].filter(Boolean).join('_');
  if (!taken.includes(base)) return base;
  let n = 2;
  while (taken.includes(`${base}_${n}`)) n += 1;
  return `${base}_${n}`;
}

export function fileName(meeting, extension) {
  const title = safe(meeting.title) || '녹음';
  // 예전 버전에서 만든 녹음은 제목에 날짜가 없다
  return `${meeting.kind ? '' : `${formatDate(meeting.startedAt).slice(0, 10)} `}${title}.${extension}`;
}

const SECTIONS = {
  상담: ['핵심 요약 (3~5줄)', '상담 대상과 배경', '고객의 요청과 궁금한 점', '안내하거나 제안한 내용', '합의된 사항 (금액, 조건, 일정)', '할 일 (담당자 / 내용 / 기한)', '확인이 필요한 사항, 다음 연락 일정'],
  회의: ['핵심 요약 (3~5줄)', '참석자 (이름이 들리지 않으면 화자1, 화자2로 표시)', '안건별 논의 내용', '결정된 사항', '할 일 (담당자 / 내용 / 기한)', '결론이 나지 않은 사항, 다음 일정'],
};

export function buildPrompt(meeting) {
  const kind = SECTIONS[meeting.kind] ? meeting.kind : '회의';
  const facts = [['브랜드', meeting.brand], [`${kind} 내용`, meeting.topic], ['일시', formatDate(meeting.startedAt)], ['녹음 길이', formatDuration(meeting.seconds)]];
  return `첨부한 음성은 ${kind} 녹음입니다. 처음부터 끝까지 듣고 한국어로 요약 정리한 뒤 PDF 파일로 만들어 주세요.

PDF 파일 이름: ${fileName(meeting, 'pdf')}
${facts.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n')}

아래 순서로 정리해 주세요.
${SECTIONS[kind].map((t, i) => `${i + 1}. ${t}`).join('\n')}

녹음에 없는 내용은 추측해서 쓰지 마세요. 잘 들리지 않는 부분은 [불명확]으로, 언급되지 않은 담당자나 기한은 "미정"으로 표시해 주세요. 숫자, 금액, 날짜 옆에는 녹음 속 시각(분:초)을 함께 적어 주세요.`;
}
