# Hollywood Hills Have Eyes

Scroll-choreographed underground nightclub landing page with a fixed full-bleed 15-second hero video (`WebM` VP9 primary + `H.264` MP4 fallback + first-frame JPEG poster), lower-third safe-zone typography, residency lineup calendar, house protocols, and VIP table concierge.

## Quick Start (Run Locally)

**Prerequisites:** Node.js 18+ (or Bun).

```bash
git clone https://github.com/ecymk/hollywood-hills-have-eyes.git
cd hollywood-hills-have-eyes
npm install
npm start
```

Then open **http://localhost:8080** in your browser.

- **Scroll** down to scrub the fixed-frame hero video smoothly through all 4 chapters (`00:00` → `00:15`).
- Use the chapter indicator bars in the lower right to jump directly between beats, or toggle **MODE: SCROLL** / **MODE: LOOP** for continuous playback.

## Swap In Your Own Local MP4 (`clubhillshaveeyes.mp4`)

If you have `clubhillshaveeyes.mp4` in your local `Downloads` folder and want to convert it for butter-smooth scroll scrubbing (`24fps`, muted `-an`, dense keyframes `-g 12`, VP9 WebM `< 6 MB`, H.264 `yuv420p` `+faststart` MP4 `< 8 MB`, and first-frame poster):

**Prerequisites:** `ffmpeg` (`brew install ffmpeg` on macOS) and Python 3.10+.

```bash
python3 scripts/generate_hero_video.py --encode-only ~/Downloads/clubhillshaveeyes.mp4
```

This automatically writes and verifies:
- `public/videos/club-hero.webm` (VP9, `< 6 MB`)
- `public/videos/club-hero.mp4` (H.264 `yuv420p` `+faststart`, `< 8 MB`)
- `public/videos/club-poster.jpg` (frame-0 JPEG poster)

## Generate Full AI Motion Video via Gemini API

To generate a fresh 15-second 16:9 24fps clip directly from the cinematic prompt using **Gemini Omni 1.2 Flash** (`gemini-omni-1.2-flash`) and automatically transcode all three web assets:

```bash
pip install "google-genai>=2.21.0"
export GEMINI_API_KEY="your-paid-tier-google-ai-studio-key"
python3 scripts/generate_hero_video.py --resolution 720p --duration 15s
```

## Project Structure

```text
├── server.js                      # Express server with HTTP byte-range (206) support for smooth video scrubbing
├── package.json                   # Node.js start script (binds PORT / 8080)
├── public/
│   ├── index.html                 # Fixed cinema stage, lower-third chapters, lineup, protocols, VIP concierge
│   ├── styles.css                 # Safe-zone framing (upper 2/3 unobstructed), bottom-up vignette, editorial theme
│   ├── app.js                     # RAF-damped scroll scrubber, chapter choreography, loop toggle & concierge modal
│   └── videos/
│       ├── club-hero.webm         # Primary VP9 15s hero video (3.11 MB)
│       ├── club-hero.mp4          # H.264 yuv420p +faststart fallback (4.36 MB)
│       └── club-poster.jpg        # Frame-0 poster image (127 KB)
└── scripts/
    ├── generate_hero_video.py     # Gemini Omni 1.2 Flash generator + ffmpeg transcode & budget verifier
    └── hero-first-frame-ref.jpg   # Approved 35mm cinema reference keyframe
```

## Environment Variables

- `PORT` — Server listening port (defaults to `8080`).
- `GEMINI_API_KEY` — Optional; only needed when running `scripts/generate_hero_video.py` to generate new AI video footage.
