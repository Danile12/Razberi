"""Build a portable archive and a Debian package without executing downloaded code."""
import base64
import gzip
import hashlib
import io
from pathlib import Path, PurePosixPath
import re
import tarfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'dist'
VENDOR = {
    'qr': {'qrcode.js': 'qrcode.js'},
    'scan': {'dist/jsQR.js': 'jsQR.js'},
    'ocr': {'dist/tesseract.min.js': 'tesseract.min.js', 'dist/worker.min.js': 'worker.min.js'},
    'core': {'tesseract-core-lstm.wasm.js': 'core.js', 'LICENSE': 'Apache-2.txt'},
}


def assets():
    web = {p.name: p.read_bytes() for p in (ROOT / 'web').iterdir()
           if p.suffix in {'.html', '.css', '.js', '.ttf', '.svg', '.txt'}}
    # Share pinned package URLs and checksums with the other two clients.
    manifest = (ROOT / 'vendor.ps1').read_text(encoding='utf-8')
    specs = {n: (url, sha) for n, url, sha in
             re.findall(r"^Package '([^']+)' '(https://registry.npmjs.org/[^']+)' '([^']+)'", manifest, re.M)}
    for name, members in VENDOR.items():
        url, digest = specs[name]
        cache = OUT / (name + '.tgz')
        if not cache.exists():
            with urllib.request.urlopen(url, timeout=60) as response:
                data = response.read()
        else:
            data = cache.read_bytes()
        if hashlib.sha512(data).digest() != base64.b64decode(digest):
            raise ValueError(f'Incorrect SHA-512: {name}')
        cache.write_bytes(data)
        with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as archive:
            for source, dest in members.items():
                web[dest] = archive.extractfile('package/' + source).read()
    pattern = b't?t:t.data})).join("+")'
    if web['worker.min.js'].count(pattern) != 1:
        raise ValueError('Unexpected OCR worker')
    web['worker.min.js'] = (b'// Modified by Razberi: initialize from language codes.\n' +
                            web['worker.min.js'].replace(pattern, pattern.replace(b'.data', b'.code')))
    return web


def tar(files):
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode='w', format=tarfile.GNU_FORMAT) as archive:
        for folder in sorted({str(p) for name in files for p in PurePosixPath(name).parents}):
            info = tarfile.TarInfo('./' if folder == '.' else './' + folder + '/')
            info.type, info.mode = tarfile.DIRTYPE, 0o755
            info.uname = info.gname = 'root'
            archive.addfile(info)
        for name, data in sorted(files.items()):
            info = tarfile.TarInfo('./' + name)
            info.mode = 0o755 if name.endswith('/razberi') else 0o644
            info.uname = info.gname = 'root'
            info.size = len(data)
            archive.addfile(info, io.BytesIO(data))
    return gzip.compress(buffer.getvalue(), mtime=0)


def deb(files, version):
    size = sum((len(data) + 1023) // 1024 for data in files.values())
    control = f"""Package: razberi
Version: {version}-1
Architecture: all
Section: utils
Priority: optional
Maintainer: Danile12 <Danile12@users.noreply.github.com>
Installed-Size: {size}
Depends: python3 (>= 3.10), python3-pyqt6, python3-pyqt6.qtwebchannel, python3-pyqt6.qtwebengine (>= 6.4), python3-cryptography, libqt6svg6, ca-certificates
Recommends: python3-xlib, libnotify-bin, qt6-wayland, gnome-screenshot | kde-spectacle | flameshot
Homepage: https://github.com/Danile12/Razberi
Description: Разбери потом — заметки, ссылки, снимки и файлы
 Локальная библиотека с напоминаниями, поиском и синхронизацией с Android.
"""
    result = bytearray(b'!<arch>\n')
    for name, payload in [('debian-binary', b'2.0\n'), ('control.tar.gz', tar({'control': control.encode()})),
                          ('data.tar.gz', tar(files))]:
        result.extend(f'{name:<16}{0:<12}{0:<6}{0:<6}100644  {len(payload):<10}`\n'.encode())
        result.extend(payload)
        if len(payload) % 2:
            result.extend(b'\n')
    return result


def main():
    OUT.mkdir(exist_ok=True)
    version = (ROOT / 'linux/VERSION').read_text().strip()
    web = assets()
    files = {'web/' + name: data for name, data in web.items()}
    for name in ['main.py', 'services.py', 'desktop.py', 'lan.py', 'bridge.js', 'VERSION']:
        files[name] = (ROOT / 'linux' / name).read_bytes().replace(b'\r\n', b'\n')
    files['README.md'] = (ROOT / 'README.md').read_bytes()
    portable = {'Razberi/' + name: data for name, data in files.items()}
    portable['Razberi/razberi'] = b'#!/bin/sh\nexec python3 -B "$(dirname "$(readlink -f "$0")")/main.py" "$@"\n'
    package = {'usr/share/razberi/' + name: data for name, data in files.items()}
    package['usr/bin/razberi'] = b'#!/bin/sh\nexec /usr/bin/python3 -B /usr/share/razberi/main.py "$@"\n'
    package['usr/share/applications/razberi.desktop'] = (ROOT / 'linux/razberi.desktop').read_bytes().replace(b'\r\n', b'\n')
    package['usr/share/icons/hicolor/scalable/apps/razberi.svg'] = web['pocket.svg']
    for name, data in [('Razberi-linux.tar.gz', tar(portable)), ('Razberi-linux.deb', deb(package, version))]:
        (OUT / name).write_bytes(data)
        print(hashlib.sha256(data).hexdigest(), name)


if __name__ == '__main__':
    main()
