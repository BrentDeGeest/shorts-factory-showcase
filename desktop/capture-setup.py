"""One-time, in-app installation from pinned upstream releases."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import sys
import urllib.request
import uuid
import zipfile

VERSION = 1
ITEMS = [
    ('video', 'https://github.com/GyanD/codexffmpeg/releases/download/9.0.2/ffmpeg-9.0.2-essentials_build.zip', '60f467265b1e312373dbcd92200c2618a74850f98d3d078e94296bb3fa2047ba', 180_000_000),
    ('speech', 'https://github.com/ggml-org/whisper.cpp/releases/download/b5454/whisper-bin-x64.zip', '6ba69e3482d7826214f90a6a9c84ca07782aec1e1d0c6a7c30c994fd5d816ccb', 30_000_000),
    ('model', 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-tiny.en.bin', '921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f', 100_000_000),
]

def emit(phase, percent):
    print(json.dumps({'phase': phase, 'percent': percent}), flush=True)

target = Path(sys.argv[1]).resolve()
if target.name != 'capture-v1' or target.parent.name != 'tools':
    raise RuntimeError('Invalid tool destination')
target.parent.mkdir(parents=True, exist_ok=True)
marker = target / 'ready.json'
try:
    data = json.loads(marker.read_text(encoding='utf-8'))
    if data.get('version') == VERSION and all(isinstance(data[key], str) and (target / data[key]).is_file() and (target / data[key]).resolve().is_relative_to(target) for key in ['ffmpeg', 'ffprobe', 'whisper', 'model']):
        emit('Ready', 100)
        sys.exit(0)
except (OSError, ValueError, KeyError, TypeError):
    pass

stage = target.parent / ('capture-stage-' + str(uuid.uuid4()))
stage.mkdir()
try:
    for index, (name, url, checksum, maximum) in enumerate(ITEMS):
        archive = stage / (name + ('.bin' if name == 'model' else '.zip'))
        emit('Downloading ' + name, index * 30)
        digest = hashlib.sha256()
        with urllib.request.urlopen(url, timeout=45) as response, archive.open('xb') as output:
            length = int(response.headers.get('Content-Length') or maximum)
            downloaded = 0
            last = -1
            while True:
                chunk = response.read(256 * 1024)
                if not chunk:
                    break
                downloaded += len(chunk)
                if downloaded > maximum:
                    raise RuntimeError('Tool download too large')
                digest.update(chunk)
                output.write(chunk)
                percent = index * 30 + min(29, int(downloaded * 30 / length))
                if percent != last:
                    emit('Downloading ' + name, percent)
                    last = percent
        if digest.hexdigest() != checksum:
            raise RuntimeError('Tool checksum mismatch')
        if name != 'model':
            folder = stage / name
            with zipfile.ZipFile(archive) as bundle:
                if len(bundle.infolist()) > 10000 or sum(item.file_size for item in bundle.infolist()) > 900_000_000:
                    raise RuntimeError('Tool archive too large')
                for item in bundle.infolist():
                    parts = PurePosixPath(item.filename)
                    if parts.is_absolute() or '..' in parts.parts or ':' in item.filename or '\\' in item.filename or (item.external_attr >> 16) & 0o170000 == 0o120000:
                        raise RuntimeError('Invalid archive entry')
                    if not (folder / item.filename).resolve().is_relative_to(folder.resolve()):
                        raise RuntimeError('Archive path outside destination')
                bundle.extractall(folder)
            archive.unlink()
    def find(name):
        matches = [p for p in stage.rglob(name) if p.is_file()]
        if len(matches) != 1:
            raise RuntimeError('Tool file missing')
        return matches[0].relative_to(stage).as_posix()
    data = {'version': VERSION, 'ffmpeg': find('ffmpeg.exe'), 'ffprobe': find('ffprobe.exe'), 'whisper': find('whisper-cli.exe'), 'model': 'model.bin'}
    (stage / 'ready.json').write_text(json.dumps(data), encoding='utf-8')
    if target.exists():
        target.rename(target.parent / ('capture-old-' + str(uuid.uuid4())))
    stage.rename(target)
    emit('Ready', 100)
finally:
    if stage.exists() and stage.parent == target.parent and stage.name.startswith('capture-stage-'):
        shutil.rmtree(stage)
