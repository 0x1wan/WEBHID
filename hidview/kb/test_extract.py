import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from extract import extract
from pipeline import build, snapshot


class ExtractionTests(unittest.TestCase):
    def test_usb_collision(self):
        raw = b"pub const DEVICE_A: DeviceSpec = DeviceSpec {vendor_id: 0x1234, product_id: 0x1};\npub const DEVICE_B: DeviceSpec = DeviceSpec {vendor_id: 0x1234, product_id: 0x1};"
        rows = [row for _, row in extract("sino", "devices.rs", raw)]
        self.assertEqual(["A", "B"], [r["name"] for r in rows])
        self.assertTrue(all(r["collectionHash"] is None for r in rows))

    def test_non_usb_and_wildcard(self):
        ini = b"[Device]\nName=Example\nDeviceMatch=bluetooth:1234:5678;usb:1234:1111\n"
        rows = list(extract("ratbag", "example.device", ini))
        self.assertEqual([0x1111], [r["pid"] for _, r in rows])
        self.assertEqual(
            [], list(extract("analog", "x.js", b"filters.push({vendorId: 0x1111});"))
        )

    def test_feature_is_not_command(self):
        rows = list(
            extract("features", "features.md", b"`NAME` | `0x1234` | Supported")
        )
        self.assertEqual("features", rows[0][0])

    def test_offline_rebuild_and_integrity(self):
        data = b"1234  Sample Vendor\n"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with (
                patch("pipeline.CACHE", root / "cache"),
                patch("pipeline.BUILD", root / "build"),
            ):
                with patch("pipeline.download", return_value=data):
                    snapshot(
                        "fixture",
                        ("https://example.invalid/usb.ids", [], "vendors"),
                        None,
                        False,
                    )
                build(["fixture"])
                current = root / "build/current.json"
                version = json.loads(current.read_bytes())["version"]
                bundle = root / "build" / version / "kb.json"
                first = bundle.read_bytes()
                build(["fixture"])
                self.assertEqual(version, json.loads(current.read_bytes())["version"])
                self.assertEqual(first, bundle.read_bytes())
                digest = hashlib.sha256(data).hexdigest()
                (root / "cache/raw" / digest).write_bytes(b"changed")
                with self.assertRaisesRegex(ValueError, "corrupt snapshot"):
                    build(["fixture"])
                self.assertEqual(first, bundle.read_bytes())


if __name__ == "__main__":
    unittest.main()
