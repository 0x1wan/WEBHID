import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from crawl_wave import import_file, integrate


class CrawlTests(unittest.TestCase):
    def test_parent_vendor_and_child_override(self):
        with tempfile.TemporaryDirectory() as tmp:
            raw = Path(tmp)
            hashes = {}
            for folder, filename, doc in [
                (
                    "a",
                    "info.json",
                    {"usb": {"vid": "0x3434", "pid": 1}, "keyboard_name": "Family"},
                ),
                ("a/iso", "keyboard.json", {"usb": {"pid": 2}}),
                ("b/iso", "keyboard.json", {"usb": {"pid": 3}}),
            ]:
                data = json.dumps(doc).encode()
                digest = hashlib.sha256(data).hexdigest()
                (raw / digest).write_bytes(data)
                hashes[
                    "keychron-firmware", f"keyboards/keychron/{folder}/{filename}"
                ] = digest
            kb = {"devices": []}
            integrate(kb, hashes, raw)
            self.assertEqual(
                [(r["vid"], r["pid"]) for r in kb["devices"]], [(0x3434, 2)]
            )
            self.assertTrue(
                kb["devices"][0]["fieldEvidence"]["vid"]["path"].endswith("a/info.json")
            )

    def test_hwdb_conditional_match_and_bluetooth_exclusion(self):
        data = b"mouse:usb:v1234p5678:name:Exact Mouse:*\nmouse:bluetooth:v1234p0001:*\n MOUSE_DPI=*400 800\n"
        records = list(import_file("mousehwdb", "mouse.hwdb", data))
        self.assertEqual(len(records), 1)
        self.assertIn("Exact Mouse", records[0][1]["hwdbMatch"])

    def test_dynamic_mouse_models_are_not_executed(self):
        data = b"profile={'models':[unknown_function(),{'name':'M','vendor_id':1,'product_id':2}]}"
        devices = list(import_file("rival", "rivalcfg/devices/m.py", data))
        self.assertEqual([r["name"] for _, r in devices], ["M"])
