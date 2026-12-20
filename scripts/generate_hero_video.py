#!/usr/bin/env python3
"""
Generate, download, and transcode the Hollywood Hills Have Eyes hero video assets.

Uses Google's Gemini Omni 1.2 Flash (gemini-omni-1.2-flash) via the Gemini API
Interactions endpoint (which superseded Veo 3.1 Preview in the Gemini API on
October 22, 2026 and natively generates up to 15-second 16:9 24fps clips in a
single continuous pass).

Outputs (per <asset_constraints>):
  - public/videos/club-hero.webm        (primary VP9, 24fps, muted -an, < 6 MB)
  - public/videos/club-hero.mp4         (H.264 yuv420p +faststart, 24fps, muted -an, < 8 MB)
  - public/videos/club-poster.jpg       (first-frame JPEG poster)
  - public/videos/plates/frame_*.webp   (zero-stutter 60fps ImageBitmap scrub frames)
  - public/videos/scrub-manifest.json   (canvas compositor manifest)
"""

import argparse
import base64
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
VIDEOS_DIR = ROOT_DIR / "public" / "videos"
PLATES_DIR = VIDEOS_DIR / "plates"
RAW_SOURCE_PATH = ROOT_DIR / "scripts" / "raw-hero-source.mp4"

WEBM_OUT = VIDEOS_DIR / "club-hero.webm"
MP4_OUT = VIDEOS_DIR / "club-hero.mp4"
POSTER_OUT = VIDEOS_DIR / "club-poster.jpg"
MANIFEST_OUT = VIDEOS_DIR / "scrub-manifest.json"

MAX_WEBM_BYTES = 6 * 1024 * 1024  # 6 MB strict budget
MAX_MP4_BYTES = 8 * 1024 * 1024   # 8 MB strict budget

HERO_PROMPT = """Single continuous unbroken 15-second camera shot with zero cuts or scene transitions. Keep the subject's face, eyes, and horizontal red anamorphic lens flare positioned cleanly in the upper and center two-thirds of the 16:9 widescreen frame, with darker atmospheric negative space in the lower third.

Cinematic photorealistic 35mm anamorphic medium close-up (chest-up, 16:9, shallow depth of field f/1.8) of a young woman in her early 20s standing dead-center in a dark, haze-filled underground nightclub. She has long, wavy, slightly damp copper-auburn red hair falling past her shoulders, fair skin covered in natural freckles across her nose, cheeks, forehead, and shoulders with a dewy club-sweat sheen, wearing a black halter top with metallic gold leaf-shaped studs along the V-straps. Blurred background: a warm glowing neon sign on the left wall reading "Hills" above "EYES", a spinning mirror disco ball near the top-center ceiling truss, diagonal beams of lavender-violet, cool white, and warm amber stage spotlights cutting through volumetric smoke, warm vintage tungsten wall sconces creating golden bokeh on the right wall, and dark silhouettes of clubgoers dancing.

Action choreography: At 0:00 she begins in three-quarter profile facing left with bare right shoulder toward the lens, then smoothly turns her head and shoulders to face directly into the camera as a slow dolly push-in tightens on her portrait. By 0:03 her cool hypnotic gaze curves into a subtle, knowing smirk. At 0:05 her eyes suddenly ignite into blinding white-hot cores with fiery crimson edges—twin thick volumetric red-orange laser beams shoot forward and diagonally downward toward the bottom-left and bottom-right foreground, accompanied by a razor-sharp horizontal red anamorphic lens flare streaking across both eyes. From 0:06 to 0:08 she tilts her chin slightly upward in power as the twin fiery laser cones widen through the club smoke and white-violet stage lights pulse behind her, then levels her gaze straight back into the lens with a mischievous, confident smile while the laser beams blaze steadily. From 0:08 to 0:15 she holds her captivating confident smile facing straight into the lens as the twin fiery crimson-orange laser cones blaze steadily through drifting club smoke, golden tungsten bokeh shimmers behind her, and the slow anamorphic dolly glides smoothly closer without cutting.

Audio: Two seconds of swelling dark atmospheric club synth drone dropping cleanly into a driving 126 BPM dark melodic techno beat with punchy four-on-the-floor kick drum, crisp metallic off-beat hi-hats, rolling dark sub-bass, and a warm energetic hum synced to the laser-eye ignition.

No subtitles, no watermarks, no overlaid UI text."""


def extract_video_part(interaction):
    if getattr(interaction, "output_video", None):
        return interaction.output_video
    steps = getattr(interaction, "steps", None) or []
    for step in reversed(steps):
        if getattr(step, "type", None) == "model_output":
            for content in reversed(getattr(step, "content", None) or []):
                if getattr(content, "type", None) == "video":
                    return content
    outputs = getattr(interaction, "outputs", None) or []
    for content in reversed(outputs):
        if getattr(content, "type", None) == "video":
            return content
    return None


def generate_raw_video(model: str, duration: str, resolution: str, out_path: Path) -> Path:
    if not os.environ.get("GEMINI_API_KEY"):
        raise RuntimeError(
            "GEMINI_API_KEY is not set. Save your Google AI Studio API key first."
        )

    from google import genai

    client = genai.Client()
    print(f"[generate] Requesting {duration} 16:9 {resolution} clip from {model} (background=True)...")

    interaction = client.interactions.create(
        model=model,
        input=HERO_PROMPT,
        background=True,
        response_format={
            "type": "video",
            "aspect_ratio": "16:9",
            "duration": duration,
            "resolution": resolution,
            "delivery": "uri",
        },
        timeout=300.0,
    )

    interaction_id = getattr(interaction, "id", None)
    status = getattr(interaction, "status", None)
    print(f"[generate] Interaction created: id={interaction_id} status={status}")

    poll_deadline = time.monotonic() + 900
    while status not in ("completed", "failed", "cancelled", None):
        if time.monotonic() > poll_deadline:
            raise TimeoutError(f"Timed out waiting for interaction {interaction_id} (last status: {status})")
        time.sleep(8)
        interaction = client.interactions.get(id=interaction_id)
        status = getattr(interaction, "status", None)
        print(f"[generate] Polling {interaction_id}: status={status}")

    if status in ("failed", "cancelled"):
        error = getattr(interaction, "error", None)
        raise RuntimeError(f"Video generation ended with status={status}: {error}")

    video_part = extract_video_part(interaction)
    if video_part is None:
        raise RuntimeError(f"Interaction completed without a video output part: {interaction}")

    out_path.parent.mkdir(parents=True, exist_ok=True)

    uri = getattr(video_part, "uri", None)
    data = getattr(video_part, "data", None)

    if uri:
        print(f"[download] Retrieving generated video from URI: {uri}")
        file_name = uri.split("/files/")[-1].split("?")[0] if "/files/" in uri else None
        if file_name:
            resource_name = f"files/{file_name}"
            for _ in range(30):
                try:
                    file_meta = client.files.get(name=resource_name)
                    state_name = getattr(getattr(file_meta, "state", None), "name", str(getattr(file_meta, "state", "")))
                    if state_name == "ACTIVE" or not state_name:
                        break
                    if state_name == "FAILED":
                        raise RuntimeError(f"Generated file entered FAILED state: {file_meta}")
                    print(f"[download] Waiting for file state ACTIVE (currently {state_name})...")
                    time.sleep(4)
                except Exception as exc:
                    print(f"[download] files.get check skipped ({exc}); proceeding to direct download...")
                    break
        video_bytes = client.files.download(file=uri)
        out_path.write_bytes(video_bytes)
    elif data:
        print("[download] Decoding inline base64 video payload...")
        raw_bytes = base64.b64decode(data) if isinstance(data, str) else bytes(data)
        out_path.write_bytes(raw_bytes)
    else:
        raise RuntimeError(f"Video output part contained neither uri nor data: {video_part}")

    size_mb = out_path.stat().st_size / (1024 * 1024)
    print(f"[download] Saved raw source video to {out_path} ({size_mb:.2f} MB)")
    return out_path


def run_ffmpeg(cmd: list[str]) -> None:
    print("[ffmpeg]", " ".join(cmd))
    subprocess.run(cmd, check=True)


def probe_media(path: Path) -> dict:
    res = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration,size:stream=codec_type,codec_name,width,height,r_frame_rate,pix_fmt",
            "-of",
            "json",
            str(path),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(res.stdout)


def extract_scrub_sequence(source_mp4: Path, duration: float, frame_count: int = 72) -> None:
    """Extract WebP frames for zero-stutter 60fps ImageBitmap canvas scrubbing."""
    PLATES_DIR.mkdir(parents=True, exist_ok=True)
    for old in PLATES_DIR.glob("frame_*.webp"):
        old.unlink()

    sample_fps = max(1.0, frame_count / max(duration, 1.0))
    run_ffmpeg(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(source_mp4),
            "-vf",
            f"fps={sample_fps:.4f},scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720",
            "-c:v",
            "libwebp",
            "-quality",
            "78",
            "-compression_level",
            "5",
            str(PLATES_DIR / "frame_%03d.webp"),
        ]
    )

    frames = sorted(PLATES_DIR.glob("frame_*.webp"))
    manifest = {
        "mode": "sequence",
        "duration": round(duration, 2),
        "fps": 24,
        "width": 1280,
        "height": 720,
        "plates": [
            {"src": f"/videos/plates/{f.name}", "at": round(i / max(len(frames) - 1, 1), 4)}
            for i, f in enumerate(frames)
        ],
        "landmarks": {
            "leftEye": {"x": 0.454, "y": 0.362},
            "rightEye": {"x": 0.524, "y": 0.360},
            "neon": {"x": 0.107, "y": 0.381},
            "disco": {"x": 0.356, "y": 0.145},
            "sconce": {"x": 0.913, "y": 0.365},
        },
    }
    MANIFEST_OUT.write_text(json.dumps(manifest, indent=2) + "\n")
    total_mb = sum(f.stat().st_size for f in frames) / (1024 * 1024)
    print(f"[scrub-seq] Extracted {len(frames)} WebP frames ({total_mb:.2f} MB) -> {MANIFEST_OUT}")


def transcode_assets(
    source_mp4: Path,
    target_width: int = 1280,
    target_height: int = 720,
    build_scrub_frames: bool = True,
) -> None:
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        raise RuntimeError("ffmpeg and ffprobe are required on PATH.")

    VIDEOS_DIR.mkdir(parents=True, exist_ok=True)
    vf_scale = (
        f"scale={target_width}:{target_height}:force_original_aspect_ratio=increase,"
        f"crop={target_width}:{target_height},fps=24"
    )

    # 1. Extract crisp first-frame poster
    run_ffmpeg(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(source_mp4),
            "-vf",
            f"select=eq(n\\,0),{vf_scale}",
            "-vframes",
            "1",
            "-q:v",
            "2",
            str(POSTER_OUT),
        ]
    )

    # 2. Primary VP9 WebM (24fps, muted -an, dense keyframes -g 12, < 6 MB)
    webm_attempts = [
        {"crf": "30", "bv": "2600k", "maxrate": "3000k"},
        {"crf": "34", "bv": "2000k", "maxrate": "2400k"},
        {"crf": "38", "bv": "1500k", "maxrate": "1800k"},
    ]
    for attempt in webm_attempts:
        run_ffmpeg(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(source_mp4),
                "-an",
                "-vf",
                vf_scale,
                "-c:v",
                "libvpx-vp9",
                "-crf",
                attempt["crf"],
                "-b:v",
                attempt["bv"],
                "-maxrate",
                attempt["maxrate"],
                "-bufsize",
                "4000k",
                "-g",
                "12",
                "-keyint_min",
                "12",
                "-deadline",
                "good",
                "-cpu-used",
                "2",
                "-row-mt",
                "1",
                "-pix_fmt",
                "yuv420p",
                str(WEBM_OUT),
            ]
        )
        if WEBM_OUT.stat().st_size <= MAX_WEBM_BYTES:
            break
        print(
            f"[transcode] WebM was {WEBM_OUT.stat().st_size / (1024*1024):.2f} MB (> 6 MB); retrying tighter bitrate..."
        )

    # 3. Fallback H.264 MP4 (yuv420p, +faststart, 24fps, muted -an, dense keyframes -g 12, < 8 MB)
    mp4_attempts = [
        {"crf": "22", "maxrate": "3600k"},
        {"crf": "25", "maxrate": "2800k"},
        {"crf": "28", "maxrate": "2100k"},
    ]
    for attempt in mp4_attempts:
        run_ffmpeg(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(source_mp4),
                "-an",
                "-vf",
                vf_scale,
                "-c:v",
                "libx264",
                "-preset",
                "slow",
                "-profile:v",
                "high",
                "-level",
                "4.1",
                "-crf",
                attempt["crf"],
                "-maxrate",
                attempt["maxrate"],
                "-bufsize",
                "5000k",
                "-g",
                "12",
                "-keyint_min",
                "12",
                "-sc_threshold",
                "0",
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
                str(MP4_OUT),
            ]
        )
        if MP4_OUT.stat().st_size <= MAX_MP4_BYTES:
            break
        print(
            f"[transcode] MP4 was {MP4_OUT.stat().st_size / (1024*1024):.2f} MB (> 8 MB); retrying tighter CRF..."
        )

    # 4. Verify all constraints
    print("\n=== ASSET VERIFICATION REPORT ===")
    detected_duration = 15.0
    for label, path, budget in [
        ("WebM (VP9)", WEBM_OUT, MAX_WEBM_BYTES),
        ("MP4 (H.264)", MP4_OUT, MAX_MP4_BYTES),
    ]:
        info = probe_media(path)
        size_bytes = path.stat().st_size
        streams = info.get("streams", [])
        audio_streams = [s for s in streams if s.get("codec_type") == "audio"]
        v = next((s for s in streams if s.get("codec_type") == "video"), {})
        dur = float(info.get("format", {}).get("duration", 15.0))
        detected_duration = dur
        ok_budget = size_bytes <= budget
        print(
            f"  {label}: {size_bytes / (1024*1024):.2f} MB (budget <= {budget / (1024*1024):.0f} MB: {'OK' if ok_budget else 'OVER'}) | "
            f"{v.get('width')}x{v.get('height')} @ {v.get('r_frame_rate')} fps | "
            f"codec={v.get('codec_name')} pix_fmt={v.get('pix_fmt')} | "
            f"duration={dur:.2f}s | audio_streams={len(audio_streams)}"
        )
        if audio_streams:
            raise RuntimeError(f"{path} unexpectedly contains an audio stream!")
        if not ok_budget:
            raise RuntimeError(f"{path} exceeded size budget ({size_bytes} > {budget})")

    poster_kb = POSTER_OUT.stat().st_size / 1024
    print(f"  Poster (JPG): {poster_kb:.1f} KB -> {POSTER_OUT}")

    if build_scrub_frames:
        extract_scrub_sequence(MP4_OUT, detected_duration)


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate & transcode Hollywood Hills Have Eyes hero video")
    parser.add_argument("--model", default="gemini-omni-1.2-flash", help="Gemini video model ID")
    parser.add_argument("--duration", default="15s", help="Target duration string (3s..15s)")
    parser.add_argument("--resolution", default="720p", choices=["360p", "720p", "1080p", "4k"], help="Generation resolution")
    parser.add_argument("--encode-only", type=Path, default=None, help="Skip API generation and transcode an existing local video")
    parser.add_argument("--no-scrub-frames", action="store_true", help="Skip extracting WebP sequence frames")
    args = parser.parse_args()

    source = args.encode_only
    if source is None:
        source = generate_raw_video(args.model, args.duration, args.resolution, RAW_SOURCE_PATH)
    elif not source.exists():
        raise FileNotFoundError(f"Input video not found: {source}")

    transcode_assets(source, build_scrub_frames=not args.no_scrub_frames)
    print("\nAll hero assets generated, verified, and wired into public/videos/.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
