# -*- coding: utf-8 -*-
"""合成 66AI 品牌启动画面 (1591x1080) 和 logo (128x128 + .ico)"""
import os
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageChops

BRAND_DIR = r"E:\photo\freetour-ai-plugin\branding"
FB = r"C:\Windows\Fonts\msyhbd.ttc"
FR = r"C:\Windows\Fonts\msyh.ttc"


def f(path, size):
    return ImageFont.truetype(path, size)


# ---------- splash 1591x1080 ----------
bg_path = os.path.join(
    BRAND_DIR, "Abstract_dark_tech_background__2026-10-13T05-42-46.png")
img = Image.open(bg_path).convert("RGB")
tw, th = 1591, 1080
scale = max(tw / img.width, th / img.height)
img = img.resize((round(img.width * scale), round(img.height * scale)),
                 Image.LANCZOS)
x = (img.width - tw) // 2
y = (img.height - th) // 2
img = img.crop((x, y, x + tw, y + th))

# 左侧渐变压暗, 保证文字可读
mask = Image.new("L", (tw, th), 0)
md = ImageDraw.Draw(mask)
for i in range(tw):
    a = max(0, 150 - int(150 * (i / (tw * 0.58))))
    md.line([(i, 0), (i, th)], fill=a)
img = Image.composite(Image.new("RGB", (tw, th), (8, 10, 26)), img, mask)

x0, y0 = 110, 300
text = "66AI"
f_main = f(FB, 235)

# 主标题柔光
glow = Image.new("RGB", (tw, th), (0, 0, 0))
gd = ImageDraw.Draw(glow)
gd.text((x0 + 5, y0 + 7), text, font=f_main, fill=(70, 190, 255))
gd.text((x0, y0), text, font=f_main, fill=(140, 90, 255))
glow = glow.filter(ImageFilter.GaussianBlur(16))
glow = glow.point(lambda v: v // 2)
img = ImageChops.add(img, glow)

draw = ImageDraw.Draw(img)
draw.text((x0, y0), text, font=f_main, fill=(255, 255, 255))

draw.text((x0 + 8, y0 + 285), "图像工作室", font=f(FB, 66),
          fill=(185, 235, 255))
draw.text((x0 + 10, y0 + 385), "AI 智能修图  ·  文生图  ·  局部重绘",
          font=f(FR, 34), fill=(155, 175, 215))
draw.text((x0 + 10, y0 + 448), "66AI Image Studio  v1.0",
          font=f(FR, 24), fill=(115, 135, 175))

img.save(os.path.join(BRAND_DIR, "splash-66ai.png"))
print("splash:", img.size)

# ---------- logo 128x128 ----------
lg = Image.new("RGBA", (128, 128), (0, 0, 0, 0))
grad = Image.new("RGB", (128, 128))
gd2 = ImageDraw.Draw(grad)
for yy in range(128):
    t = yy / 127
    gd2.line([(0, yy), (127, yy)],
             fill=(int(20 + (120 - 20) * t),
                   int(205 + (55 - 205) * t),
                   int(255 + (205 - 255) * t)))
mask = Image.new("L", (128, 128), 0)
md2 = ImageDraw.Draw(mask)
md2.rounded_rectangle([2, 2, 125, 125], radius=28, fill=255)
lg.paste(grad, (0, 0), mask)
d3 = ImageDraw.Draw(lg)
d3.text((64, 62), "66", font=f(FB, 58), fill=(255, 255, 255), anchor="mm")
lg.save(os.path.join(BRAND_DIR, "logo-66ai.png"))
lg.save(os.path.join(BRAND_DIR, "logo-66ai.ico"),
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128)])
print("logo: 128x128 + ico saved")
