import struct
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

    def test_cartridge_uses_home_menu_rotation_and_packs_rgba4(self):
        template = (vc.TEMPLATE_DIR / 'cartridge.cgfx').read_bytes()
        self.assertEqual(template, (vc.SCRIPT_DIR / 'web/server/template/cartridge.cgfx').read_bytes())
        self.assertEqual(template[:4], b'CGFX')
        self.assertEqual(len(template), struct.unpack_from('<I', template, 12)[0])
        self.assertLessEqual(len(template), 0x80000)
        self.assertIn(b'CMDL', template)
        self.assertNotIn(b'CANM', template)
        offset = template.index(bytes([15]) * 65536)
        self.assertEqual(offset % 128, 0)
        img = Image.new('RGBA', (256, 128))
        img.putpixel((0,127), (0x12,0x34,0x56,0x78))
        img.putpixel((255,0), (0xfa,0xbc,0xde,0xf0))
        model = vc.animated_cartridge(img)
        self.assertEqual(model[:offset], template[:offset])
        expected = bytearray(bytes.fromhex('5713') + bytes(65532) + bytes.fromhex('dffb'))
        for row in (7, 8):
            start = row * 4096
            expected[start:start+128] = bytes.fromhex('5f55') * 64
        self.assertEqual(model[offset:offset+65536], expected)
        # The photo precedes the front in vertically flipped texture storage.
        rear = model[offset-65536:offset]
        self.assertEqual(len(rear), 65536)
        self.assertGreater(len(set(rear)), 8)
        self.assertEqual(template.count(struct.pack('<ff', 4/256, 0.25)), 56)
        # The positive-X rear vertex must sample the left edge of the photo.
        rear_corner = struct.pack('<ff', 0.5 - 16.4/33.2, 0.75 - (5.95-0.05)/38.6)
        self.assertIn(rear_corner, model[:offset-65536])
        self.assertEqual(model[offset+65536:], template[offset+65536:])
        with self.assertRaises(vc.VcovenError):
            vc.animated_cartridge(Image.new('RGBA', (128, 128)))

    def test_shell_tint_only_changes_reverse_and_sides(self):
        banner = Image.new('RGBA', (256, 128), (100, 120, 240, 255))
        original = vc.animated_cartridge(banner)
        tinted = vc.animated_cartridge(banner, '009e87')
        offset = (vc.TEMPLATE_DIR / 'cartridge.cgfx').read_bytes().index(bytes([15])*65536)
        self.assertNotEqual(original[offset-65536:offset], tinted[offset-65536:offset])
        expected = bytearray(original[offset:])
        for row in (7, 8):
            start = row * 4096
            expected[start:start+128] = bytes.fromhex('8f09') * 64
        self.assertEqual(tinted[offset:], expected)
        with self.assertRaises(vc.VcovenError):
            vc.animated_cartridge(banner, 'oops')
