"""Генерация иконок приложения «Нора» (мышка в норе).

Запуск (нужен Pillow):
    python tools/make-icon.py

Создаёт в app/assets/:
    icon.png                 1024 — иконка с фоном (Android legacy, iOS)
    adaptive-icon.png        1024 — передний слой adaptive icon (прозрачный фон)
    adaptive-icon-mono.png   1024 — монохромный слой для тем Android 13+
    splash-icon.png           512 — картинка для сплэша (прозрачный фон)
    favicon.png                48 — для web-версии
"""

from pathlib import Path

from PIL import Image, ImageDraw

SS = 4  # суперсэмплинг: рисуем крупно и уменьшаем
BASE = 1024
W = BASE * SS
OUT = Path(__file__).resolve().parents[1] / "app" / "assets"

BG_TOP = (47, 107, 255)
BG_BOTTOM = (30, 64, 175)
RING = (30, 58, 138)
HOLE = (11, 18, 32)
FUR = (229, 231, 235)
FUR_DARK = (203, 213, 225)
EAR = (249, 168, 212)
NOSE = (244, 114, 182)
EYE = (11, 18, 32)
WHISKER = (148, 163, 184)
RIM = (59, 130, 246)


def s(v: float) -> float:
    return v * SS


def circle(draw, cx, cy, r, fill=None, outline=None, width=0):
    draw.ellipse((s(cx - r), s(cy - r), s(cx + r), s(cy + r)), fill=fill, outline=outline, width=int(s(width)))


def ellipse(draw, cx, cy, rx, ry, fill=None, outline=None, width=0):
    draw.ellipse(
        (s(cx - rx), s(cy - ry), s(cx + rx), s(cy + ry)),
        fill=fill,
        outline=outline,
        width=int(s(width)),
    )


def draw_mouse(draw):
    """Мышка, выглядывающая из норы. Координаты — в пространстве 1024."""
    # Голова
    ellipse(draw, 512, 540, 188, 178, fill=FUR)
    # Уши
    for cx in (366, 658):
        circle(draw, cx, 406, 86, fill=FUR)
        circle(draw, cx, 406, 47, fill=EAR)
    # Глаза
    for ex in (452, 572):
        circle(draw, ex, 516, 28, fill=EYE)
        circle(draw, ex - 8, 508, 9, fill=(255, 255, 255))
    # Нос
    ellipse(draw, 512, 590, 27, 21, fill=NOSE)
    # Улыбка
    draw.arc((s(482), s(596), s(542), s(636)), start=20, end=160, fill=EYE, width=int(s(5)))
    # Усы
    for dy in (-22, 0, 22):
        draw.line((s(470), s(596 + dy), s(336), s(582 + dy * 1.6)), fill=WHISKER, width=int(s(5)))
        draw.line((s(554), s(596 + dy), s(688), s(582 + dy * 1.6)), fill=WHISKER, width=int(s(5)))


def draw_scene(with_background: bool, monochrome: bool = False) -> Image.Image:
    img = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    if with_background:
        for y in range(W):
            t = y / (W - 1)
            color = tuple(round(BG_TOP[i] + (BG_BOTTOM[i] - BG_TOP[i]) * t) for i in range(3))
            d.line([(0, y), (W, y)], fill=color + (255,))

    if monochrome:
        circle(d, 512, 512, 342, fill=(255, 255, 255))
        return img

    # Нора: тёмное кольцо, светлый ободок и глубина
    circle(d, 512, 512, 346, fill=RING)
    circle(d, 512, 512, 328, fill=RIM)
    circle(d, 512, 512, 313, fill=HOLE)

    draw_mouse(d)

    return img


def draw_adaptive(monochrome: bool = False) -> Image.Image:
    """Передний слой adaptive icon: арт в безопасной зоне (~70 %), фон прозрачный."""
    art = draw_scene(with_background=False, monochrome=monochrome)
    side = int(W * 0.70)
    scaled = art.resize((side, side), Image.LANCZOS)
    canvas = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    offset = (W - side) // 2
    canvas.alpha_composite(scaled, (offset, offset))
    return canvas


def save(img: Image.Image, name: str, size: int):
    OUT.mkdir(parents=True, exist_ok=True)
    img.resize((size, size), Image.LANCZOS).save(OUT / name, "PNG", optimize=True)
    print(f"{name}: {size}x{size}")


def main():
    icon = draw_scene(with_background=True)
    save(icon, "icon.png", 1024)

    save(draw_adaptive(), "adaptive-icon.png", 1024)
    save(draw_adaptive(monochrome=True), "adaptive-icon-mono.png", 1024)

    save(draw_scene(with_background=False), "splash-icon.png", 512)
    save(icon, "favicon.png", 48)

    # Превью в маленьких размерах — проверить читаемость.
    preview = Image.new("RGBA", (520, 200), (240, 242, 247, 255))
    x = 20
    for size in (48, 64, 96, 128):
        small = icon.resize((size, size), Image.LANCZOS)
        preview.alpha_composite(small, (x, 30))
        x += size + 20
    preview.save(Path(__file__).resolve().parent / "icon-preview.png")
    print("preview: tools/icon-preview.png")


if __name__ == "__main__":
    main()
