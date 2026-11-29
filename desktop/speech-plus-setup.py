"""One-time, in-app download of the better English speech model (whisper small.en) from a pinned upstream commit.

Used for the subtitles of priority Shorts. About 490 MB; checked against its SHA-256 before it is used.
"""
import hashlib
import json
from pathlib import Path
import shutil
import sys
import urllib.request
import uuid

VERSION = 1
URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small.en.bin'
CHECKSUM = 'c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d'
MAXIMUM = 500_000_000


def emit(phase, percent):
    print(json.dumps({'phase': phase, 'percent': percent}), flush=True)


target = Path(sys.argv[1]).resolve()
if target.name != 'speech-plus-v1' or target.parent.name != 'tools':
    raise RuntimeError('Invalid tool destination')
target.parent.mkdir(parents=True, exist_ok=True)
try:
    data = json.loads((target / 'ready.json').read_text(encoding='utf-8'))
    if data.get('version') == VERSION and (target / 'model.bin').is_file():
        emit('Ready', 100)
        sys.exit(0)
except (OSError, ValueError):
    pass

stage = target.parent / ('speech-plus-stage-' + str(uuid.uuid4()))
stage.mkdir()
try:
    digest = hashlib.sha256()
    emit('Downloading the better speech model', 0)
    with urllib.request.urlopen(URL, timeout=45) as response, (stage / 'model.bin').open('xb') as output:
        length = int(response.headers.get('Content-Length') or MAXIMUM)
        downloaded = 0
        last = -1
        while True:
            chunk = response.read(256 * 1024)
            if not chunk:
                break
            downloaded += len(chunk)
            if downloaded > MAXIMUM:
                raise RuntimeError('Model download too large')
            digest.update(chunk)
            output.write(chunk)
            percent = min(99, int(downloaded * 100 / length))
            if percent != last:
                emit('Downloading the better speech model', percent)
                last = percent
    if digest.hexdigest() != CHECKSUM:
        raise RuntimeError('Model checksum mismatch')
    (stage / 'ready.json').write_text(json.dumps({'version': VERSION, 'model': 'model.bin'}), encoding='utf-8')
    if target.exists():
        target.rename(target.parent / ('speech-plus-old-' + str(uuid.uuid4())))
    stage.rename(target)
    emit('Ready', 100)
finally:
    if stage.exists() and stage.parent == target.parent and stage.name.startswith('speech-plus-stage-'):
        shutil.rmtree(stage)
