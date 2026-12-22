"""extension/ 폴더를 helper.zip으로 묶는다"""
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parent.parent
with zipfile.ZipFile(root / "helper.zip", "w", zipfile.ZIP_DEFLATED) as z:
    for f in sorted((root / "extension").iterdir()):
        info = zipfile.ZipInfo(f"meeting-helper/{f.name}", (2026, 1, 1, 0, 0, 0))
        z.writestr(info, f.read_bytes(), zipfile.ZIP_DEFLATED)
