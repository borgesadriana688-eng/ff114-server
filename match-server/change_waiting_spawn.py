#!/usr/bin/env python3

from pathlib import Path
import re
import shutil
import sys
from datetime import datetime

FILE = Path.home() / "mr5" / "battleroyale.go"

def main():
    if not FILE.is_file():
        print(f"خطأ: الملف غير موجود: {FILE}")
        sys.exit(1)

    print("=== تغيير مكان انتظار Battle Royale ===")
    print("أدخل إحداثيات المكان الجديد.")
    print("ملاحظة: يجب أن تكون الإحداثيات على أرض صالحة داخل اللعبة.")

    try:
        x = float(input("X = ").strip())
        y = float(input("Y = ").strip())
        z = float(input("Z = ").strip())
    except ValueError:
        print("خطأ: أدخل أرقامًا صحيحة.")
        sys.exit(1)

    source = FILE.read_text(encoding="utf-8")

    # تعديل قاعدة الانتظار فقط، دون المساس بنقاط الهبوط والغنائم.
    pattern = re.compile(
        r'(func\s+battleRoyaleLobbySpawn\(slot byte\)\s*'
        r'\(message\.Vec3,\s*message\.Vec3\)\s*\{\s*)'
        r'base\s*:=\s*brSpawnPoints\[0\]'
    )

    matches = list(pattern.finditer(source))
    if len(matches) != 1:
        print("خطأ: لم أجد دالة الانتظار المتوقعة مرة واحدة.")
        print("لم يتم تعديل الملف.")
        sys.exit(1)

    replacement = (
        matches[0].group(1)
        + "base := message.Vec3{"
        + f"X: {x!r}, Y: {y!r}, Z: {z!r}"
        + "}"
    )

    updated = pattern.sub(lambda _: replacement, source, count=1)

    if updated == source:
        print("لم يتغير الملف؛ تأكد من الإحداثيات والكود.")
        sys.exit(1)

    backup = FILE.with_name(
        FILE.name + ".backup-" + datetime.now().strftime("%Y%m%d-%H%M%S")
    )
    shutil.copy2(FILE, backup)

    FILE.write_text(updated, encoding="utf-8")

    print("\nتم تعديل مكان الانتظار.")
    print(f"X={x}, Y={y}, Z={z}")
    print(f"النسخة الاحتياطية: {backup}")
    print("\nلم يغيّر السكربت brSpawnPoints أو دالة الهبوط.")
    print("الخطوة التالية:")
    print("cd ~/mr5 && gofmt -w battleroyale.go")
    print("go test ./... && go build -o match-server .")

if __name__ == "__main__":
    main()
