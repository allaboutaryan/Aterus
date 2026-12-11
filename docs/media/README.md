# README images

Every image here was captured from a real Aterus host on 127.0.0.1 with throwaway data, made-up projects (`storefront`, `api-server`) and a stand-in agent that prints scripted lines. No real agent, account or project was used, and no tunnel was started. Nothing is retouched: what each picture shows is what the page drew.

To make them again:

```bash
npm run media                                   # raw captures into .artifacts/media/raw
python3 -m venv /tmp/media-venv && /tmp/media-venv/bin/pip install pillow
/tmp/media-venv/bin/python scripts/encode-media.py   # writes docs/media
```

| File | What it is |
| --- | --- |
| `hero-{light,dark}.webp` | The README hero, 1600 × 900: the computer's session list and the phone's answer bar, each one a capture from the same run, composed by `scripts/encode-media.py` on the page's own background |
| `wordmark-{light,dark}.svg` | The name as the website sets it, in the site's own font stack. No font is embedded, so it falls back exactly as the website does |
| `phone-flow-{light,dark}.gif` | The whole flow: a session that needs you, answered from a phone (390 px wide, scaled to 360) |
| `phone-sessions-*.webp`, `phone-question-*.webp`, `phone-done-*.webp`, `phone-finish-setup-*.webp` | iPhone-size screens (390 × 844 at 2×) |
| `phone-answer-bar-*.webp` | The answer bar alone, cropped out of the phone's session screen |
| `mac-sessions-*.webp`, `mac-session-*.webp`, `mac-new-session-*.webp` | The computer at 1440 × 900 |
| `mac-workspaces-*.webp`, `mac-devices-*.webp` | The project switcher and the paired devices list, each cropped to itself so that no folder path, pairing address or QR code is in the frame |
| `tile/*.webp` | A small copy of every screenshot above, for the website's showcase wall |
| `how-it-works-*.svg` | The README diagram, a plain SVG with a title and description |
| `social-preview.png` | GitHub social preview, 1280 × 640 |
| `og-image.png` | Website share image, 1200 × 630 |
