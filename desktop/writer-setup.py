"""Optional, owner-started installation of the local title writer from pinned upstream files.

llama.cpp (MIT) runs the model on this PC; Qwen3-4B (Apache-2.0) writes the titles. Nothing is sent anywhere.
"""
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
import sys
import urllib.request
import uuid
import zipfile

VERSION = 1
ITEMS = [
    ('runner', 'https://github.com/ggml-org/llama.cpp/releases/download/b12084/llama-b12084-bin-win-cpu-x64.zip', 'ef8728e4c9652cf940a99ea72341bfcbe295af157e24f7cffb0c7d8744e8dce8', 60_000_000, 2),
    ('model', 'https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/bc640142c66e1fdd12af0bd68f40445458f3869b/Qwen3-4B-Q4_K_M.gguf', '7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5', 2_600_000_000, 98),
]


def emit(phase, percent):
    print(json.dumps({'phase': phase, 'percent': percent}), flush=True)


target = Path(sys.argv[1]).resolve()
if target.name != 'writer-v1' or target.parent.name != 'tools':
    raise RuntimeError('Invalid tool destination')
target.parent.mkdir(parents=True, exist_ok=True)
marker = target / 'ready.json'
try:
    data = json.loads(marker.read_text(encoding='utf-8'))
    if data.get('version') == VERSION and all(isinstance(data[key], str) and (target / data[key]).is_file() and (target / data[key]).resolve().is_relative_to(target) for key in ['server', 'model']):
        emit('Ready', 100)
        sys.exit(0)
except (OSError, ValueError, KeyError, TypeError):
    pass

stage = target.parent / ('writer-stage-' + str(uuid.uuid4()))
stage.mkdir()
try:
    done = 0
    for name, url, checksum, maximum, share in ITEMS:
        archive = stage / ('model.gguf' if name == 'model' else name + '.zip')
        phase = 'Downloading title writer' if name == 'model' else 'Downloading runner'
        emit(phase, done)
        digest = hashlib.sha256()
        with urllib.request.urlopen(url, timeout=60) as response, archive.open('xb') as output:
            length = int(response.headers.get('Content-Length') or maximum)
            downloaded = 0
            last = -1
            while True:
                chunk = response.read(1024 * 1024)
                if not chunk:
                    break
                downloaded += len(chunk)
                if downloaded > maximum:
                    raise RuntimeError('Download too large')
                digest.update(chunk)
                output.write(chunk)
                percent = done + min(share - 1, int(downloaded * share / length))
                if percent != last:
                    emit(phase, percent)
                    last = percent
        if digest.hexdigest() != checksum:
            raise RuntimeError('Checksum mismatch')
        if name != 'model':
            folder = stage / name
            with zipfile.ZipFile(archive) as bundle:
                if len(bundle.infolist()) > 2000 or sum(item.file_size for item in bundle.infolist()) > 400_000_000:
                    raise RuntimeError('Archive too large')
                for item in bundle.infolist():
                    parts = PurePosixPath(item.filename)
                    if parts.is_absolute() or '..' in parts.parts or ':' in item.filename or '\\' in item.filename or (item.external_attr >> 16) & 0o170000 == 0o120000:
                        raise RuntimeError('Invalid archive entry')
                    if not (folder / item.filename).resolve().is_relative_to(folder.resolve()):
                        raise RuntimeError('Archive path outside destination')
                bundle.extractall(folder)
            archive.unlink()
        done += share

    def find(name):
        matches = [p for p in stage.rglob(name) if p.is_file()]
        if len(matches) != 1:
            raise RuntimeError('Tool file missing')
        return matches[0].relative_to(stage).as_posix()

    data = {'version': VERSION, 'server': find('llama-server.exe'), 'model': 'model.gguf'}
    (stage / 'ready.json').write_text(json.dumps(data), encoding='utf-8')
    if target.exists():
        target.rename(target.parent / ('writer-old-' + str(uuid.uuid4())))
    stage.rename(target)
    emit('Ready', 100)
finally:
    if stage.exists() and stage.parent == target.parent and stage.name.startswith('writer-stage-'):
        shutil.rmtree(stage)
