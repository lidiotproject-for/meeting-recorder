# 회의 녹음

상담과 회의를 녹음해 `브랜드_내용_날짜.mp3`로 저장하고, 제미나이 앱에서 PDF로 요약하도록 넘겨 주는 설치형 웹앱입니다. API 키 없이 본인의 제미나이 구독을 씁니다.

- 앱 주소: https://lidiotproject-for.github.io/meeting-recorder/
- 안드로이드: Chrome으로 열고 ‘앱 설치’
- 컴퓨터: Chrome이나 Edge로 열고 주소창 오른쪽의 설치 아이콘 (Mac Safari는 파일 → ‘Dock에 추가’)
- 아이폰: Safari로 열고 공유 → ‘홈 화면에 추가’

녹음을 끝내면 파일이 저장되고, 요약 요청 문구가 복사된 채로 제미나이가 열립니다. 문구를 붙여넣고 파일을 올려 전송하세요. 녹음은 휴대폰 안에만 저장됩니다. 녹음 중에는 화면을 켜 두세요.

## 컴퓨터 자동 요약

`extension/`은 Chrome/Edge용 도우미입니다. 앱이 넘긴 녹음을 최소화된 창의 로그인된 제미나이 웹에 올리고 요약 PDF를 내려받습니다. 직접 해야 할 일이 생길 때만 창을 띄웁니다. 도우미가 직접 연 창에서만 동작하며, 제미나이 화면이 바뀌면 `extension/gemini.js`의 `SELECTORS`를 고쳐야 할 수 있습니다. 고친 뒤 `npm run pack`으로 `helper.zip`을 다시 만듭니다.

## 개발

`npm test` (Node와 Playwright 필요)

MP3 변환에 [lamejs](https://github.com/zhuker/lamejs) 1.2.1(LGPL)과 [LAME](https://lame.sourceforge.net)을 사용합니다. `vendor/LAMEJS-LICENSE` 참고.

글꼴은 [Pretendard](https://github.com/orioncactus/pretendard)(SIL OFL 1.1)입니다. `fonts/PRETENDARD-LICENSE.txt` 참고.
