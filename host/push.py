"""Web Push for Push to iPhone: RFC 8291 message encryption, RFC 8292 VAPID, and a sender
that only talks to the known push services over HTTPS at public addresses.

Needs the cryptography package (host/requirements-push.txt). Without it available() is False
and push stays off; nothing else in Aterus depends on it."""
import base64
import hashlib
import hmac
import http.client
import ipaddress
import json
import os
import re
import socket
import ssl
import stat
import time
from urllib.parse import urlsplit

TIMEOUT = 5                # seconds for each connect, send and read
DEADLINE = 10              # seconds for a whole send, however slowly a service answers
RESPONSE_CAP = 4096        # bytes of a push service's answer that are ever read
RECORD_SIZE = 4096
MAX_ENDPOINT = 2048
# The body is at most 4096 bytes: 86 bytes of header, the text, a delimiter and a 16-byte tag.
MAX_PAYLOAD = RECORD_SIZE - 86 - 1 - 16
VAPID_LIFETIME = 12 * 3600  # RFC 8292 allows up to 24 hours

# Push services a browser may hand out. Exact names, or any name under these domains.
EXACT_HOSTS = frozenset({'web.push.apple.com', 'fcm.googleapis.com', 'updates.push.services.mozilla.com'})
HOST_SUFFIXES = ('.push.apple.com', '.notify.windows.com')
_HOST = re.compile(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+')
_B64URL = re.compile(r'[A-Za-z0-9_-]+')
_URL_TEXT = re.compile(r'[\x21-\x7e]+')


class PushRefused(ValueError):
    """The endpoint is not one Aterus will send to."""


def available():
    try:
        import cryptography.hazmat.primitives.ciphers.aead  # noqa: F401
        import cryptography.hazmat.primitives.asymmetric.ec  # noqa: F401
    except ImportError:
        return False
    return True


def b64e(data):
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode('ascii')


def b64d(text, size):
    """Strict base64url without padding, decoding to exactly `size` bytes."""
    if not isinstance(text, str) or not _B64URL.fullmatch(text) or len(text) != (size * 8 + 5) // 6:
        raise ValueError('Not base64url of the expected length')
    return base64.urlsafe_b64decode(text + '=' * (-len(text) % 4))


def check_endpoint(url):
    """(host, path) of a push endpoint on a known push service, else ValueError."""
    if not isinstance(url, str) or len(url) > MAX_ENDPOINT or not _URL_TEXT.fullmatch(url):
        raise PushRefused('Not a push service address')
    parts = urlsplit(url)
    host = parts.netloc
    try:
        port = parts.port
    except ValueError:
        raise PushRefused('Not a push service address') from None
    if (parts.scheme != 'https' or parts.username is not None or parts.password is not None or port is not None
            or parts.fragment or not parts.path.startswith('/') or len(parts.path) < 2 or not _HOST.fullmatch(host)):
        raise PushRefused('Not a push service address')
    if host not in EXACT_HOSTS and not any(host.endswith(suffix) for suffix in HOST_SUFFIXES):
        raise PushRefused('Not a known push service')
    return host, parts.path + ('?' + parts.query if parts.query else '')


def public_addresses(host, resolve=socket.getaddrinfo):
    """Every address the name resolves to, if all of them are public; else PushRefused."""
    try:
        found = resolve(host, 443, 0, socket.SOCK_STREAM)
    except OSError:
        raise PushRefused('The push service could not be found') from None
    addresses = []
    for item in found:
        text = str(item[4][0]).split('%')[0]
        address = ipaddress.ip_address(text)
        inner = getattr(address, 'ipv4_mapped', None)
        if not address.is_global or address.is_multicast or (inner is not None and not inner.is_global):
            raise PushRefused('The push service resolved to a private address')
        if text not in addresses:
            addresses.append(text)
    if not addresses:
        raise PushRefused('The push service could not be found')
    return addresses


class _PinnedConnection(http.client.HTTPSConnection):
    """HTTPS to the address that was checked, with the certificate checked for the name."""

    def __init__(self, host, address, timeout):
        super().__init__(host, 443, timeout=timeout, context=ssl.create_default_context())
        self.address = address

    def connect(self):
        sock = socket.create_connection((self.address, 443), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


def _open(host, address, timeout):
    return _PinnedConnection(host, address, timeout)


def send(endpoint, body, headers, *, resolve=socket.getaddrinfo, opener=None, timeout=TIMEOUT, deadline=DEADLINE):
    """POST one encrypted message; the push service's status code. Redirects are not followed,
    at most RESPONSE_CAP bytes of the answer are read, and the whole send gives up after
    `deadline` seconds even if a service answers one byte at a time."""
    host, path = check_endpoint(endpoint)
    addresses = public_addresses(host, resolve)
    ends = time.monotonic() + deadline
    connection = (opener or _open)(host, addresses[0], timeout)
    try:
        request = dict(headers)
        request.update({'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
                        'Content-Length': str(len(body))})
        connection.request('POST', path, body=body, headers=request)
        response = connection.getresponse()
        remaining = RESPONSE_CAP
        while remaining > 0:
            left = ends - time.monotonic()
            if left <= 0:
                break
            if connection.sock is not None:
                connection.sock.settimeout(min(timeout, left))
            chunk = response.read1(min(1024, remaining)) if hasattr(response, 'read1') else response.read(remaining)
            if not chunk:
                break
            remaining -= len(chunk)
        return response.status
    finally:
        connection.close()


def check_keys(p256dh, auth):
    """The subscriber's public key (65 bytes, a point on P-256) and auth secret (16 bytes)."""
    from cryptography.hazmat.primitives.asymmetric import ec
    point, secret = b64d(p256dh, 65), b64d(auth, 16)
    if point[0] != 4:
        raise ValueError('Not an uncompressed P-256 key')
    ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), point)  # ValueError off the curve
    return point, secret


def _hkdf(salt, ikm, info, length):
    # One HKDF-SHA-256 block is enough for every length used here (at most 32 bytes).
    key = hmac.new(salt, ikm, hashlib.sha256).digest()
    return hmac.new(key, info + b'\x01', hashlib.sha256).digest()[:length]


def _point(key):
    from cryptography.hazmat.primitives import serialization
    return key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)


def encrypt(plaintext, p256dh, auth, *, salt=None, server_key=None):
    """One aes128gcm record (RFC 8188) keyed as RFC 8291 says, with a fresh key and salt."""
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    if len(plaintext) > MAX_PAYLOAD:
        raise ValueError('Push message too long')
    ua_public, secret = check_keys(p256dh, auth)
    server_key = server_key or ec.generate_private_key(ec.SECP256R1())
    as_public = _point(server_key)
    shared = server_key.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_public))
    ikm = _hkdf(secret, shared, b'WebPush: info\x00' + ua_public + as_public, 32)
    salt = salt or os.urandom(16)
    cek = _hkdf(salt, ikm, b'Content-Encoding: aes128gcm\x00', 16)
    nonce = _hkdf(salt, ikm, b'Content-Encoding: nonce\x00', 12)
    header = salt + RECORD_SIZE.to_bytes(4, 'big') + bytes([len(as_public)]) + as_public
    return header + AESGCM(cek).encrypt(nonce, plaintext + b'\x02', None)


def public_key(key):
    return b64e(_point(key))


def vapid_header(key, endpoint, subject, now=None):
    """Authorization header value (RFC 8292): an ES256 JWT for the push service's origin.
    subject is the https origin the phone uses, or None to leave the claim out."""
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
    parts = urlsplit(endpoint)
    claims = {'aud': parts.scheme + '://' + parts.netloc, 'exp': int(time.time() if now is None else now) + VAPID_LIFETIME}
    if subject and subject.startswith('https://'):
        claims['sub'] = subject

    def part(value):
        return b64e(json.dumps(value, separators=(',', ':')).encode())
    signing = part({'typ': 'JWT', 'alg': 'ES256'}) + '.' + part(claims)
    r, s = decode_dss_signature(key.sign(signing.encode('ascii'), ec.ECDSA(hashes.SHA256())))
    signature = r.to_bytes(32, 'big') + s.to_bytes(32, 'big')
    return 'vapid t=%s.%s, k=%s' % (signing, b64e(signature), public_key(key))


def _save_key(path, key):
    """Write the key to a fresh 0600 file beside path, then link it into place: path is either
    absent or complete, and an existing key is never replaced."""
    from cryptography.hazmat.primitives import serialization
    data = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    path = os.fspath(path)
    temporary = path + '.' + os.urandom(6).hex() + '.new'
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_NOFOLLOW', 0), 0o600)
    try:
        with os.fdopen(descriptor, 'wb') as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.link(temporary, path)  # FileExistsError if another start made one first
    finally:
        os.unlink(temporary)


def load_key(path):
    """The host's VAPID key: read from path, or made and saved there (mode 0600) the first
    time. A link at path is never followed, and a key others can read is refused."""
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    nofollow = getattr(os, 'O_NOFOLLOW', 0)
    for _ in range(2):
        if os.name == 'nt' and os.path.lexists(path) and (os.path.islink(path) or os.lstat(path).st_file_attributes & 0x400):
            raise OSError('The push key is a link')  # no O_NOFOLLOW on Windows: refuse reparse points
        try:
            descriptor = os.open(path, os.O_RDONLY | nofollow)
        except FileNotFoundError:
            key = ec.generate_private_key(ec.SECP256R1())
            try:
                _save_key(path, key)
            except FileExistsError:
                continue  # made at the same moment elsewhere: read that one
            return key
        with os.fdopen(descriptor, 'rb') as stream:
            info = os.fstat(stream.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_size > 4096:
                raise OSError('The push key is not a regular file')
            if os.name != 'nt' and info.st_mode & 0o077:
                raise OSError('The push key can be read by others')
            try:
                key = serialization.load_pem_private_key(stream.read(), None)
            except (ValueError, TypeError) as error:
                raise OSError('The push key could not be read') from error
        if not isinstance(key, ec.EllipticCurvePrivateKey) or key.curve.name != 'secp256r1':
            raise OSError('The push key is not a P-256 key')
        return key
    raise OSError('The push key could not be read')


def topic(secret, sid):
    """Topic header (RFC 8030 5.4): one per session, so a newer alert replaces an older one
    still waiting at the push service. A keyed hash, so the session id is not sent."""
    return b64e(hmac.new(secret, sid.encode(), hashlib.sha256).digest()[:24])
