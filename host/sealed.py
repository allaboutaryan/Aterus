"""The computer's half of the sealed channel: P-256 ECDH at pairing, AES-GCM frames.

The relay carries these frames and cannot read them. It holds no key, and everything that
crosses it is ciphertext with a tag. What it can see is that a room exists, that two parties are
connected, and how many bytes moved; what it cannot see is a prompt, a path, terminal output or
which agent is running.

Needs the cryptography package (host/requirements-push.txt), the same one push already uses.
Without it available() is False and the relay path is not offered, exactly as push does; nothing
here is on the start-up path, so a host without it still runs.
"""
import base64
import hashlib
import os

VERSION = 1
NONCE = 12
# One key per direction, from the same secret. A frame sealed for the phone cannot be replayed
# back at the computer, because the computer opens with the other direction's key.
INFO = {'host': b'aterus relay v1 host->phone', 'phone': b'aterus relay v1 phone->host'}


def available():
    """Whether frames can be sealed on this computer."""
    try:
        import cryptography.hazmat.primitives.asymmetric.ec  # noqa: F401
        import cryptography.hazmat.primitives.ciphers.aead  # noqa: F401
        import cryptography.hazmat.primitives.kdf.hkdf  # noqa: F401
        return True
    except Exception:
        return False


def b64(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b'=').decode('ascii')


def unb64(text):
    text = str(text)
    return base64.urlsafe_b64decode(text + '=' * (-len(text) % 4))


def generate():
    """A fresh key pair. One per pairing, so re-pairing a phone rotates the keys by itself."""
    from cryptography.hazmat.primitives.asymmetric import ec
    private = ec.generate_private_key(ec.SECP256R1())
    return b64(private.private_numbers().private_value.to_bytes(32, 'big')), b64(public_bytes(private))


def public_bytes(private):
    from cryptography.hazmat.primitives import serialization
    return private.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)


def load_private(secret):
    from cryptography.hazmat.primitives.asymmetric import ec
    raw = unb64(secret)
    if len(raw) != 32:
        raise ValueError('A private key is 32 bytes')
    return ec.derive_private_key(int.from_bytes(raw, 'big'), ec.SECP256R1())


def load_public(text):
    from cryptography.hazmat.primitives.asymmetric import ec
    raw = unb64(text)
    # Uncompressed point only: 0x04 and the two coordinates. from_encoded_point rejects a point
    # that is not on the curve, which is the check that matters here.
    if len(raw) != 65 or raw[0] != 4:
        raise ValueError('A public key is an uncompressed P-256 point')
    return ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), raw)


def salt(host_public, phone_public):
    """The two public keys, in a fixed order, hashed: it binds the keys to the secret they make."""
    return hashlib.sha256(unb64(host_public) + unb64(phone_public)).digest()


def derive(secret, peer_public, role, own_public):
    """The two AES-GCM keys for this pairing: (send, receive), from this end's point of view."""
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.kdf.hkdf import HKDF
    if role not in INFO:
        raise ValueError('A role is host or phone')
    private = load_private(secret)
    shared = private.exchange(ec.ECDH(), load_public(peer_public))
    material = salt(own_public, peer_public) if role == 'host' else salt(peer_public, own_public)
    other = 'phone' if role == 'host' else 'host'

    def key(info):
        return HKDF(algorithm=hashes.SHA256(), length=32, salt=material, info=info).derive(shared)

    return key(INFO[role]), key(INFO[other])


def seal(sending, plaintext, nonce=None):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    nonce = os.urandom(NONCE) if nonce is None else nonce
    if len(nonce) != NONCE:
        raise ValueError('A nonce is 12 bytes')
    return bytes([VERSION]) + nonce + AESGCM(sending).encrypt(nonce, plaintext, None)


def open_frame(receiving, frame):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    frame = bytes(frame)
    if len(frame) <= 1 + NONCE or frame[0] != VERSION:
        raise ValueError('Unreadable frame')
    return AESGCM(receiving).decrypt(frame[1:1 + NONCE], frame[1 + NONCE:], None)
