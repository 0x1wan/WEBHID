import json
import unittest
from pathlib import Path

from hidpp_reads import apply_hidpp_reads
from matrix_agreements import matching_choices, via_choices


class ReviewedReads(unittest.TestCase):
    def setUp(self):
        catalog = json.loads(
            Path(__file__).with_name("hidpp-read-fields.json").read_bytes()
        )
        self.refs = {
            (r["source"], r["path"]): r["sha256"] for r in catalog["files"].values()
        }

    def compile(self):
        kb = {"commands": [], "inputFormats": []}
        apply_hidpp_reads(kb, [], self.refs)
        return kb

    def test_capture_fields(self):
        # Exo, Docs/Logitech MX Keys.md. These are input-side observations only.
        records = {r["id"]: r for r in self.compile()["inputFormats"]}
        for packet, expected in [
            ("11FF070B0F030000000000000000000000000000", [15, 1, 2]),
            ("11FF071B64080301000000000000000000000000", [100, 8, 3]),
        ]:
            data = bytes.fromhex(packet)
            self.assertEqual(
                data[2], 7
            )  # MX Keys Mini for Mac's published feature table
            self.assertEqual(data[3] & 15, 11)
            spec = records[f"hidpp-reply-1004-{data[3] >> 4}"]
            self.assertEqual(spec["requires"]["frameKind"], "reply")
            self.assertTrue(spec["requires"]["matchedSoftwareId"])
            self.assertTrue(spec["requires"]["sameDeviceAndChannel"])
            self.assertTrue(spec["requires"]["successfulReply"])
            self.assertGreaterEqual(len(data[4:]), spec["minimumBytes"])
            fields = [
                data[4 + f["byteOffset"]] & f.get("mask", 255) for f in spec["fields"]
            ]
            self.assertEqual(fields, expected)
        self.assertIn("semanticRequires", records["hidpp-reply-1004-1"]["fields"][0])

    def test_missing_source_withholds_formats(self):
        self.refs.pop(("exo-mx", "Docs/Logitech MX Keys.md"))
        kb = self.compile()
        self.assertFalse(
            any(f["id"].startswith("hidpp-reply-1004-") for f in kb["inputFormats"])
        )
        switch = [
            r
            for r in kb["commands"]
            if r["decodedMatch"] == {"featureId": 0x1814, "functionId": 1}
        ]
        self.assertEqual(len(switch), 1)
        self.assertNotIn("replyFormat", switch[0])

    def test_layout_options_are_exclusive(self):
        geometry = via_choices(
            {
                "layouts": {
                    "labels": ["Split"],
                    "keymap": [["0,0", "0,1\n\n\n0,0", "0,2\n\n\n0,1"]],
                }
            },
            (1, 3),
        )
        self.assertEqual(matching_choices(*geometry, [(0, 0), (0, 2)]), (1,))
        self.assertIsNone(matching_choices(*geometry, [(0, 0), (0, 1), (0, 2)]))
        self.assertIsNone(via_choices({"layouts": {"keymap": [["2,0"]]}}, (1, 3)))
