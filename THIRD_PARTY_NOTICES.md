# Third-party notices

Aterus's own code is available under MIT OR Apache-2.0 (see [LICENSE](LICENSE)). Aterus also bundles the third-party components below. They are not original Aterus code and each keeps its own license. The license files linked here are kept unchanged.

| Component | Version | License | License file | Where it ships |
| --- | --- | --- | --- | --- |
| [xterm.js](https://github.com/xtermjs/xterm.js) (`@xterm/xterm`) | 6.1.0-beta.304 (commit `c58ea3637f3968e0e6e79cd92cf9aace7ef89ee2`) | MIT | [host/public/vendor/xterm-LICENSE.txt](host/public/vendor/xterm-LICENSE.txt) | Host download, desktop app, served to the browser by the host |
| [QR Code generator library (Python)](https://github.com/nayuki/QR-Code-generator), Project Nayuki | 1.8.0 | MIT | Notice kept at the top of [host/vendor/qrcodegen.py](host/vendor/qrcodegen.py) | Host download, desktop app |
| [Python](https://www.python.org/) runtime and standard library | Not pinned in this repo | PSF License Version 2 (with the other terms in the file) | [host/vendor/Python-LICENSE.txt](host/vendor/Python-LICENSE.txt) | Desktop app (bundled by PyInstaller) |
| [PyInstaller](https://pyinstaller.org/) bootloader | 6.16.0 | GPL-2.0-or-later with the PyInstaller bootloader exception | [host/vendor/PyInstaller-COPYING.txt](host/vendor/PyInstaller-COPYING.txt) | Desktop app |
| [cloudflared](https://github.com/cloudflare/cloudflared) | 2026.10.7 | Apache-2.0 | [host/vendor/bin/cloudflared-LICENSE](host/vendor/bin/cloudflared-LICENSE) | macOS Apple Silicon desktop app |
| [pywinpty](https://github.com/andfoy/pywinpty) | 3.1.2 | MIT | No license file in this repo | Windows desktop app only |

More detail:

- xterm.js: [host/public/vendor/NOTICE.txt](host/public/vendor/NOTICE.txt).
- QR Code generator: [host/vendor/NOTICE.md](host/vendor/NOTICE.md), with the upstream source link and SHA-256.
- cloudflared: [host/vendor/bin/NOTICE.md](host/vendor/bin/NOTICE.md), with the release and archive SHA-256. The binary itself is not stored in this repo; `host/download_connector.py` fetches and verifies it before a desktop build.
- Python: the desktop build uses whichever Python runs PyInstaller; this repo does not pin that version.
- pywinpty: pinned in `host/requirements-build.txt` and collected by `host/desktop.spec` on Windows only. Its license file is not stored in this repo.

`axe-core` is a development dependency used only for tests. It is not shipped.
