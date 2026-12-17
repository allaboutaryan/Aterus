"""The computer's half of the sealed channel, held to the same vectors the browser's half is.

If these two ever stop agreeing, this test says so, instead of a phone silently failing to
connect to a computer that is working perfectly well on its own terms.
"""
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import sealed  # noqa: E402

VECTORS = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'seal-vectors.json')))


@unittest.skipUnless(sealed.available(), 'cryptography is not installed')
class SealedChannel(unittest.TestCase):
    def setUp(self):
        self.host = VECTORS['host']
        self.phone = VECTORS['phone']
        self.host_keys = sealed.derive(self.host['d'], self.phone['public'], 'host', self.host['public'])
        self.phone_keys = sealed.derive(self.phone['d'], self.host['public'], 'phone', self.phone['public'])
        self.room = VECTORS['room']
        self.other = VECTORS['otherRoom']

    def opening(self, frame):
        """The key that opens a vector frame, and the high-water mark just below its counter."""
        receiving = self.phone_keys[1] if frame['from'] == 'host' else self.host_keys[1]
        return receiving, frame['counter'] - 1

    def test_both_ends_agree_the_same_two_keys(self):
        """The whole channel rests on this: each end's send key is the other's receive key."""
        self.assertEqual(self.host_keys[0], self.phone_keys[1])
        self.assertEqual(self.host_keys[1], self.phone_keys[0])

    def test_the_keys_are_the_ones_the_browser_derived(self):
        send, receive = self.host_keys
        self.assertEqual(sealed.b64(send), VECTORS['keys']['host'], 'computer to phone')
        self.assertEqual(sealed.b64(receive), VECTORS['keys']['phone'], 'phone to computer')
        self.assertEqual(sealed.b64(sealed.salt(self.host['public'], self.phone['public'])), VECTORS['salt'])

    def test_the_two_keys_are_not_the_same_key(self):
        self.assertNotEqual(*self.host_keys)

    def test_a_private_key_makes_the_public_key_the_vectors_name(self):
        private = sealed.load_private(self.host['d'])
        self.assertEqual(sealed.b64(sealed.public_bytes(private)), self.host['public'])

    def test_frames_the_browser_sealed_open_here(self):
        for frame in VECTORS['frames']:
            with self.subTest(frame['from'], counter=frame['counter']):
                receiving, last = self.opening(frame)
                plaintext, counter = sealed.open_frame(
                    receiving, sealed.unb64(frame['frame']), frame['room'], last)
                self.assertEqual(plaintext, sealed.unb64(frame['plaintext']))
                self.assertEqual(counter, frame['counter'], 'the counter is read back out of the frame')

    def test_frames_sealed_here_are_byte_for_byte_the_browser_s(self):
        """Same key, same nonce, same bytes: the two implementations are one format, not two."""
        for frame in VECTORS['frames']:
            with self.subTest(frame['from']):
                sending = self.host_keys[0] if frame['from'] == 'host' else self.phone_keys[0]
                made = sealed.seal(sending, sealed.unb64(frame['plaintext']), frame['room'],
                                   frame['counter'], sealed.unb64(frame['nonce']))
                self.assertEqual(sealed.b64(made), frame['frame'])

    def test_the_other_direction_s_key_does_not_open_it(self):
        """Two keys rather than one: a frame cannot be replayed back at the party that sent it."""
        from cryptography.exceptions import InvalidTag
        for frame in VECTORS['frames']:
            wrong = self.host_keys[1] if frame['from'] == 'host' else self.phone_keys[1]
            with self.subTest(frame['from']), self.assertRaises(InvalidTag):
                sealed.open_frame(wrong, sealed.unb64(frame['frame']), frame['room'], frame['counter'] - 1)

    def test_a_round_trip_both_ways(self):
        message = b'Which project should agents work in?'
        sent = sealed.seal(self.host_keys[0], message, self.room, 1)
        self.assertEqual(sealed.open_frame(self.phone_keys[1], sent, self.room)[0], message)
        reply = sealed.seal(self.phone_keys[0], b'y\n', self.room, 1)
        self.assertEqual(sealed.open_frame(self.host_keys[1], reply, self.room)[0], b'y\n')

    def test_the_frame_carries_a_version_a_nonce_and_a_tag(self):
        sealed_frame = sealed.seal(self.host_keys[0], b'npm test\n', self.room, 7)
        self.assertEqual(sealed_frame[0], sealed.VERSION)
        self.assertEqual(int.from_bytes(sealed_frame[1:1 + sealed.COUNTER], 'big'), 7, 'the counter is in the frame')
        self.assertEqual(len(sealed_frame),
                         1 + sealed.COUNTER + sealed.NONCE + len(b'npm test\n') + 16)

    def test_none_of_the_plaintext_is_in_the_frame(self):
        """What the relay carries, it cannot read: there is nothing of the message left in it."""
        message = b'/Users/someone/projects/storefront/src/cart.js'
        frame = sealed.seal(self.host_keys[0], message, self.room, 1)
        for length in range(4, len(message) + 1):
            for start in range(0, len(message) - length + 1):
                self.assertNotIn(message[start:start + length], frame)

    def test_a_fresh_nonce_every_time(self):
        frames = {sealed.seal(self.host_keys[0], b'npm test\n', self.room, 1) for _ in range(64)}
        self.assertEqual(len(frames), 64)

    def test_tampering_is_refused_wherever_it_lands(self):
        from cryptography.exceptions import InvalidTag
        frame = bytearray(sealed.seal(self.host_keys[0], b'npm test\n', self.room, 4))
        for where, at in (('the nonce', 11), ('the ciphertext', 23), ('the tag', len(frame) - 1)):
            broken = bytearray(frame)
            broken[at] ^= 1
            with self.subTest(where), self.assertRaises(InvalidTag):
                sealed.open_frame(self.phone_keys[1], bytes(broken), self.room, 3)
        broken = bytearray(frame)
        broken[0] = 2
        with self.subTest('the version'), self.assertRaises(ValueError):
            sealed.open_frame(self.phone_keys[1], bytes(broken), self.room, 3)
        # The counter is inside the tag's reach, so raising it is not a way past the high-water
        # mark: the frame stops opening at all.
        lifted = bytearray(frame)
        lifted[sealed.COUNTER] = 9
        with self.subTest('the counter'), self.assertRaises(InvalidTag):
            sealed.open_frame(self.phone_keys[1], bytes(lifted), self.room, 3)

    def test_a_frame_too_short_to_hold_anything_is_refused(self):
        for short in (b'', b'\x01', b'\x01' + b'\x00' * 12, b'\x01' + b'\x00' * 20):
            with self.subTest(len(short)), self.assertRaises(ValueError):
                sealed.open_frame(self.host_keys[1], short, self.room)

    def test_a_key_that_is_not_a_point_on_the_curve_is_refused(self):
        for bad in ('', 'AAAA', sealed.b64(b'\x00' * 65), sealed.b64(b'\x04' + b'\x09' * 64)):
            with self.subTest(bad[:8]), self.assertRaises(ValueError):
                sealed.load_public(bad)

    def test_a_private_key_of_the_wrong_length_is_refused(self):
        for bad in ('', sealed.b64(b'\x01' * 31), sealed.b64(b'\x01' * 33)):
            with self.subTest(len(bad)), self.assertRaises(ValueError):
                sealed.load_private(bad)

    def test_an_unknown_role_is_refused(self):
        with self.assertRaises(ValueError):
            sealed.derive(self.host['d'], self.phone['public'], 'relay', self.host['public'])

    def test_every_pairing_generates_its_own_key(self):
        """Key rotation on re-pair is not a scheduled job: a new pairing is a new key pair."""
        made = {sealed.generate()[1] for _ in range(8)}
        self.assertEqual(len(made), 8)

    def test_a_stranger_s_key_agrees_nothing(self):
        from cryptography.exceptions import InvalidTag
        secret, public = sealed.generate()
        stranger = sealed.derive(secret, self.host['public'], 'phone', public)
        frame = sealed.seal(self.host_keys[0], b'npm test\n', self.room, 1)
        with self.assertRaises(InvalidTag):
            sealed.open_frame(stranger[1], frame, self.room)

    def test_a_nonce_of_the_wrong_length_is_refused(self):
        with self.assertRaises(ValueError):
            sealed.seal(self.host_keys[0], b'x', self.room, 1, b'short')

    # ---- Replay, reorder, and the wrong room. A random nonce makes frames look different; it
    # does nothing about the same frame arriving twice, and typed input or an approval sent
    # again is a real instruction the second time. These three are the point of the counter.

    def test_a_replayed_frame_is_refused(self):
        frame = sealed.seal(self.host_keys[0], b'y\n', self.room, 1)
        plaintext, counter = sealed.open_frame(self.phone_keys[1], frame, self.room, 0)
        self.assertEqual((plaintext, counter), (b'y\n', 1))
        with self.assertRaises(ValueError):
            sealed.open_frame(self.phone_keys[1], frame, self.room, counter)

    def test_a_reordered_frame_is_refused(self):
        """A frame older than one already accepted is refused, not quietly applied out of turn."""
        first = sealed.seal(self.host_keys[0], b'one\n', self.room, 1)
        second = sealed.seal(self.host_keys[0], b'two\n', self.room, 2)
        third = sealed.seal(self.host_keys[0], b'three\n', self.room, 3)
        _, accepted = sealed.open_frame(self.phone_keys[1], third, self.room, 0)
        self.assertEqual(accepted, 3)
        for stale, name in ((first, 'the first'), (second, 'the second')):
            with self.subTest(name), self.assertRaises(ValueError):
                sealed.open_frame(self.phone_keys[1], stale, self.room, accepted)

    def test_a_frame_from_another_room_is_refused(self):
        from cryptography.exceptions import InvalidTag
        frame = sealed.seal(self.host_keys[0], b'npm test\n', self.other, 1)
        with self.assertRaises(InvalidTag):
            sealed.open_frame(self.phone_keys[1], frame, self.room, 0)

    def test_the_browser_s_frame_from_another_room_is_refused_too(self):
        """Not only our own: the same frame the browser sealed in the other room is refused."""
        from cryptography.exceptions import InvalidTag
        foreign = [f for f in VECTORS['frames'] if f['room'] == self.other]
        self.assertTrue(foreign, 'the vectors carry a frame from another room')
        for frame in foreign:
            receiving, last = self.opening(frame)
            with self.subTest(frame['from']), self.assertRaises(InvalidTag):
                sealed.open_frame(receiving, sealed.unb64(frame['frame']), self.room, last)

    def test_a_counter_outside_the_range_is_refused(self):
        for bad in (0, -1, True, 1.0, '1', sealed.LIMIT + 1):
            with self.subTest(repr(bad)), self.assertRaises(ValueError):
                sealed.seal(self.host_keys[0], b'x', self.room, bad)

    def test_a_room_that_is_not_an_id_is_refused(self):
        for bad in ('', None, 7, b'room'):
            with self.subTest(repr(bad)), self.assertRaises(ValueError):
                sealed.seal(self.host_keys[0], b'x', bad, 1)


@unittest.skipUnless(sealed.available(), 'cryptography is not installed')
class SealedChannelState(unittest.TestCase):
    """The Channel: where the counters live, so no caller has to remember the replay rule."""

    def setUp(self):
        host, phone = VECTORS['host'], VECTORS['phone']
        self.host_keys = sealed.derive(host['d'], phone['public'], 'host', host['public'])
        self.phone_keys = sealed.derive(phone['d'], host['public'], 'phone', phone['public'])
        self.room = VECTORS['room']

    def pair(self):
        computer = sealed.Channel(self.host_keys[0], self.host_keys[1], self.room)
        mobile = sealed.Channel(self.phone_keys[0], self.phone_keys[1], self.room)
        return computer, mobile

    def test_counters_advance_by_one_and_each_direction_keeps_its_own(self):
        computer, mobile = self.pair()
        for expected in (1, 2, 3):
            frame = computer.seal(b'npm test\n')
            self.assertEqual(int.from_bytes(frame[1:1 + sealed.COUNTER], 'big'), expected)
            self.assertEqual(mobile.open(frame), b'npm test\n')
        self.assertEqual((computer.sent, computer.received), (3, 0), 'the computer has received nothing')
        self.assertEqual((mobile.sent, mobile.received), (0, 3))
        self.assertEqual(computer.open(mobile.seal(b'y\n')), b'y\n', 'the reply starts its own count at 1')
        self.assertEqual((computer.received, mobile.sent), (1, 1))

    def test_a_channel_refuses_a_frame_it_has_already_accepted(self):
        computer, mobile = self.pair()
        frame = computer.seal(b'y\n')
        self.assertEqual(mobile.open(frame), b'y\n')
        with self.assertRaises(ValueError):
            mobile.open(frame)
        self.assertEqual(mobile.received, 1, 'a refused frame does not move the mark')

    def test_a_channel_resumes_from_the_counters_it_is_given(self):
        """A phone that reopens carries its counters back in, and the old frames stay shut."""
        computer, _ = self.pair()
        early = computer.seal(b'one\n')
        for _ in range(4):
            computer.seal(b'more\n')
        resumed = sealed.Channel(self.phone_keys[0], self.phone_keys[1], self.room, sent=0, received=5)
        with self.assertRaises(ValueError):
            resumed.open(early)
        self.assertEqual(resumed.open(computer.seal(b'six\n')), b'six\n')
        self.assertEqual(resumed.received, 6)


class WithoutCryptography(unittest.TestCase):
    def test_available_answers_rather_than_raising(self):
        """A host without cryptography loses the relay path; it does not fail to start."""
        self.assertIn(sealed.available(), (True, False))


if __name__ == '__main__':
    unittest.main()
