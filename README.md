# 회의 녹음

회의를 녹음하고, 휴대폰의 제미나이 앱으로 보내 회의록을 만드는 설치형 웹앱입니다. API 키가 필요 없습니다.

- 앱 주소: https://lidiotproject-for.github.io/meeting-recorder/
- 안드로이드: Chrome으로 열고 ‘앱 설치’
- 아이폰: Safari로 열고 공유 → ‘홈 화면에 추가’

녹음과 회의록은 휴대폰 안에만 저장되며, 직접 공유할 때만 밖으로 나갑니다. 녹음 중에는 화면을 켜 두세요.

## 개발

`npm test` (Node와 Playwright 필요)

MP3 변환에 [lamejs](https://github.com/zhuker/lamejs) 1.2.1(LGPL)과 [LAME](https://lame.sourceforge.net)을 사용합니다. `vendor/LAMEJS-LICENSE` 참고.

글꼴은 [Pretendard](https://github.com/orioncactus/pretendard)(SIL OFL 1.1)입니다. `fonts/PRETENDARD-LICENSE.txt` 참고.
