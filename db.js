// 녹음 조각과 회의 정보를 휴대폰 안(IndexedDB)에 저장한다
let opened;

function open() {
  opened ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('meeting-recorder', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('meetings', { keyPath: 'id' });
      req.result.createObjectStore('chunks', { autoIncrement: true }).createIndex('meetingId', 'meetingId');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opened;
}

async function run(stores, mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const req = work(tx);
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('저장소 오류'));
  });
}

export const saveMeeting = (m) => run(['meetings'], 'readwrite', (tx) => tx.objectStore('meetings').put(m));
export const getMeeting = (id) => run(['meetings'], 'readonly', (tx) => tx.objectStore('meetings').get(id));

export async function listMeetings() {
  const all = await run(['meetings'], 'readonly', (tx) => tx.objectStore('meetings').getAll());
  return [...all].sort((a, b) => b.startedAt - a.startedAt);
}

// 조각과 길이를 한 번에 저장해, 앱이 갑자기 꺼져도 직전까지의 녹음이 남는다
export const appendChunk = (meeting, data) =>
  run(['meetings', 'chunks'], 'readwrite', (tx) => {
    if (data.byteLength) tx.objectStore('chunks').add({ meetingId: meeting.id, data });
    return tx.objectStore('meetings').put(meeting);
  });

export async function loadAudio(id) {
  const rows = await run(['chunks'], 'readonly', (tx) => tx.objectStore('chunks').index('meetingId').getAll(id));
  return new Blob(rows.map((r) => r.data), { type: 'audio/mpeg' });
}

function clearChunks(tx, id) {
  tx.objectStore('chunks').index('meetingId').openCursor(IDBKeyRange.only(id)).onsuccess = (e) => {
    const cursor = e.target.result;
    if (!cursor) return;
    cursor.delete();
    cursor.continue();
  };
}

export const deleteMeeting = (id) =>
  run(['meetings', 'chunks'], 'readwrite', (tx) => {
    tx.objectStore('meetings').delete(id);
    clearChunks(tx, id);
  });

// PDF는 남기고 녹음 원본만 지운다
export const dropAudio = (meeting) =>
  run(['meetings', 'chunks'], 'readwrite', (tx) => {
    tx.objectStore('meetings').put({ ...meeting, audioDropped: true });
    clearChunks(tx, meeting.id);
  });
