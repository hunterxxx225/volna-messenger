"""Собирает папку docs/ для GitHub Pages.

Копирует интерфейс из messenger/static и добавляет облачный слой Supabase,
который подменяет обращения к /api/ прямыми запросами в базу.

Запуск: py -3 build-pages.py
"""

import hashlib
import os
import re
import shutil

ROOT = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(ROOT, "messenger", "static")
CLOUD = os.path.join(ROOT, "cloud")
DOCS = os.path.join(ROOT, "docs")

CLOUD_FILES = ["supabase.js", "config.js", "cloud.js"]
TAGS = ('    <script src="supabase.js"></script>\n'
        '    <script src="config.js"></script>\n'
        '    <script src="cloud.js"></script>\n')


def main():
    cfg_path = os.path.join(CLOUD, "config.js")
    with open(cfg_path, encoding="utf-8") as f:
        cfg_text = f.read()
    if "sb_secret_" in cfg_text:
        raise SystemExit(
            "В cloud/config.js лежит секретный ключ Supabase (sb_secret_...).\n"
            "Он обходит RLS и не должен попадать в публичный сайт — нужен publishable/anon."
        )

    if os.path.isdir(DOCS):
        shutil.rmtree(DOCS)
    shutil.copytree(STATIC, DOCS)

    # установочные файлы отдаём с самого сайта
    dl = os.path.join(DOCS, "downloads")
    os.makedirs(dl, exist_ok=True)
    apk_src = os.path.join(ROOT, "Volna-cloud.apk")
    if os.path.isfile(apk_src):
        shutil.copy2(apk_src, os.path.join(dl, "Volna.apk"))
    pc_src = os.path.join(ROOT, "desktop", "Volna-PC.zip")
    if os.path.isfile(pc_src):
        shutil.copy2(pc_src, os.path.join(dl, "Volna-PC.zip"))

    for name in CLOUD_FILES:
        src = os.path.join(CLOUD, name)
        if not os.path.isfile(src):
            raise SystemExit("нет файла: %s" % src)
        shutil.copy2(src, os.path.join(DOCS, name))

    index_path = os.path.join(DOCS, "index.html")
    with open(index_path, encoding="utf-8") as f:
        html = f.read()

    needle = '<script src="native.js"></script>'
    if needle not in html:
        raise SystemExit("не найден тег native.js в index.html")
    html = html.replace(needle, TAGS + needle, 1)

    with open(index_path, "w", encoding="utf-8", newline="\n") as f:
        f.write(html)

    # GitHub Pages кэширует файлы на ~10 минут, поэтому проставляем версию:
    # после обновления браузер сразу берёт новые app.js/style.css/cloud.js
    digest = hashlib.md5()
    for name in sorted(os.listdir(DOCS)):
        path = os.path.join(DOCS, name)
        if os.path.isfile(path) and name.endswith((".js", ".css", ".html")):
            if name == "index.html":
                with open(path, encoding="utf-8") as fh:
                    clean = fh.read()
                clean = clean.replace(
                    '<meta name="volna-build" content="META">', "")
                import re as _re
                clean = _re.sub(r'\s*<meta name="volna-build"[^>]*>', "", clean)
                digest.update(clean.encode("utf-8"))
            else:
                with open(path, "rb") as fh:
                    digest.update(fh.read())
    ver = digest.hexdigest()[:8]

    with open(index_path, encoding="utf-8") as f:
        html = f.read()
    for name in ("style.css", "v2.css", "v3.css", "v4.css", "app.js", "v2.js", "v3.js", "native.js", "supabase.js", "config.js", "cloud.js"):
        html = re.sub(r'(["\'])%s(["\'])' % re.escape(name),
                      lambda m: m.group(1) + name + "?v=" + ver + m.group(2), html)
    with open(index_path, "w", encoding="utf-8", newline="\n") as f:
        f.write(html)
    # метка сборки для проверки обновлений в приложении
    with open(index_path, encoding="utf-8") as f:
        html = f.read()
    if 'name="volna-build"' not in html:
        html = html.replace("<head>", '<head>\n  <meta name="volna-build" content="' + ver + '">', 1)
    with open(index_path, "w", encoding="utf-8", newline="\n") as f:
        f.write(html)

    import json as _json
    import time as _time
    with open(os.path.join(DOCS, "version.json"), "w", encoding="utf-8") as f:
        _json.dump({
            "v": ver,
            "built": _time.strftime("%Y-%m-%dT%H:%M:%SZ", _time.gmtime()),
            "apk": "downloads/Volna.apk"
        }, f, ensure_ascii=False)

    print("версия ассетов:", ver)

    # GitHub Pages не должен прогонять файлы через Jekyll
    with open(os.path.join(DOCS, ".nojekyll"), "w", encoding="utf-8"):
        pass

    total = sum(len(files) for _, _, files in os.walk(DOCS))
    print("docs/ готова, файлов:", total)


if __name__ == "__main__":
    main()
