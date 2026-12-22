# 회의 녹음

녹음 버튼을 누르고 끝내면 제미나이가 회의록을 쓰고 PDF로 만들어 주는 개인용 설치형 웹앱입니다.

- 앱 주소: https://lidiotproject-for.github.io/meeting-recorder/
- 안드로이드: Chrome으로 열고 ‘앱 설치’
- 아이폰: Safari로 열고 공유 → ‘홈 화면에 추가’

처음 한 번 본인 구글 계정으로 [AI Studio](https://aistudio.google.com/apikey)에서 키를 만들어 앱에 붙여넣습니다. API 요금은 제미나이 프로 구독과 별도입니다.

- 키, 녹음, PDF는 각자의 휴대폰에만 저장됩니다. 녹음은 회의록을 만들 때만 구글로 전송되고, 완료되면 구글의 임시 파일 삭제를 요청합니다.
- 키는 브라우저 저장소에 보관되므로 같은 주소(lidiotproject-for.github.io)의 다른 페이지도 읽을 수 있습니다. 이 주소에 믿을 수 없는 코드를 올리지 마세요.
- 녹음 중에는 화면을 켜 두세요.

## 개발

`npm test` (Node와 Playwright 필요)

PDF는 [pdf-lib](https://github.com/Hopding/pdf-lib)와 @pdf-lib/fontkit(MIT)으로 만듭니다. MP3 변환에 [lamejs](https://github.com/zhuker/lamejs) 1.2.1(LGPL)과 [LAME](https://lame.sourceforge.net)을 사용합니다. `vendor/LAMEJS-LICENSE` 참고.

글꼴은 [Pretendard](https://github.com/orioncactus/pretendard)(SIL OFL 1.1)입니다. `fonts/PRETENDARD-LICENSE.txt` 참고. PDF용 글꼴 MinutesSans는 Pretendard를 줄인 수정본이며 `tools/make-pdf-fonts.py`로 만듭니다.
