# Third-party notices

Aterus's own code is available under MIT OR Apache-2.0 (see [LICENSE](LICENSE)). Aterus also bundles the third-party components below. They are not original Aterus code and each keeps its own license. The license files linked here are kept unchanged.

| Component | Version | License | License file | Where it ships |
| --- | --- | --- | --- | --- |
| [xterm.js](https://github.com/xtermjs/xterm.js) (`@xterm/xterm`) | 6.1.0-beta.304 (commit `c58ea3637f3968e0e6e79cd92cf9aace7ef89ee2`) | MIT | [host/public/vendor/xterm-LICENSE.txt](host/public/vendor/xterm-LICENSE.txt) | Host download, desktop app, served to the browser by the host |
| [QR Code generator library (Python)](https://github.com/nayuki/QR-Code-generator), Project Nayuki | 1.8.0 | MIT | Notice kept at the top of [host/vendor/qrcodegen.py](host/vendor/qrcodegen.py) | Host download, desktop app |
| [Python](https://www.python.org/) runtime and standard library | 3.13.15 (enforced by `host/build-desktop.py`) | PSF License Version 2 (with the other terms in the file) | [host/vendor/Python-LICENSE.txt](host/vendor/Python-LICENSE.txt) | Desktop app (bundled by PyInstaller) |
| Libraries built into the bundled Python ([python-build-standalone](https://github.com/astral-sh/python-build-standalone) 20260901) | OpenSSL 3.5.8, SQLite 3.53.1, Tcl/Tk 9.0.4, zlib 1.2.12, and bzip2, expat, libedit, libffi, liblzma, libuuid, mpdecimal and ncurses | Each library's own license (OpenSSL: Apache-2.0; SQLite: public domain; Tcl/Tk: Tcl/Tk license; zlib: zlib license; the others as in their files) | [host/vendor/python-licenses/](host/vendor/python-licenses/), with the source archive and its SHA-256 in [NOTICE.md](host/vendor/python-licenses/NOTICE.md) | Mac desktop app |
| [PyInstaller](https://pyinstaller.org/) bootloader | 6.16.0 | GPL-2.0-or-later with the PyInstaller bootloader exception | [host/vendor/PyInstaller-COPYING.txt](host/vendor/PyInstaller-COPYING.txt) | Desktop app |
| [cloudflared](https://github.com/cloudflare/cloudflared) | 2026.10.7; release archive `cloudflared-darwin-arm64.tgz` SHA-256 `3586ccf397e98e5f437e60e7c307ca6ac463e110580503af8bb8e6f9ebf831bd`; verified executable SHA-256 `2136431d5eb467bf447d2ee514b713e192719b143aec1d9e09bf7dc290d5bb12`; in the Mac app, PyInstaller replaces Cloudflare's code signature with an ad-hoc one (the code is unchanged), so the app executable SHA-256 is `dd6982c0382068e32d8e0d5fcda2b1d9a54a57495262c6d2239315f6142056ff` | Apache-2.0 | [host/vendor/bin/cloudflared-LICENSE](host/vendor/bin/cloudflared-LICENSE) | macOS Apple Silicon desktop app |
| [pywinpty](https://github.com/andfoy/pywinpty) | 3.1.2; license file taken from the PyPI source package `pywinpty-3.1.2.tar.gz` SHA-256 `03e2d2abe7c0df64db354233c83479b2b43d9fdd1badceea994259ca3819b203` | MIT | [host/vendor/pywinpty-LICENSE.txt](host/vendor/pywinpty-LICENSE.txt) | Windows desktop build only |

More detail:

- xterm.js: [host/public/vendor/NOTICE.txt](host/public/vendor/NOTICE.txt).
- QR Code generator: [host/vendor/NOTICE.md](host/vendor/NOTICE.md), with the upstream source link and SHA-256.
- cloudflared: [host/vendor/bin/NOTICE.md](host/vendor/bin/NOTICE.md), with the release and archive SHA-256. The binary itself is not stored in this repo; `host/download_connector.py` fetches and verifies it before a desktop build.
- Python: `host/build-desktop.py` refuses to build with any Python other than 3.13.15. The license file is the one shipped with that Python.
- pywinpty: pinned by version and SHA-256 in `host/requirements-build.txt` and collected by `host/desktop.spec` on Windows only. The Mac app does not include pywinpty.

`axe-core` is a development dependency used only for tests. It is not shipped.
