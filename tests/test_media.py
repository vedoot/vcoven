import tempfile
import unittest
import wave
from pathlib import Path

from PIL import Image
import vcoven as vc


class MediaTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def test_banner_keeps_transparency_and_padding(self):
        path = self.root / 'test.png'
        source = Image.new('RGBA', (64, 64), (40, 50, 60, 0))
        source.putpixel((1, 1), (10, 20, 30, 128))
        source.save(path)
        result = vc.load_banner_image(path)
        self.assertEqual(result.size, (256, 128))
        self.assertEqual(result.getpixel((0, 0))[3], 0)
        self.assertEqual(result.getpixel((96, 32))[3], 0)
        self.assertEqual(result.getpixel((97, 33)), (10, 20, 30, 128))

    def test_unique_sound(self):
        track = self.root / 'Pokemon-Emerald.WAV'
        track.touch()
        self.assertEqual(vc.find_sound(self.root, 'Pokémon Emerald'), track)
        with self.assertRaises(vc.VcovenError):
            vc.find_sound(self.root, 'Pokémon Emerald Rogue')
        (self.root / 'Pokemon Emerald.wav').touch()
        with self.assertRaises(vc.VcovenError):
            vc.find_sound(self.root, 'Pokémon Emerald')

    def test_mono_clip_becomes_three_seconds_of_stereo(self):
        source, dest = self.root / 'source.wav', self.root / 'dest.wav'
        with wave.open(str(source), 'wb') as wav:
            wav.setparams((1, 2, 8000, 0, 'NONE', ''))
            wav.writeframes(bytes(16000) + b'\x34\x12' * 48000)
        vc.write_sound_clip(source, dest, 1.0)
        with wave.open(str(dest), 'rb') as wav:
            self.assertEqual(wav.getnchannels(), 2)
            self.assertEqual(wav.getnframes(), 24000)
            self.assertEqual(wav.readframes(24000), b'\x34\x12' * 48000)
        vc.write_sound_clip(source, dest, 6.0)
        with wave.open(str(dest), 'rb') as wav:
            self.assertEqual(wav.getnframes(), 8000)
        for start in [-1, 7, float('nan')]:
            with self.assertRaises(vc.VcovenError):
                vc.write_sound_clip(source, dest, start)

    def test_stereo_preserves_channel_order(self):
        source, dest = self.root / 'stereo.wav', self.root / 'dest.wav'
        samples = bytes.fromhex('0100 0200 0300 0400')
        with wave.open(str(source), 'wb') as wav:
            wav.setparams((2, 2, 22050, 0, 'NONE', ''))
            wav.writeframes(samples)
        vc.write_sound_clip(source, dest)
        with wave.open(str(dest), 'rb') as wav:
            self.assertEqual(wav.getnchannels(), 2)
            self.assertEqual(wav.readframes(2), samples)

    def test_silent_banner_is_stereo(self):
        dest = self.root / 'silent.wav'
        vc.make_silent_wav(dest)
        with wave.open(str(dest), 'rb') as wav:
            self.assertEqual(wav.getnchannels(), 2)
            self.assertEqual(wav.getnframes(), 22050)
            self.assertEqual(wav.readframes(22050), bytes(88200))
