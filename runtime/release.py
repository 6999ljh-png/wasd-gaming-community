"""Make portable archives from a clean npm run pack:app build. No network access."""
import argparse
import hashlib
from pathlib import Path
import stat
import tarfile
import zipfile

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / 'standalone'
# Published at https://nodejs.org/dist/v24.22.3/SHASUMS256.txt
RUNTIMES = {
    'Windows-x64': ('node-v24.22.3-win-x64.zip',
                    'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f'),
    'Mac-Apple-Silicon': ('node-v24.22.3-darwin-arm64.tar.gz',
                          'ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd'),
}


def runtime(directory, target):
    source, digest = RUNTIMES[target]
    path = directory / source
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError('Unexpected Node.js distribution: ' + str(path))
    if target == 'Windows-x64':
        base = source.removesuffix('.zip')
        with zipfile.ZipFile(path) as package:
            yield 'runtime/node.exe', package.read(base + '/node.exe')
            yield 'runtime/LICENSE', package.read(base + '/LICENSE')
    else:
        base = source.removesuffix('.tar.gz')
        with tarfile.open(path, 'r:gz') as package:
            yield 'runtime/node', package.extractfile(base + '/bin/node').read()
            yield 'runtime/LICENSE', package.extractfile(base + '/LICENSE').read()


def add(output, name, data):
    entry = zipfile.ZipInfo('WASD/' + name)
    entry.create_system = 3
    entry.date_time = (2026, 12, 27, 0, 0, 0)
    executable = name.endswith('.command') or name.startswith('runtime/node')
    entry.external_attr = (stat.S_IFREG | (0o755 if executable else 0o644)) << 16
    output.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)


def archive(destination, target, runtimes):
    filename = destination / ('WASD-' + target + '.zip')
    with zipfile.ZipFile(filename, 'w') as output:
        # Explicit allow list. Never collect local accounts, uploads or saved games.
        for name in ['wasd.mjs', 'HONO-LICENSE.txt', '使用说明.md']:
            add(output, name, (APP / name).read_bytes())
        for name in ['start', 'sample']:
            for ext in ['.cmd', '.command']:
                if target == 'Windows-x64' and ext != '.cmd':
                    continue
                if target == 'Mac-Apple-Silicon' and ext != '.command':
                    continue
                add(output, name + ext, (APP / (name + ext)).read_bytes())
        for directory in ['site', 'migrations', 'node_modules/@electric-sql/pglite']:
            for file in sorted((APP / directory).rglob('*')):
                if file.is_file() and not file.is_symlink():
                    add(output, file.relative_to(APP).as_posix(), file.read_bytes())
        if target in RUNTIMES:
            for name, data in runtime(runtimes, target):
                add(output, name, data)
    with zipfile.ZipFile(filename) as package:
        if package.testzip():
            raise ValueError('Invalid archive: ' + str(filename))
        for item in ['site/index.html', 'site/third-party-licenses.txt', 'site/art/duo.webp',
                     'node_modules/@electric-sql/pglite/dist/pglite.wasm', 'wasd.mjs']:
            package.getinfo('WASD/' + item)
    print(filename.name, filename.stat().st_size, hashlib.sha256(filename.read_bytes()).hexdigest())


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path, default=ROOT / 'dist')
    parser.add_argument('--runtimes', type=Path, help='Directory of official Windows and macOS Node.js archives')
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    archive(args.out, 'Universal', None)
    if args.runtimes:
        for platform in RUNTIMES:
            archive(args.out, platform, args.runtimes)
