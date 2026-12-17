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
COUNTER = 8
LIMIT = 2 ** (COUNTER * 8) - 1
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


def extra(room, counter):
    """What a frame is bound to besides its own bytes: the version, the counter and the room.

    A random nonce stops two frames from looking alike. It does not stop one from being sent
    twice: a relay that keeps a copy of a frame can send it again, and typed input or an approval
    replayed is a real instruction the second time too. So the counter travels inside the tag's
    reach — change it and the frame will not open — and so does the room, which is what stops a
    frame recorded in one room from being offered as a frame of another.
    """
    if not isinstance(room, str) or not room:
        raise ValueError('A room is a non-empty id')
    if not isinstance(counter, int) or isinstance(counter, bool) or not 1 <= counter <= LIMIT:
        raise ValueError('A counter is a whole number from 1 upwards')
    return bytes([VERSION]) + counter.to_bytes(COUNTER, 'big') + room.encode('ascii')


def seal(sending, plaintext, room, counter, nonce=None):
    """One frame: version, counter, nonce, then the sealed bytes. The caller owns the counter."""
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    header = extra(room, counter)[:1 + COUNTER]
    nonce = os.urandom(NONCE) if nonce is None else nonce
    if len(nonce) != NONCE:
        raise ValueError('A nonce is 12 bytes')
    return header + nonce + AESGCM(sending).encrypt(nonce, plaintext, extra(room, counter))


def open_frame(receiving, frame, room, last=0):
    """Open a frame and return (plaintext, counter), refusing anything already seen.

    `last` is the highest counter this direction has accepted. A frame at or below it is refused
    without being handed to the caller, so a replayed frame and a frame arriving out of order are
    both refused by the same rule: the relay may reorder and repeat, and neither is trusted.
    """
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    frame = bytes(frame)
    if len(frame) <= 1 + COUNTER + NONCE or frame[0] != VERSION:
        raise ValueError('Unreadable frame')
    counter = int.from_bytes(frame[1:1 + COUNTER], 'big')
    if counter <= last:
        raise ValueError('Frame already seen')
    nonce = frame[1 + COUNTER:1 + COUNTER + NONCE]
    plaintext = AESGCM(receiving).decrypt(nonce, frame[1 + COUNTER + NONCE:], extra(room, counter))
    return plaintext, counter


class Channel:
    """The two keys, the room, and the counters: the place the replay rule cannot be forgotten.

    Anything that sends or receives on the relay goes through one of these rather than calling
    seal and open_frame itself, so there is exactly one copy of "never accept a counter twice".
    """

    def __init__(self, sending, receiving, room, sent=0, received=0):
        self.sending, self.receiving, self.room = sending, receiving, room
        self.sent, self.received = sent, received

    def seal(self, plaintext, nonce=None):
        frame = seal(self.sending, plaintext, self.room, self.sent + 1, nonce)
        self.sent += 1
        return frame

    def open(self, frame):
        plaintext, counter = open_frame(self.receiving, frame, self.room, self.received)
        self.received = counter
        return plaintext
