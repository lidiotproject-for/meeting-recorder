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

export function defaultTitle(ms) {
  const d = new Date(ms);
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${pad(d.getHours())}:${pad(d.getMinutes())} 회의`;
}

export function fileName(meeting, extension) {
  const safe = meeting.title.replace(/[\\/:*?"<>|\u0000-\u001f.\s]+/g, ' ').trim().slice(0, 60) || '회의';
  return `${formatDate(meeting.startedAt).slice(0, 10)} ${safe}.${extension}`;
}

export function buildPrompt(meeting) {
  return `첨부한 음성은 회의 녹음입니다. 처음부터 끝까지 듣고 한국어 회의록을 작성해 주세요.

회의명: ${meeting.title}
일시: ${formatDate(meeting.startedAt)}
녹음 길이: ${formatDuration(meeting.seconds)}

아래 순서로 정리해 주세요.
1. 핵심 요약 (3~5줄)
2. 참석자 (이름이 들리지 않으면 화자1, 화자2로 표시)
3. 안건별 논의 내용
4. 결정된 사항
5. 할 일 (담당자 / 내용 / 기한)
6. 결론이 나지 않은 사항, 다음 일정

녹음에 없는 내용은 추측해서 쓰지 마세요. 잘 들리지 않는 부분은 [불명확]으로, 언급되지 않은 담당자나 기한은 "미정"으로 표시해 주세요. 숫자, 금액, 날짜 옆에는 녹음 속 시각(분:초)을 함께 적어 주세요.`;
}
