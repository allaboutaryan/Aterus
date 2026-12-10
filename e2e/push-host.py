"""The e2e host: Aterus as shipped, except that push alerts are recorded instead of sent.

The end-to-end tests never reach a real push service. Each alert is still checked against the
push service allowlist, then one JSON line describing it (never its contents) is appended to
ATERUS_E2E_PUSH_LOG. Without cryptography, push is simply off, as in a source install."""
import json
import os
import runpy
import sys
from pathlib import Path

HOST = Path(__file__).resolve().parent.parent / 'host'
sys.path.insert(0, str(HOST))
import push  # noqa: E402

LOG = os.environ.get('ATERUS_E2E_PUSH_LOG', '')


def record(endpoint, body, headers, **_):
    # The host only: an endpoint is a capability, even a fake one.
    line = {'host': push.check_endpoint(endpoint)[0], 'bytes': len(body), 'urgency': headers.get('Urgency'), 'ttl': headers.get('TTL'),
            'topic': bool(headers.get('Topic')), 'vapid': headers.get('Authorization', '').startswith('vapid t=')}
    if LOG:
        with open(LOG, 'a', encoding='utf-8') as stream:
            stream.write(json.dumps(line) + '\n')
    return 201


push.send = record
sys.argv = [str(HOST / 'aterus.py')] + sys.argv[1:]
runpy.run_path(str(HOST / 'aterus.py'), run_name='__main__')
