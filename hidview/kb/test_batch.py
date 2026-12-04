import hashlib
import tempfile
import unittest
from pathlib import Path

from batch import compile_batch


class BatchTests(unittest.TestCase):
    def test_feature_and_function_must_agree_with_fixture(self):
        with tempfile.TemporaryDirectory() as directory:
            raw = Path(directory)
            index = {}

            def save(path, text):
                digest = hashlib.sha256(text.encode()).hexdigest()
                (raw / digest).write_text(text, encoding="utf8")
                index["solaar", path] = digest

            save(
                "lib/logitech_receiver/hidpp20.py",
                "def get_pointer_speed_info(device):\n    return device.feature_request(SupportedFeature.POINTER_SPEED)\n",
            )
            save(
                "lib/logitech_receiver/hidpp20_constants.py",
                "class SupportedFeature:\n    POINTER_SPEED = 0x2205\n",
            )
            for address, feature, expected in [
                (0x0400, "POINTER_SPEED", 1),
                (0x0410, "POINTER_SPEED", 0),
                (0x0400, "OTHER", 0),
            ]:
                save(
                    "tests/logitech_receiver/test_hidpp20_simple.py",
                    f"def test_get_pointer_speed_info():\n    f.Response('00', {address})\n    d=f.Device(feature=SupportedFeature.{feature})\n    assert impl.get_pointer_speed_info(d)\n",
                )
                kb = {"commands": [], "commandMeanings": []}
                compile_batch(kb, [], index, raw)
                self.assertEqual(len(kb["commands"]), expected)
