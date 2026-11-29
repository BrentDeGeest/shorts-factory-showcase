"""Developer build step: bundle pinned tools. End users never run Python/pip."""
import hashlib
import json
from pathlib import Path, PurePosixPath
import urllib.request
import zipfile

root = Path(__file__).resolve().parents[1]
manifest = json.loads((root / 'scripts/youtube-tools.json').read_text(encoding='utf-8'))
base = root / '.vendor'
destination = base / 'youtube'
stamp = json.dumps(manifest, sort_keys=True)
if (destination / 'manifest.json').exists():
    if json.dumps(json.loads((destination / 'manifest.json').read_text()), sort_keys=True) != stamp:
        raise RuntimeError('Tool version changed. Remove the generated .vendor/youtube folder before preparing again.')
    print('Bundled YouTube tools are already prepared.')
else:
    cache = base / 'downloads'
    cache.mkdir(parents=True, exist_ok=True)
    def obtain(item):
        archive = cache / (item['sha256'] + '.zip')
        if not archive.exists():
            with urllib.request.urlopen(item['url'], timeout=60) as response:
                content = response.read(60 * 1024 * 1024)
            if hashlib.sha256(content).hexdigest() != item['sha256']:
                raise RuntimeError('Tool download checksum did not match.')
            archive.write_bytes(content)
        with archive.open('rb') as handle:
            if hashlib.file_digest(handle, 'sha256').hexdigest() != item['sha256']:
                raise RuntimeError('Cached tool checksum did not match.')
        return archive
    def extract(archive, folder):
        folder.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(archive) as bundle:
            if sum(member.file_size for member in bundle.infolist()) > 200 * 1024 * 1024:
                raise RuntimeError('Tool archive is too large.')
            for member in bundle.infolist():
                name = PurePosixPath(member.filename)
                if name.is_absolute() or '..' in name.parts or ':' in member.filename or '\\' in member.filename or (member.external_attr >> 16) & 0o170000 == 0o120000:
                    raise RuntimeError('Unsafe tool archive entry.')
                target = (folder / member.filename).resolve()
                if not target.is_relative_to(folder.resolve()):
                    raise RuntimeError('Tool archive escaped its folder.')
            bundle.extractall(folder)
    extract(obtain(manifest['python']), destination / 'python')
    for wheel in manifest['wheels']:
        extract(obtain(wheel), destination / 'packages')
    pth = destination / 'python/python314._pth'
    pth.write_text('python314.zip\n.\n../packages\nimport site\n', encoding='utf-8')
    (destination / 'manifest.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')
    print('Pinned YouTube tools downloaded, hash-verified and prepared.')
