"""Expiring, approval-gated device pairing; no device token exists before approval."""
import collections
import hashlib
import hmac
import re
import secrets
import threading
import time
import unicodedata
from urllib.parse import urlsplit
import sealed
from errors import ApiError
from vendor.qrcodegen import QrCode


DEVICE_NAME_LIMIT = 40
WRONG_CODE_LIMIT = 3


def _unsafe_character(character):
    # Control (Cc), format (Cf: bidirectional overrides, zero-width marks), lone surrogate (Cs),
    # private-use (Co), unassigned (Cn) and line/paragraph separator (Zl, Zp) characters.
    return unicodedata.category(character) in ('Cc', 'Cf', 'Cs', 'Co', 'Cn', 'Zl', 'Zp')


def clean_device_name(name):
    """A phone's own suggestion: drop unsafe characters, tidy spaces, cap the length."""
    text = ''.join(' ' if c.isspace() else c for c in str(name) if c.isspace() or not _unsafe_character(c))
    return ' '.join(text.split())[:DEVICE_NAME_LIMIT].strip() or 'Phone'


def valid_device_name(name):
    """An owner's rename: 1-40 characters after trimming, no control or format characters."""
    if not isinstance(name, str):
        return None
    text = name.strip()
    if not 0 < len(text) <= DEVICE_NAME_LIMIT or any(_unsafe_character(c) for c in text):
        return None
    return text


class PairingGate:
    def __init__(self, issue_device, codes=None, *, clock=time.time):
        self.issue_device = issue_device
        self.codes = codes if codes is not None else {}
        self.clock = clock
        self.lock = threading.RLock()
        self.pending = {}
        self.attempts = collections.deque()

    def reset(self):
        with self.lock:
            self.codes.clear()
            for record in self.pending.values():
                if record['state'] in ('pending','approved'):
                    record['state']='rejected'

    def create(self):
        with self.lock:
            code=secrets.token_hex(6).upper()
            self.codes.clear();self.codes[code]=self.clock()+600
            return {'code':code,'expires_in':600}

    def channel(self, public_key):
        """This computer's half of a sealed channel for one phone, or None if it cannot make one.

        A fresh key pair and a fresh room per pairing, so pairing a phone again rotates both. A
        host without the cryptography package simply has no relay to offer; pairing still works
        and the quick tunnel is still there, unchanged and still off until you choose it.
        """
        if not public_key or not sealed.available():
            return None
        try:
            sealed.load_public(public_key)
        except Exception:
            raise ApiError('That phone sent a key this computer cannot read. Scan a new QR code on the phone.', 'PAIRING_KEY_INVALID')
        secret, public = sealed.generate()
        return {'room': sealed.b64(secrets.token_bytes(32)), 'secret': secret, 'public': public, 'peer': str(public_key)}

    def request(self, code, name, public_key=None):
        with self.lock:
            now=self.clock()
            while self.attempts and self.attempts[0] < now-600:self.attempts.popleft()
            code=str(code).strip().upper()
            expiry=self.codes.get(code,0)
            if expiry<=now:
                if len(self.attempts)>=20:raise ApiError('Too many pairing attempts. Try again in ten minutes.','RATE_LIMITED')
                self.attempts.append(now)
                self.codes.pop(code,None)
                raise ApiError('Pairing code is invalid or expired. Generate a new code on the computer.','PAIRING_INVALID')
            self.pending={key:r for key,r in self.pending.items() if r['expires_at']>now}
            if len(self.pending)>=32:raise ApiError('Too many pending devices. Reject unused requests on the computer.','PAIRING_FULL')
            self.codes.pop(code)
            channel=self.channel(public_key)
            identity,secret=secrets.token_hex(16),secrets.token_urlsafe(32)
            verification=str(secrets.randbelow(1000000)).zfill(6)
            self.pending[identity]={'id':identity,'name':clean_device_name(name),
                'hash':hashlib.sha256(secret.encode()).hexdigest(),'verification':verification,
                'expires_at':min(expiry,now+300),'state':'pending','misses':0,'channel':channel}
            return {'id':identity,'secret':secret,'verification':verification,'expires_in':int(min(expiry-now,300))}

    def requests(self):
        with self.lock:
            now=self.clock()
            # No verification code: the owner types the one the phone shows.
            return [{key:r[key] for key in ('id','name','expires_at')} for r in self.pending.values() if r['state']=='pending' and r['expires_at']>now]

    def decide(self, identity, approve, code=None):
        """Reject, or approve only with the phone's 6-digit code; three wrong codes reject."""
        with self.lock:
            record=self.pending.get(identity)
            if not record or record['expires_at']<=self.clock():raise ApiError('Pair request expired; request a new pairing code','PAIRING_EXPIRED')
            if record['state'] not in ('pending','approved'):raise ValueError('This request is no longer awaiting a decision')
            if approve:
                # Already approved (a stale or repeated submit): nothing to check, nothing to count.
                if record['state']=='approved':return {'state':'approved'}
                if not isinstance(code,str) or not re.fullmatch(r'[0-9]{6}',code):
                    raise ApiError('Enter the 6-digit code shown on the phone.','PAIRING_CODE_FORMAT')
                if not hmac.compare_digest(record['verification'].encode(),code.encode()):
                    record['misses']=record.get('misses',0)+1
                    left=WRONG_CODE_LIMIT-record['misses']
                    if left<=0:
                        record['state']='rejected'
                        raise ApiError('That code did not match three times, so the request was rejected. Scan a new QR code on the phone.','PAIRING_REJECTED')
                    raise ApiError('That code does not match the phone. %d %s left.'%(left,'try' if left==1 else 'tries'),'PAIRING_CODE_MISMATCH')
            record['state']='approved' if approve else 'rejected'
            return {'state':record['state']}

    def status(self, identity, secret):
        with self.lock:
            record=self.pending.get(identity)
            digest=hashlib.sha256(str(secret).encode()).hexdigest()
            if not record or not hmac.compare_digest(record['hash'],digest):raise ApiError('Pairing request could not be verified','PAIRING_INVALID')
            if record['expires_at']<=self.clock():return {'state':'expired'},None
            state=record['state']
            if state=='approved':
                channel=record.get('channel')
                token=self.issue_device(record['name'], channel=(channel['room'],channel['secret'],channel['peer']) if channel else None)
                record['state']='claimed'
                answer={'state':'approved'}
                if channel:
                    answer['relay']={'room':channel['room'],'public':channel['public']}
                return answer,token
            if state=='claimed':return {'state':'expired'},None
            return {'state':state},None


def pairing_url(origin, code):
    parsed=urlsplit(origin)
    if parsed.scheme!='https' or not parsed.hostname or parsed.username is not None or parsed.password is not None or parsed.path not in ('','/') or parsed.query or parsed.fragment:
        raise ValueError('A trusted HTTPS connection is required before QR pairing')
    if not re.fullmatch(r'[A-F0-9]{12}',code):raise ApiError('Invalid pairing code','PAIRING_INVALID')
    return origin.rstrip('/')+'/#pair='+code


def qr_svg(url):
    # QR encoding uses unmodified, MIT-licensed Project Nayuki v1.8.0.
    qr=QrCode.encode_text(url,QrCode.Ecc.MEDIUM)
    size=qr.get_size();border=4
    path=' '.join(f'M{x+border},{y+border}h1v1h-1z' for y in range(size) for x in range(size) if qr.get_module(x,y))
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size+border*2} {size+border*2}" role="img" aria-label="Pair this phone" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white"/><path d="{path}" fill="black"/></svg>').encode()
