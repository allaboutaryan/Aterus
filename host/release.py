"""Build a desktop host distribution from an explicit, credential-free allowlist."""
import argparse
from pathlib import Path
import zipfile

FILES = ('aterus.py','hub.py','http_server.py','routes.py','errors.py','agents.py','pty_worker.py','windows_worker.py','terminal_view.py',
         'live_attach.py','lifecycle.py','connectivity.py','pairing.py','desktop.py','startup.py','push.py','sealed.py','context.py','workspaces.py','schemas/aterus.context.v1.json',
         'vendor/qrcodegen.py','vendor/NOTICE.md','vendor/gitleaks-LICENSE.txt','download_connector.py','build-desktop.py','desktop.spec','requirements-build.txt','requirements-push.txt','requirements-windows.txt','Start-Aterus.command',
         'Start-Aterus.cmd','Setup-Mac.command','Setup-Windows.ps1','CONNECT.md','Caddyfile.example','VERSION',
         # License files of the push packages (host/requirements-push.txt).
         'vendor/push-licenses/NOTICE.md','vendor/push-licenses/cryptography-LICENSE','vendor/push-licenses/cryptography-LICENSE.APACHE',
         'vendor/push-licenses/cryptography-LICENSE.BSD','vendor/push-licenses/cryptography-openssl.sbom.json',
         'vendor/push-licenses/cryptography-rust.cyclonedx.json','vendor/push-licenses/cffi-LICENSE','vendor/push-licenses/cffi-AUTHORS',
         'vendor/push-licenses/pycparser-LICENSE')
# Project license files live at the repo root (one level above the host source) and ship at the top of the bundle.
LICENSE_FILES = ('LICENSE','LICENSE-MIT','LICENSE-APACHE','THIRD_PARTY_NOTICES.md')


def build(source, destination):
    source, destination = Path(source).resolve(), Path(destination).resolve()
    selected = [source/name for name in FILES]
    for name in ('vendor/qrcodegen.py','vendor/NOTICE.md','vendor/gitleaks-LICENSE.txt','vendor/bin/cloudflared-LICENSE','vendor/bin/NOTICE.md','vendor/pywinpty-LICENSE.txt','vendor/PyInstaller-COPYING.txt','vendor/Python-LICENSE.txt'):
        path=source/name
        if path.is_file():selected.append(path)
    selected += [p for p in (source/'public').rglob('*') if p.is_file() and not p.is_symlink()
                 and not any(part.startswith('.') for part in p.relative_to(source/'public').parts)]
    selected = sorted(set(selected))
    licenses = [source.parent/name for name in LICENSE_FILES]
    for path in selected+licenses:
        if not path.is_file() or path.is_symlink():
            raise ValueError('Required release source missing or linked: '+path.name)
    with zipfile.ZipFile(destination,'w',zipfile.ZIP_DEFLATED) as archive:
        for path in licenses:
            archive.write(path,Path('Aterus')/path.name)
        for path in sorted(selected):
            archive.write(path,Path('Aterus')/path.relative_to(source))
    return len(selected)+len(licenses)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('destination')
    args=parser.parse_args()
    print(str(build(Path(__file__).parent,args.destination))+' source files packaged; runtime data excluded')
