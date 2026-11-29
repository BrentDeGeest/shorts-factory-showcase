"""Optional, owner-started installation of the chat renderer from a pinned upstream release.

TwitchDownloaderCLI (MIT) draws saved Twitch chat like Twitch's own chat panel.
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
    ('renderer', 'https://github.com/lay295/TwitchDownloader/releases/download/1.56.5/TwitchDownloaderCLI-1.56.5-Windows-x64.zip', '8b1b0695f2b1b6bf0d2535fab4b84032951cded8cf4078dfdf4d58e391c813a0', 60_000_000, 100),
]


def emit(phase, percent):
    print(json.dumps({'phase': phase, 'percent': percent}), flush=True)


target = Path(sys.argv[1]).resolve()
if target.name != 'chat-v1' or target.parent.name != 'tools':
    raise RuntimeError('Invalid tool destination')
target.parent.mkdir(parents=True, exist_ok=True)
marker = target / 'ready.json'
try:
    data = json.loads(marker.read_text(encoding='utf-8'))
    if data.get('version') == VERSION and all(isinstance(data[key], str) and (target / data[key]).is_file() and (target / data[key]).resolve().is_relative_to(target) for key in ['exe']):
        emit('Ready', 100)
        sys.exit(0)
except (OSError, ValueError, KeyError, TypeError):
    pass

stage = target.parent / ('chat-stage-' + str(uuid.uuid4()))
stage.mkdir()
try:
    done = 0
    for name, url, checksum, maximum, share in ITEMS:
        archive = stage / (name + '.zip')
        phase = 'Downloading the chat renderer'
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

    data = {'version': VERSION, 'exe': find('TwitchDownloaderCLI.exe')}
    (stage / 'ready.json').write_text(json.dumps(data), encoding='utf-8')
    if target.exists():
        target.rename(target.parent / ('chat-old-' + str(uuid.uuid4())))
    stage.rename(target)
    emit('Ready', 100)
finally:
    if stage.exists() and stage.parent == target.parent and stage.name.startswith('chat-stage-'):
        shutil.rmtree(stage)
