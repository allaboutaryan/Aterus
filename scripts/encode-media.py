"""Turn the raw captures from `npm run media` (.artifacts/media/raw) into docs/media.

Development only, never shipped: needs Pillow in a throwaway virtual environment
(python3 -m venv /tmp/media && /tmp/media/bin/pip install pillow), so Aterus keeps zero
runtime dependencies. Screenshots become lossless WebP; the phone flow becomes an animated
GIF under 5 MB; the social preview and share image stay PNG, as the sites that show them expect.
Each screenshot also gets a small copy under docs/media/tile for the website's showcase wall,
and the computer and phone captures are composed into the README's hero picture.
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / '.artifacts' / 'media' / 'raw'
OUT = ROOT / 'docs' / 'media'
TILES = OUT / 'tile'
GIF_LIMIT = 5 * 1024 * 1024
# Every screenshot, with the width of its small copy. The website's showcase wall loads only the
# small copies; the full one is fetched when a tile is opened. The full copy is lossless WebP,
# the small one is quality-82 WebP, which no longer has to hold up to being zoomed into.
SHOTS = {
    'mac-sessions': 640,
    'mac-session': 640,
    'mac-new-session': 640,
    'mac-workspaces': 420,
    'mac-devices': 640,
    'phone-sessions': 300,
    'phone-question': 300,
    'phone-done': 300,
    'phone-finish-setup': 300,
    'phone-answer-bar': 420,
    'setup-wizard': 640,
}
# The website's own crops, kept at the resolution they were captured at. Everything above is a
# docs/README picture and is scaled back to 1x, so those files stay the size they already were;
# these are drawn on a page at about half their width, so the extra pixels are the whole point.
SITE_SHOTS = {
    'site-sessions': 640,
    'site-setup': 640,
}


# The README hero: the computer and the phone in one picture, each one a capture from this same
# run, laid on the page's own background. Nothing is drawn by hand and nothing is retouched; the
# only change is the size each capture is placed at.
HERO = (1600, 900)
HERO_COLOURS = {  # from dist/tokens.css: --bg and --border, light and dark
    'light': ('#f5f5ef', '#dedfd5'),
    'dark': ('#0f1612', '#2a362d'),
}


def rounded(image, radius, border):
    """A copy with rounded corners and a hairline frame, on a transparent background."""
    canvas = Image.new('RGBA', image.size, (0, 0, 0, 0))
    mask = Image.new('L', image.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, image.width - 1, image.height - 1), radius, fill=255)
    canvas.paste(image.convert('RGB'), (0, 0), mask)
    ImageDraw.Draw(canvas).rounded_rectangle((0, 0, image.width - 1, image.height - 1), radius,
                                             outline=border, width=1)
    return canvas


def hero(scheme):
    background, border = HERO_COLOURS[scheme]
    canvas = Image.new('RGB', HERO, background)
    with Image.open(RAW / f'mac-sessions-{scheme}.png') as desk, Image.open(RAW / f'phone-question-{scheme}.png') as phone:
        # The computer first, nearly full height, then the phone beside it, at about the size a
        # phone really is next to a laptop screen.
        desk_width = 1080
        desk = desk.convert('RGB').resize((desk_width, round(desk.height * desk_width / desk.width)), Image.LANCZOS)
        phone_height = 800
        phone = phone.convert('RGB').resize((round(phone.width * phone_height / phone.height), phone_height), Image.LANCZOS)
    desk_box = (48, (HERO[1] - desk.height) // 2)
    phone_box = (HERO[0] - 48 - phone.width, (HERO[1] - phone.height) // 2)
    if desk_box[0] + desk.width > phone_box[0]:
        sys.exit('hero: the computer and the phone overlap')
    framed_desk, framed_phone = rounded(desk, 14, border), rounded(phone, 30, border)
    canvas.paste(framed_desk, desk_box, framed_desk)
    canvas.paste(framed_phone, phone_box, framed_phone)
    target = OUT / f'hero-{scheme}.webp'
    canvas.save(target, 'WEBP', quality=90, method=6)
    return target


def webp(name, width=None, keep_scale=False):
    """One WebP. `width` makes the small copy; `keep_scale` marks a website crop."""
    target = (TILES if width else OUT) / (name + '.webp')
    with Image.open(RAW / (name + '.png')) as image:
        image = image.convert('RGB')
        if width and image.width > width:
            image = image.resize((width, round(image.height * width / image.width)), Image.LANCZOS)
        if keep_scale and not width:
            # A website crop, kept at the 2x it was captured at. Lossless would be a few hundred
            # kilobytes for a picture the home page loads on sight; quality 92 on flat UI colour
            # is indistinguishable at a fraction of the size.
            image.save(target, 'WEBP', quality=92, method=6)
        else:
            image.save(target, 'WEBP', lossless=not width, quality=82, method=6)


def gif(scheme, width=360):
    # flow-<scheme>.json: [{"file": "flow-light-00.png", "ms": 1600}, ...], written by e2e/media.shots.mjs.
    frames, durations = [], []
    for step in json.loads((RAW / f'flow-{scheme}.json').read_text()):
        with Image.open(RAW / step['file']) as image:
            image = image.convert('RGB')
            image = image.resize((width, round(image.height * width / image.width)), Image.LANCZOS)
            frames.append(image.quantize(colors=128, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE))
            durations.append(step['ms'])
    target = OUT / f'phone-flow-{scheme}.gif'
    frames[0].save(target, save_all=True, append_images=frames[1:], duration=durations, loop=0, optimize=True, disposal=1)
    return target


def png(name):
    with Image.open(RAW / (name + '.png')) as image:
        image.convert('RGB').save(OUT / (name + '.png'), optimize=True)


def main():
    if not RAW.is_dir():
        sys.exit('Run `npm run media` first.')
    OUT.mkdir(parents=True, exist_ok=True)
    TILES.mkdir(parents=True, exist_ok=True)
    for shot, width in SHOTS.items():
        for scheme in ('light', 'dark'):
            webp(f'{shot}-{scheme}')
            webp(f'{shot}-{scheme}', width)
    for shot, width in SITE_SHOTS.items():
        for scheme in ('light', 'dark'):
            webp(f'{shot}-{scheme}', keep_scale=True)
            webp(f'{shot}-{scheme}', width)
    for scheme in ('light', 'dark'):
        hero(scheme)
    for scheme in ('light', 'dark'):
        size = gif(scheme).stat().st_size
        if size >= GIF_LIMIT:
            sys.exit(f'phone-flow-{scheme}.gif is {size} bytes, over the 5 MB limit')
    for name in ('social-preview', 'og-image'):
        png(name)
    for path in sorted(OUT.rglob('*')):
        if path.is_file():
            print(f'{path.stat().st_size:>9}  {path.relative_to(ROOT)}')


if __name__ == '__main__':
    main()
