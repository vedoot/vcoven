import argparse
import struct
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import vcoven as vc

ROOT = Path(vc.__file__).parent
CONFIG = (ROOT / 'template/config_block.bin').read_bytes()
EXHEADER = (ROOT / 'template/exheader.bin').read_bytes()


class TitleIdTests(unittest.TestCase):
    def test_valid_title_ids(self):
        for value in ("0004000000F12300", " 0x0004000000f12300 "):
            self.assertEqual(vc.parse_title_id(value), 0x0004000000F12300)
        self.assertEqual(vc.parse_title_id("0004000000BEAD00"), 0x0004000000BEAD00)

    def test_reject_incompatible_title_ids(self):
        for value in ("00040000F123F123", "0004000001F12300", "0004000000F12301",
                      "0004003000008F02", "0004000000ZZZZ00", "1234", 1234):
            with self.subTest(value=value), self.assertRaises(argparse.ArgumentTypeError):
                vc.parse_title_id(value)


class SaveTests(unittest.TestCase):
    def test_brillo_purpura_header(self):
        rom = bytes(0xA0) + b'POKEMON FIREBPRE01' + bytes([0x96]) + bytes(10) + b'g' + bytes(2)
        with self.assertRaises(vc.VcovenError):
            vc.prepare_gba_header(rom)
        with patch.object(vc.hashlib, 'sha256') as digest:
            digest.return_value.hexdigest.return_value = (
                '08a0153cfd6b0ea54b938f7d209933fa849da0d56f5a34c481060c9ff2fad818')
            fixed = vc.prepare_gba_header(rom)
            digest.assert_called_once_with(rom[4:0xA0])
        self.assertEqual(fixed, rom[:0xBD] + b'h' + rom[0xBE:])
        self.assertIs(vc.prepare_gba_header(fixed), fixed)

    def test_web_uses_same_builder(self):
        self.assertEqual((ROOT / 'vcoven.py').read_bytes(),
                         (ROOT / 'web/server/vcoven.py').read_bytes())

    def test_container_and_title(self):
        for chip in [*range(15), 255]:
            with self.subTest(chip=chip):
                header = vc.patch_exheader(EXHEADER, 123, 'CTR-N-TEST', chip)
                expected = 0x40400 if chip in (10, 11, 12, 13) else 0x30000
                self.assertEqual(struct.unpack_from('<QQ', header, 0x1C0), (expected, 123))
                self.assertEqual(header[0x400:], EXHEADER[0x400:])

    def test_footer(self):
        for rom, chip in [(b'FLASH1M_V103 SIIRTC_V001', 10), (b'FLASH512_V130', 4),
                          (b'SRAM_F_V103', 14), (b'EEPROM_V120', 0), (b'EEPROM_V124', 2)]:
            code, detected = vc.build_code_bin(rom, CONFIG)
            self.assertEqual(detected, chip)
            self.assertEqual(code[:len(rom)], rom)
            self.assertEqual(struct.unpack_from('<II', code, len(rom)+4), (len(rom), chip))
            self.assertEqual(code[-16:-12], b'.CAA')
            if chip != 14:
                timing = 0x27C886 if chip in (0, 4) else 0x17D43E
                self.assertEqual(struct.unpack_from('<I', code, len(rom)+16)[0], timing)

    def test_legacy_of_goku(self):
        for serial, digest in [(b'ALGE', 'a3c8c76742f11fc6a3f6e3fcca20992458cac0b5'),
                               (b'ALGP', 'c2691355247b03083578071d4d4a017f5599be20')]:
            rom = bytes(0xAC) + serial + b'FLASH1M_V103'
            self.assertEqual(vc.detect_save_type(rom), 10)  # same serial, different data
            with patch.object(vc.hashlib, 'sha1') as sha:
                sha.return_value.hexdigest.return_value = digest
                code, chip = vc.build_code_bin(rom, CONFIG)
                self.assertEqual(chip, 0)
                self.assertEqual(struct.unpack_from('<I', code, len(rom)+8)[0], 0)
                self.assertEqual(vc.build_code_bin(rom, CONFIG, 2)[1], 2)
        for alias in ('eeprom4', 'eeprom8'):
            self.assertEqual(vc.SAVE_TYPE_NAMES[alias], 0)

    def test_large_eeprom(self):
        for size, base, expected in [(16, 0, 0), (17, 0, 1), (32, 2, 3)]:
            rom = bytes(size << 20)
            code, chip = vc.build_code_bin(rom, CONFIG, base)
            self.assertEqual(chip, expected)
            self.assertEqual(code[len(rom)+8], expected)

    def test_explicit_choice(self):
        for rom in (b'unknown', b'FLASH1M_V103 SRAM_V110'):
            with self.assertRaises(vc.VcovenError):
                vc.build_code_bin(rom, CONFIG)
            for chip in (0, 10, 255):
                self.assertEqual(vc.build_code_bin(rom, CONFIG, chip)[1], chip)

    def test_cia_metadata(self):
        try:
            for tool in ('makerom', 'ctrtool', '3dstool'):
                vc.find_tool(tool)
            if not (vc.TOOLS_DIR / 'bannertool_bin').exists():
                vc.find_tool('bannertool')
        except vc.VcovenError as exc:
            self.skipTest(str(exc))
        with tempfile.TemporaryDirectory() as tmp, patch.object(vc, 'WORK_ROOT', Path(tmp)/'work'):
            root = Path(tmp)
            rom = bytearray(1 << 20)
            rom[0xB2] = 0x96
            rom[0xBD] = (-0x19 - 0x96) & 255
            rom[512:524] = b'FLASH1M_V103'
            (root/'test.gba').write_bytes(rom)
            vc.make_silent_wav(root/'audio.wav', 0.25)
            for override, size in [(None, '0x40400'), (14, '0x30000'), (0, '0x30000')]:
                with self.subTest(override=override):
                    out = root / f'{size}-{override}.cia'
                    spec = vc.BuildSpec(root/'test.gba', out, 0x0004000000F12300,
                                        'CTR-N-TEST', 'Test', 'Test', 'Test',
                                        ROOT/'examples/art/sample_icon.png',
                                        ROOT/'examples/art/sample_banner.png',
                                        override, root/'audio.wav')
                    vc.build_inject(spec, vc.load_bundled_template())
                    report = subprocess.check_output([vc.find_tool('ctrtool'), str(out)], text=True)
                    for field in ('TitleId', 'Program id', 'Jump id'):
                        self.assertRegex(report.lower(), field.lower() + r':\s+0004000000f12300')
                    self.assertRegex(report, r'SaveDataSize:\s+' + size)
                    cia = out.read_bytes()
                    footer = cia.index(bytes(rom)) + len(rom)
                    self.assertEqual(struct.unpack_from('<I', cia, footer+8)[0],
                                     10 if override is None else override)


if __name__ == '__main__':
    unittest.main()
