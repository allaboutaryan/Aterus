"""Turn the raw captures from `npm run media` (.artifacts/media/raw) into docs/media.

Development only, never shipped: needs Pillow in a throwaway virtual environment
(python3 -m venv /tmp/media && /tmp/media/bin/pip install pillow), so Aterus keeps zero
runtime dependencies. Screenshots become lossless WebP; the phone flow becomes an animated
GIF under 5 MB; the social preview and share image stay PNG, as the sites that show them expect.
"""
import json
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / '.artifacts' / 'media' / 'raw'
OUT = ROOT / 'docs' / 'media'
GIF_LIMIT = 5 * 1024 * 1024
SHOTS = ('mac-sessions', 'mac-session', 'phone-sessions', 'phone-question', 'phone-done')


def webp(name):
    with Image.open(RAW / (name + '.png')) as image:
        image.convert('RGB').save(OUT / (name + '.webp'), 'WEBP', lossless=True, method=6)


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
    for shot in SHOTS:
        for scheme in ('light', 'dark'):
            webp(f'{shot}-{scheme}')
    for scheme in ('light', 'dark'):
        size = gif(scheme).stat().st_size
        if size >= GIF_LIMIT:
            sys.exit(f'phone-flow-{scheme}.gif is {size} bytes, over the 5 MB limit')
    for name in ('social-preview', 'og-image'):
        png(name)
    for path in sorted(OUT.iterdir()):
        print(f'{path.stat().st_size:>9}  {path.relative_to(ROOT)}')


if __name__ == '__main__':
    main()
