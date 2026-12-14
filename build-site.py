"""Собирает сайт Волны (папка site/) и кладёт установочные файлы в site/downloads.

Запуск: py -3 build-site.py
"""
import os
import shutil

ROOT = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(ROOT, "site")
DL = os.path.join(SITE, "downloads")

def main():
    os.makedirs(DL, exist_ok=True)
    apk = os.path.join(ROOT, "Volna-cloud.apk")
    if os.path.isfile(apk):
        shutil.copy2(apk, os.path.join(DL, "Volna.apk"))
    else:
        print("ВНИМАНИЕ: нет Volna-cloud.apk")
    pc = os.path.join(ROOT, "desktop", "Volna-PC.zip")
    if os.path.isfile(pc):
        shutil.copy2(pc, os.path.join(DL, "Volna-PC.zip"))
    else:
        print("ВНИМАНИЕ: нет desktop/Volna-PC.zip")
    open(os.path.join(SITE, ".nojekyll"), "w", encoding="utf-8").close()
    print("site/ готова")

if __name__ == "__main__":
    main()
