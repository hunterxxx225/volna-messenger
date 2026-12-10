"""Генерация иконок приложения «Волна» (PNG без внешних библиотек).

Запуск: py -3 make-icons.py
Создаёт static/icon-192.png, static/icon-512.png, static/icon-maskable-512.png
"""

import math
import os
import struct
import zlib

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")

TOP = (0x52, 0x88, 0xC1)
BOTTOM = (0x22, 0x44, 0x66)
WHITE = (0xFF, 0xFF, 0xFF)


def png_bytes(width, height, rows):
    raw = bytearray()
    for row in rows:
        raw.append(0)
        for px in row:
            raw.extend(px)
    def chunk(tag, data):
        return (struct.pack(">I", len(data)) + tag + data
                + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF))
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr)
            + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b""))


def rounded_rect(x, y, x0, y0, x1, y1, r):
    if x < x0 - r or x > x1 + r or y < y0 - r or y > y1 + r:
        return False
    cx = min(max(x, x0 + r), x1 - r)
    cy = min(max(y, y0 + r), y1 - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def bar(x, y, cx, half_w, half_h, r):
    return rounded_rect(x, y, cx - half_w, 0.5 - half_h, cx + half_w, 0.5 + half_h, r)


def render(size, maskable=False):
    S = size
    ss = 3 if size <= 192 else 2
    scale = 0.62 if maskable else 1.0        # безопасная зона для маски
    height = [0.20, 0.34, 0.46, 0.34, 0.20]  # высоты «волны» от центра
    widths = 0.052
    xs = [0.5 + (i - 2) * 0.108 for i in range(5)]
    rows = []
    for py in range(S):
        row = []
        for px in range(S):
            acc_bg = [0.0, 0.0, 0.0, 0.0]
            acc_w = 0.0
            for sy in range(ss):
                for sx in range(ss):
                    fx = (px + (sx + 0.5) / ss) / S
                    fy = (py + (sy + 0.5) / ss) / S
                    # координаты для содержимого
                    cx = (fx - 0.5) / scale + 0.5
                    cy = (fy - 0.5) / scale + 0.5
                    inside_shape = True
                    if not maskable:
                        inside_shape = rounded_rect(fx, fy, 0.0, 0.0, 1.0, 1.0, 0.235)
                    if inside_shape:
                        t = (fy * 0.75 + 0.12)
                        col = (TOP[0] + (BOTTOM[0] - TOP[0]) * t,
                               TOP[1] + (BOTTOM[1] - TOP[1]) * t,
                               TOP[2] + (BOTTOM[2] - TOP[2]) * t)
                        acc_bg[0] += col[0]; acc_bg[1] += col[1]; acc_bg[2] += col[2]
                        acc_bg[3] += 255.0
                    hit = False
                    if 0 <= cx <= 1 and 0 <= cy <= 1:
                        for i in range(5):
                            if bar(cx, cy, xs[i], widths, height[i] * 0.5, widths):
                                hit = True
                                break
                    if hit:
                        acc_w += 1.0
            n = ss * ss
            a_bg = acc_bg[3] / n
            if a_bg <= 0:
                row.append((0, 0, 0, 0))
                continue
            r = acc_bg[0] / n / (a_bg / 255.0)
            g = acc_bg[1] / n / (a_bg / 255.0)
            b = acc_bg[2] / n / (a_bg / 255.0)
            w = acc_w / n
            r = r * (1 - w) + WHITE[0] * w
            g = g * (1 - w) + WHITE[1] * w
            b = b * (1 - w) + WHITE[2] * w
            row.append((int(r), int(g), int(b), int(a_bg)))
        rows.append(row)
    return rows


def main():
    jobs = [(192, False, "icon-192.png"), (512, False, "icon-512.png"),
            (512, True, "icon-maskable-512.png")]
    for size, maskable, name in jobs:
        data = png_bytes(size, size, render(size, maskable))
        path = os.path.join(OUT, name)
        with open(path, "wb") as f:
            f.write(data)
        print("ok", name, len(data), "bytes")


if __name__ == "__main__":
    main()
