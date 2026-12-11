# README images

Every image here was captured from a real Aterus host on 127.0.0.1 with throwaway data, made-up projects (`storefront`, `api-server`) and a stand-in agent that prints scripted lines. No real agent, account or project was used, and no tunnel was started.

To make them again:

```bash
npm run media                                   # raw captures into .artifacts/media/raw
python3 -m venv /tmp/media-venv && /tmp/media-venv/bin/pip install pillow
/tmp/media-venv/bin/python scripts/encode-media.py   # writes docs/media
```

| File | What it is |
| --- | --- |
| `phone-flow-{light,dark}.gif` | The hero: a session that needs you, answered from a phone (390 px wide, scaled to 360) |
| `phone-sessions-*.webp`, `phone-question-*.webp`, `phone-done-*.webp` | iPhone-size screens (390 × 844 at 2×) |
| `mac-sessions-*.webp`, `mac-session-*.webp` | The computer at 1440 × 900 |
| `how-it-works-*.svg` | The README diagram, a plain SVG with a title and description |
| `social-preview.png` | GitHub social preview, 1280 × 640 |
| `og-image.png` | Website share image, 1200 × 630 |
