"""One-time, in-app installation of the music remover from pinned upstream files.

numpy and onnxruntime (PyPI wheels for the bundled Python 3.14) and the MDX-Net vocal model UVR-MDX-NET-Voc_FT
(Ultimate Vocal Remover's public model release). Every file is checked against its SHA-256 before it is used.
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
    ('numpy', 'https://files.pythonhosted.org/packages/74/e2/494516771374b43060c1b778b371cba53d576abd3aee1275eecd73896e3b/numpy-2.5.5-cp314-cp314-win_amd64.whl',
     '20145b11776d2f7570cd61351b156a51d3a341822282095baa819d87272bc710', 20_000_000),
    ('onnxruntime', 'https://files.pythonhosted.org/packages/e5/e9/9112e9322aef42bff80e805915b61cdcbb82577589bdd42dedf73a5ff9b6/onnxruntime-1.31.1-cp314-cp314-win_amd64.whl',
     '0a3998e18cb667ef54287556bd62291a788ed235723dd90c83b2294b24e71d81', 25_000_000),
    ('model', 'https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Voc_FT.onnx',
     '534b2070fcc7df514b13ef660dc8cbb328679c2374d04354a5c42bb14ecce111', 80_000_000),
]


def emit(phase, percent):
    print(json.dumps({'phase': phase, 'percent': percent}), flush=True)


target = Path(sys.argv[1]).resolve()
if target.name != 'music-v1' or target.parent.name != 'tools':
    raise RuntimeError('Invalid tool destination')
target.parent.mkdir(parents=True, exist_ok=True)
try:
    data = json.loads((target / 'ready.json').read_text(encoding='utf-8'))
    if data.get('version') == VERSION and (target / 'model.onnx').is_file() and (target / 'site' / 'onnxruntime').is_dir():
        emit('Ready', 100)
        sys.exit(0)
except (OSError, ValueError):
    pass

stage = target.parent / ('music-stage-' + uuid.uuid4().hex[:8])
stage.mkdir()
try:
    site = stage / 'site'
    site.mkdir()
    for index, (name, url, checksum, maximum) in enumerate(ITEMS):
        file = stage / ('model.onnx' if name == 'model' else name + '.whl')
        emit('Downloading the music remover', index * 33)
        digest = hashlib.sha256()
        with urllib.request.urlopen(url, timeout=45) as response, file.open('xb') as output:
            length = int(response.headers.get('Content-Length') or maximum)
            downloaded = 0
            last = -1
            while True:
                chunk = response.read(256 * 1024)
                if not chunk:
                    break
                downloaded += len(chunk)
                if downloaded > maximum:
                    raise RuntimeError('Download too large')
                digest.update(chunk)
                output.write(chunk)
                percent = index * 33 + min(32, int(downloaded * 33 / length))
                if percent != last:
                    emit('Downloading the music remover', percent)
                    last = percent
        if digest.hexdigest() != checksum:
            raise RuntimeError('Checksum mismatch')
        if name != 'model':
            with zipfile.ZipFile(file) as bundle:
                if len(bundle.infolist()) > 5000 or sum(item.file_size for item in bundle.infolist()) > 300_000_000:
                    raise RuntimeError('Package too large')
                for item in bundle.infolist():
                    parts = PurePosixPath(item.filename)
                    if parts.is_absolute() or '..' in parts.parts or ':' in item.filename or '\\' in item.filename:
                        raise RuntimeError('Invalid package entry')
                    if not (site / item.filename).resolve().is_relative_to(site.resolve()):
                        raise RuntimeError('Package path outside destination')
                # Only what running the model needs: conversion tools and test suites are left out (they also have
                # paths too long for some Windows folders).
                skip = ('onnxruntime/tools/', 'onnxruntime/transformers/', 'onnxruntime/quantization/', 'numpy/tests/', 'numpy/_core/tests/', 'numpy/f2py/', 'numpy/typing/tests/')
                bundle.extractall(site, [item for item in bundle.infolist() if not item.filename.startswith(skip) and '/tests/' not in item.filename])
            file.unlink()
    (stage / 'ready.json').write_text(json.dumps({'version': VERSION}), encoding='utf-8')
    if target.exists():
        target.rename(target.parent / ('music-old-' + str(uuid.uuid4())))
    stage.rename(target)
    emit('Ready', 100)
finally:
    if stage.exists() and stage.parent == target.parent and stage.name.startswith('music-stage-'):
        shutil.rmtree(stage)
