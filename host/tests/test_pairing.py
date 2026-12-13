import unittest
from unittest.mock import Mock
from xml.etree import ElementTree
import sealed
from pairing import PairingGate,pairing_url,qr_svg


class PairingTests(unittest.TestCase):
    def setUp(self):
        self.time=1000;self.issue=Mock(return_value='device-token');self.gate=PairingGate(self.issue,clock=lambda:self.time)

    def test_never_grants_token_until_owner_approval_and_secret_proof(self):
        code=self.gate.create()['code'];pending=self.gate.request(code,'My phone')
        self.assertEqual(self.gate.status(pending['id'],pending['secret']),({'state':'pending'},None))
        self.issue.assert_not_called()
        self.assertNotIn('secret',str(self.gate.requests()))
        with self.assertRaises(ValueError):self.gate.status(pending['id'],'wrong-secret')
        self.gate.decide(pending['id'],True,pending['verification'])
        self.assertEqual(self.gate.status(pending['id'],pending['secret']),({'state':'approved'},'device-token'))
        self.issue.assert_called_once_with('My phone',channel=None)
        self.assertEqual(self.gate.status(pending['id'],pending['secret'])[0]['state'],'expired')
        with self.assertRaises(ValueError):self.gate.request(code,'Reuse')

    def test_expiration_rejection_and_connection_reset(self):
        pending=self.gate.request(self.gate.create()['code'],'Phone')
        self.gate.decide(pending['id'],False)
        self.assertEqual(self.gate.status(pending['id'],pending['secret'])[0]['state'],'rejected')
        pending=self.gate.request(self.gate.create()['code'],'Phone')
        self.time+=301
        self.assertEqual(self.gate.status(pending['id'],pending['secret'])[0]['state'],'expired')
        self.issue.assert_not_called()
        pending=self.gate.request(self.gate.create()['code'],'Phone')
        self.gate.decide(pending['id'],True,pending['verification']);self.gate.reset()
        self.assertEqual(self.gate.status(pending['id'],pending['secret'])[0]['state'],'rejected')
        self.issue.assert_not_called()

    def test_rate_limit_code_and_payload_boundary(self):
        self.gate.create()
        for _ in range(20):
            with self.assertRaises(ValueError):self.gate.request('INVALID','Phone')
        with self.assertRaisesRegex(ValueError,'Too many'):self.gate.request('INVALID','Phone')
        self.time+=601
        pending=self.gate.request(self.gate.create()['code'],'x'*1000)
        self.assertEqual(len(self.gate.requests()[0]['name']),40)
        self.assertEqual(len(pending['verification']),6)

    def test_approval_needs_the_phone_code_and_three_misses_reject(self):
        pending=self.gate.request(self.gate.create()['code'],'Phone')
        self.assertNotIn('verification',self.gate.requests()[0],'the owner screen never shows the code')
        with self.assertRaises(ValueError):self.gate.decide(pending['id'],True)
        for bad in ('','12345','1234567','abcdef',' 12 345'):
            with self.assertRaises(ValueError) as caught:self.gate.decide(pending['id'],True,bad)
            self.assertEqual(caught.exception.code,'PAIRING_CODE_FORMAT')
        wrong=str((int(pending['verification'])+1)%1000000).zfill(6)
        for left in (2,1):
            with self.assertRaises(ValueError) as caught:self.gate.decide(pending['id'],True,wrong)
            self.assertEqual(caught.exception.code,'PAIRING_CODE_MISMATCH')
            self.assertIn(str(left),str(caught.exception))
        with self.assertRaises(ValueError) as caught:self.gate.decide(pending['id'],True,wrong)
        self.assertEqual(caught.exception.code,'PAIRING_REJECTED')
        self.assertEqual(self.gate.status(pending['id'],pending['secret']),({'state':'rejected'},None))
        with self.assertRaises(ValueError):self.gate.decide(pending['id'],True,pending['verification'])
        self.assertEqual(self.gate.status(pending['id'],pending['secret']),({'state':'rejected'},None))
        self.issue.assert_not_called()

    def test_misses_are_per_request_and_a_correct_code_approves(self):
        first=self.gate.request(self.gate.create()['code'],'Phone')
        wrong=str((int(first['verification'])+1)%1000000).zfill(6)
        with self.assertRaises(ValueError):self.gate.decide(first['id'],True,wrong)
        with self.assertRaises(ValueError):self.gate.decide(first['id'],True,wrong)
        self.assertEqual(self.gate.decide(first['id'],True,first['verification']),{'state':'approved'})
        self.assertEqual(self.gate.status(first['id'],first['secret'])[0]['state'],'approved')

    def test_an_approval_is_not_undone_by_a_repeated_wrong_code(self):
        pending=self.gate.request(self.gate.create()['code'],'Phone')
        self.assertEqual(self.gate.decide(pending['id'],True,pending['verification']),{'state':'approved'})
        wrong=str((int(pending['verification'])+1)%1000000).zfill(6)
        for _ in range(3):
            self.assertEqual(self.gate.decide(pending['id'],True,wrong),{'state':'approved'},'a stale second approve changes nothing')
        self.assertEqual(self.gate.status(pending['id'],pending['secret'])[0]['state'],'approved')

    def test_requested_names_are_cleaned(self):
        pending=self.gate.request(self.gate.create()['code'],'  My\u202e\x00 phone\u200b  ')
        self.assertEqual(self.gate.requests()[0]['name'],'My phone')
        self.gate.decide(pending['id'],False)
        self.gate.request(self.gate.create()['code'],'\u202e\x01')
        self.assertEqual(self.gate.requests()[-1]['name'],'Phone','nothing printable left: the default name')

    def test_real_qr_svg_has_quiet_zone_no_embedded_secret_text_or_scripts(self):
        url=pairing_url('https://test.example','ABCDEF123456')
        data=qr_svg(url);root=ElementTree.fromstring(data)
        self.assertTrue(root.attrib['viewBox'].startswith('0 0 '))
        self.assertNotIn(url.encode(),data)
        self.assertNotIn(b'<script',data)
        self.assertGreater(len(root.find('{http://www.w3.org/2000/svg}path').attrib['d']),1000)
        for origin in ('http://test.example','https://user:pass@test.example','https://test.example/path','https://test.example/?token=x'):
            with self.assertRaises(ValueError):pairing_url(origin,'ABCDEF123456')


@unittest.skipUnless(sealed.available(), 'cryptography is not installed')
class SealedChannelAtPairing(unittest.TestCase):
    """The keys are agreed while pairing, and the phone learns this computer's only on approval."""

    def setUp(self):
        self.time = 1000
        self.issued = []
        self.gate = PairingGate(self.issue, clock=lambda: self.time)
        self.secret, self.public = sealed.generate()

    def issue(self, name, channel=None):
        self.issued.append((name, channel))
        return 'device-token'

    def pair(self, public=None):
        return self.gate.request(self.gate.create()['code'], 'My phone', public)

    def test_the_phone_learns_nothing_before_the_owner_approves(self):
        pending = self.pair(self.public)
        self.assertNotIn('relay', pending)
        self.assertNotIn('public', str(pending))
        state, token = self.gate.status(pending['id'], pending['secret'])
        self.assertEqual(state, {'state': 'pending'})
        self.assertIsNone(token)

    def test_approval_hands_over_a_room_and_this_computer_s_public_key(self):
        pending = self.pair(self.public)
        self.gate.decide(pending['id'], True, pending['verification'])
        state, token = self.gate.status(pending['id'], pending['secret'])
        self.assertEqual(token, 'device-token')
        relay = state['relay']
        self.assertRegex(relay['room'], r'^[A-Za-z0-9_-]{43}$')
        sealed.load_public(relay['public'])
        self.assertNotEqual(relay['public'], self.public, "the computer's key is its own, not the phone's")

    def test_the_device_row_keeps_the_half_of_the_channel_this_computer_needs(self):
        pending = self.pair(self.public)
        self.gate.decide(pending['id'], True, pending['verification'])
        state, _ = self.gate.status(pending['id'], pending['secret'])
        (name, channel), = self.issued
        room, secret, peer = channel
        self.assertEqual(name, 'My phone')
        self.assertEqual(room, state['relay']['room'])
        self.assertEqual(peer, self.public, "the phone's key, as the phone sent it")
        self.assertEqual(sealed.b64(sealed.public_bytes(sealed.load_private(secret))), state['relay']['public'])

    def test_the_two_ends_agree_the_same_channel(self):
        """The whole point: what this computer seals, that phone opens, and nothing else does."""
        pending = self.pair(self.public)
        self.gate.decide(pending['id'], True, pending['verification'])
        state, _ = self.gate.status(pending['id'], pending['secret'])
        (_, (room, host_secret, peer)), = self.issued
        host_keys = sealed.derive(host_secret, peer, 'host', state['relay']['public'])
        phone_keys = sealed.derive(self.secret, state['relay']['public'], 'phone', self.public)
        self.assertEqual(host_keys[0], phone_keys[1])
        frame = sealed.seal(host_keys[0], b'npm test\n', room, 1)
        self.assertEqual(sealed.open_frame(phone_keys[1], frame, room), (b'npm test\n', 1))
        # The room this pairing agreed is bound into the frame, not merely carried beside it:
        # read as a frame of any other room, it does not open.
        from cryptography.exceptions import InvalidTag
        with self.assertRaises(InvalidTag):
            sealed.open_frame(phone_keys[1], frame, sealed.b64(b'\x00' * 32))
        # And the relay cannot make it count twice by sending it twice.
        with self.assertRaises(ValueError):
            sealed.open_frame(phone_keys[1], frame, room, 1)

    def test_pairing_again_rotates_both_the_keys_and_the_room(self):
        rooms, keys = set(), set()
        for _ in range(3):
            pending = self.pair(self.public)
            self.gate.decide(pending['id'], True, pending['verification'])
            state, _ = self.gate.status(pending['id'], pending['secret'])
            rooms.add(state['relay']['room'])
            keys.add(state['relay']['public'])
        self.assertEqual(len(rooms), 3)
        self.assertEqual(len(keys), 3)

    def test_a_key_this_computer_cannot_read_is_refused_at_the_door(self):
        for bad in ('not-a-key', sealed.b64(b'\x04' + b'\x09' * 64), sealed.b64(b'\x00' * 65)):
            with self.subTest(bad[:8]), self.assertRaises(ValueError) as caught:
                self.pair(bad)
            self.assertEqual(getattr(caught.exception, 'code', None), 'PAIRING_KEY_INVALID')

    def test_a_phone_that_offers_no_key_pairs_exactly_as_before(self):
        """No WebCrypto, or an older phone: pairing works and the tunnel is still the way in."""
        pending = self.pair(None)
        self.gate.decide(pending['id'], True, pending['verification'])
        state, token = self.gate.status(pending['id'], pending['secret'])
        self.assertEqual(token, 'device-token')
        self.assertNotIn('relay', state)
        self.assertEqual(self.issued, [('My phone', None)])

    def test_a_rejected_request_hands_over_nothing(self):
        pending = self.pair(self.public)
        self.gate.decide(pending['id'], False)
        state, token = self.gate.status(pending['id'], pending['secret'])
        self.assertEqual(state, {'state': 'rejected'})
        self.assertIsNone(token)
        self.assertEqual(self.issued, [])

    def test_three_wrong_codes_still_reject_and_hand_over_nothing(self):
        """The six digits are what the owner confirms; a key alongside them changes nothing."""
        pending = self.pair(self.public)
        wrong = '%06d' % ((int(pending['verification']) + 1) % 1000000)
        for _ in range(3):
            with self.assertRaises(ValueError):
                self.gate.decide(pending['id'], True, wrong)
        state, token = self.gate.status(pending['id'], pending['secret'])
        self.assertEqual(state['state'], 'rejected')
        self.assertIsNone(token)
        self.assertEqual(self.issued, [])
