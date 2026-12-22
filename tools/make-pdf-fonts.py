"""PDF용 글꼴을 만든다: python make-pdf-fonts.py <Pretendard ttf 폴더> <출력 폴더>

fontkit은 길이가 홀수인 글자 정보를 부분 글꼴로 만들 때 위치를 잘못 적어 글자가 사라진다.
모든 글자를 4바이트 단위로 맞춰 이를 피하고, 쓰지 않는 표를 빼 크기를 줄인다.
OFL 규정에 따라 수정본은 원래 이름(Pretendard)을 쓰지 않는다.
"""
import sys
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont

RANGES = [(0x20, 0x7E), (0xA0, 0x17F), (0x2010, 0x2044), (0x20A0, 0x20BF), (0x2100, 0x214F), (0x2150, 0x218F), (0x2190, 0x21FF),
          (0x2200, 0x22FF), (0x2460, 0x24FF), (0x25A0, 0x26FF), (0x3000, 0x303F), (0x3131, 0x318E), (0x3200, 0x33FF), (0xAC00, 0xD7A3), (0xFF01, 0xFFE6)]

for weight in ("Medium", "SemiBold"):
    font = TTFont(Path(sys.argv[1]) / f"Pretendard-{weight}.ttf")
    options = subset.Options(layout_features=[], hinting=False, notdef_outline=True, name_IDs=[0, 1, 2, 3, 4, 5, 6, 13, 14])
    maker = subset.Subsetter(options)
    maker.populate(unicodes=[c for a, b in RANGES for c in range(a, b + 1)])
    maker.subset(font)
    for record in font["name"].names:
        if record.nameID in (1, 3, 4, 6):
            record.string = f"MinutesSans-{weight}"
    font["glyf"].padding = 4
    font.save(Path(sys.argv[2]) / f"MinutesSans-{weight}.ttf")
