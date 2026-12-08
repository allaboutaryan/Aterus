#!/usr/bin/env python3
"""Aterus: a local-first terminal hub. Python 3.9+, no package installation.

Entry point and compatibility surface. The implementation lives in:
  hub.py          sessions, devices, workspace-bounded files, terminal workers
  http_server.py  admission, deadlines and the central request checks
  routes.py       the route table, with declared access for every route
"""
import argparse
import os
from pathlib import Path
import signal
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer  # noqa: F401 (re-export)

from hub import AGENTS, ROOT, Hub, _open_regular_file, agent_command, open_project_file, project_file  # noqa: F401
from http_server import Handler, Server, create_server  # noqa: F401


def main():
    parser = argparse.ArgumentParser(description='Aterus — your agents, within reach')
    parser.add_argument('--port', type=int, default=4380)
    parser.add_argument('--workspace', default=str(Path.cwd()))
    parser.add_argument('--data-dir', default=str(Path.home() / '.aterus'))
    parser.add_argument('--external-terminal-view', action='store_true', help='Enable owner-approved read-only Terminal.app views on macOS')
    parser.add_argument('--opencode-bin', default='', help='Absolute path to the OpenCode executable to use')
    parser.add_argument('--public-url', default='', help='Explicit HTTPS tunnel origin; does not create a tunnel')
    args = parser.parse_args()
    if not Path(args.workspace).expanduser().is_dir():
        parser.error('Workspace does not exist')
    if args.opencode_bin:
        executable = Path(args.opencode_bin).expanduser()
        if not executable.is_absolute() or not executable.is_file() or not os.access(executable, os.X_OK):
            parser.error('--opencode-bin must identify an executable absolute file path')
        import agents
        agents.EXECUTABLES['opencode'] = str(executable)
    hub = Hub(args.data_dir, Path(args.workspace).expanduser(), args.external_terminal_view)
    server = create_server(hub, args.port, args.public_url)
    print('\n  A T E R U S  /  Your agents, within reach\n')
    print('  Open this private startup URL on your Mac:')
    print('  http://127.0.0.1:%d/#owner=%s\n' % (server.server_address[1], hub.bootstrap), flush=True)
    print('  Keep this URL private. Pair phones from Devices after local sign-in.', flush=True)
    def shutdown(*_):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, shutdown)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print('\nStopping Aterus terminals…', flush=True)
    finally:
        server.server_close()
        hub.close()


if __name__ == '__main__':
    main()
