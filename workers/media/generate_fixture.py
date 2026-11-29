"""Generate a two-second synthetic 16:9 test pattern with tone, locally."""
import json
from pathlib import Path
import shutil
import subprocess
import sys


def generate():
    ffmpeg, ffprobe = shutil.which("ffmpeg"), shutil.which("ffprobe")
    if not ffmpeg or not ffprobe:
        raise RuntimeError("Install FFmpeg and ffprobe on PATH before generating the fixture.")
    destination = Path(__file__).resolve().parents[2] / "artifacts" / "fixtures"
    destination.mkdir(parents=True, exist_ok=True)
    output = destination / "synthetic-16x9.mp4"
    if output.exists():
        raise RuntimeError("Fixture already exists. Move it aside before generating another.")
    command = [ffmpeg, "-hide_banner", "-loglevel", "error", "-n", "-f", "lavfi", "-i",
               "testsrc2=size=640x360:rate=24", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
               "-t", "2", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
               "-c:a", "aac", "-movflags", "+faststart", str(output)]
    subprocess.run(command, check=True, timeout=30, capture_output=True)
    result = subprocess.run([ffprobe, "-v", "error", "-show_streams", "-show_format", "-of", "json", str(output)],
                            check=True, timeout=10, capture_output=True, text=True)
    metadata = json.loads(result.stdout)
    video = next(stream for stream in metadata["streams"] if stream["codec_type"] == "video")
    audio = next(stream for stream in metadata["streams"] if stream["codec_type"] == "audio")
    if (video["width"], video["height"]) != (640, 360) or audio["codec_name"] != "aac" or not 1.9 <= float(metadata["format"]["duration"]) <= 2.2:
        raise RuntimeError("Generated fixture did not pass media validation.")
    print("Created artifacts/fixtures/synthetic-16x9.mp4 (640x360, two seconds, synthetic tone).")


if __name__ == "__main__":
    try:
        generate()
    except (RuntimeError, OSError, subprocess.SubprocessError, ValueError) as error:
        print(f"Fixture generation failed: {type(error).__name__}. Check FFmpeg availability and output path.", file=sys.stderr)
        sys.exit(1)
