#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成 66AI 立体悬浮球 PNG (ball-66ai.png)。

球面用逐像素光照渲染: 左上主光 + 镜面高光 + 边缘暗环 + 紫蓝渐变底色,
文字 66AI 白色加粗带柔化投影, 最后整球缩小抗锯齿, 画布四周留透明边距放投影。
"""
import math
import os

from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'ball-66ai.png')

DIA = 272          # 球渲染直径 (2x, 之后缩小抗锯齿)
FINAL = 160        # 最终画布边长 (含透明边距放投影)
BALL_SMALL = 136   # 缩小后的球直径

C1 = (142, 45, 226)    # #8E2DE2 紫
C2 = (26, 115, 232)    # #1a73e8 蓝


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def render_sphere():
    img = Image.new('RGBA', (DIA, DIA), (0, 0, 0, 0))
    px = img.load()
    cx = cy = DIA / 2.0
    r = DIA / 2.0 - 2
    light = (-0.40, -0.50, 0.76)
    for y in range(DIA):
        for x in range(DIA):
            dx = (x - cx) / r
            dy = (y - cy) / r
            d2 = dx * dx + dy * dy
            if d2 > 1.0:
                continue
            z = math.sqrt(1.0 - d2)
            nx, ny, nz = dx, dy, z
            t = ((dx + 1) / 2) * 0.55 + ((dy + 1) / 2) * 0.45
            col = lerp(C1, C2, t)
            ln = max(0.0, nx * light[0] + ny * light[1] + nz * light[2])
            shade = 0.52 + 0.48 * ln
            rim = 1.0 - 0.28 * ((1.0 - z) ** 1.6)
            cr = min(255, int(col[0] * shade * rim))
            cg = min(255, int(col[1] * shade * rim))
            cb = min(255, int(col[2] * shade * rim))
            # 镜面高光 (左上)
            dd = math.sqrt((dx + 0.32) ** 2 + (dy + 0.38) ** 2)
            spec = max(0.0, 1.0 - dd / 0.42) ** 2
            cr = int(cr + (255 - cr) * spec * 0.85)
            cg = int(cg + (255 - cg) * spec * 0.85)
            cb = int(cb + (255 - cb) * spec * 0.85)
            # 边缘抗锯齿
            alpha = 255
            if d2 > 0.982:
                alpha = int(255 * (1.0 - (d2 - 0.982) / 0.018))
            px[x, y] = (cr, cg, cb, alpha)
    return img


def draw_text(img):
    draw = ImageDraw.Draw(img)
    font_path = None
    for fp in (r'C:\Windows\Fonts\msyhbd.ttc',
               r'C:\Windows\Fonts\segoeuib.ttf',
               r'C:\Windows\Fonts\arialbd.ttf'):
        if os.path.exists(fp):
            font_path = fp
            break
    if font_path is None:
        return img
    max_w = int(DIA * 0.66)
    size = 110
    while size > 12:
        font = ImageFont.truetype(font_path, size)
        bbox = draw.textbbox((0, 0), '66AI', font=font)
        if bbox[2] - bbox[0] <= max_w:
            break
        size -= 4
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    tx = (DIA - tw) / 2 - bbox[0]
    ty = (DIA - th) / 2 - bbox[1] + 2
    # 文字柔化投影
    sh = Image.new('RGBA', (DIA, DIA), (0, 0, 0, 0))
    sd = ImageDraw.Draw(sh)
    sd.text((tx + 3, ty + 5), '66AI', font=font, fill=(15, 10, 60, 170))
    sh = sh.filter(ImageFilter.GaussianBlur(4))
    img = Image.alpha_composite(sh, img)
    d2 = ImageDraw.Draw(img)
    d2.text((tx, ty), '66AI', font=font, fill=(255, 255, 255, 255))
    return img


def main():
    ball = draw_text(render_sphere())
    ball = ball.resize((BALL_SMALL, BALL_SMALL), Image.LANCZOS)

    canvas = Image.new('RGBA', (FINAL, FINAL), (0, 0, 0, 0))
    # 底部柔和投影
    shadow = Image.new('RGBA', (FINAL, FINAL), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    off = (FINAL - BALL_SMALL) // 2
    sd.ellipse((off + 6, off + 10, off + BALL_SMALL - 6, off + BALL_SMALL + 8),
               fill=(0, 0, 0, 120))
    shadow = shadow.filter(ImageFilter.GaussianBlur(8))
    canvas = Image.alpha_composite(shadow, canvas)
    canvas.paste(ball, (off, off), ball)
    canvas.save(OUT)
    print('saved:', OUT, canvas.size)


if __name__ == '__main__':
    main()
