import json
import unittest
from pathlib import Path

from coverage_replay import via_reply
from keyboard_coverage import apply_coverage


class CoverageTests(unittest.TestCase):
    def setUp(self):
        self.kb = {"commands": [], "inputFormats": [], "keyboardProfiles": []}
        spec = json.loads(
            Path(__file__).with_name("keyboard-coverage.json").read_bytes()
        )
        pins = {(r["source"], r["path"]): r["sha256"] for r in spec["files"].values()}
        apply_coverage(self.kb, [], pins)
        self.by_id = {r["replyFormat"]: r for r in self.kb["commands"]}
        self.formats = {f["id"]: f for f in self.kb["inputFormats"]}

    def decode(self, name, sent, received, **changes):
        ident = "via-v13-" + name
        ctx = {
            "version": 13,
            "collection": (0xFF60, 0x61),
            "sent_on": ("keyboard-A", 1),
            "received_on": ("keyboard-A", 1),
            "direction": "input",
            "report_id": 0,
            "outstanding": 1,
            "standard_handler": True,
            "keyboard": True,
            "encoder_map": True,
        }
        ctx.update(changes)
        return via_reply(
            self.by_id[ident],
            self.formats[ident],
            bytes(sent).ljust(32, b"\0"),
            bytes(received).ljust(32, b"\0"),
            **ctx,
        )

    def test_layout_codes_require_the_observed_model(self):
        fmt = self.formats["hidpp-layout-4540"]
        self.assertEqual(fmt["requires"]["resolvedFeatureId"], 0x4540)
        self.assertTrue(fmt["requires"]["matchedSoftwareId"])
        (field,) = fmt["fields"]
        self.assertEqual(field["unmapped"], "retain-raw")
        observations = field["modelObservations"]
        self.assertEqual(
            [
                (x["value"], x["observedLayout"])
                for x in observations
                if x.get("pid") == 0xC33C
            ],
            [(0x38, "Brazilian ABNT2")],
        )
        self.assertFalse(
            any(x.get("pid") == 0xC33C and x["value"] == 4 for x in observations)
        )

    def test_shared_usb_identity_requires_the_firmware_uid(self):
        profiles = self.kb["keyboardProfiles"]
        self.assertEqual(len({(p["vid"], p["pid"]) for p in profiles}), 1)
        self.assertEqual(
            {p["uidWireHex"]: p["matrix"]["cols"] for p in profiles},
            {"c437b891739322ad": 14, "1eebcb509f6b94ee": 13},
        )
        self.assertTrue(all(p["requires"]["exactFirmwareUid"] for p in profiles))

    def test_no_orphan_switch_rule_in_partial_build(self):
        self.assertNotIn("razer-huntsman-v2-switch-optimization", self.by_id)

    def test_held_out_rmk_and_tester_vectors(self):
        # RMK tt_write_reads_back_as_tt; tester VialDevice.readLayoutOptions mock.
        self.assertEqual(
            self.decode("keycode", [4, 0, 0, 0], [4, 0, 0, 0, 0x52, 0xC1]), 0x52C1
        )
        self.assertEqual(self.decode("layout-options", [2, 2], [2, 2, 0, 0, 0, 3]), 3)

    def test_keychron_public_error_frames(self):
        fixtures = json.loads(
            Path(__file__).with_name("coverage-fixtures.json").read_bytes()
        )
        for case in (frame for device in fixtures for frame in device["frames"]):
            with self.subTest(case=case["request"]):
                self.assertIsNone(
                    self.decode(
                        case.get("format", "encoder"), case["request"], case["reply"]
                    )
                )

    def test_wrong_context_or_payload(self):
        for change in [
            {"version": 12},
            {"collection": (1, 6)},
            {"received_on": ("keyboard-B", 1)},
            {"received_on": ("keyboard-A", 2)},
            {"direction": "output"},
            {"report_id": 1},
            {"outstanding": 2},
            {"standard_handler": False},
            {"keyboard": False},
            {"encoder_map": False},
        ]:
            self.assertIsNone(
                self.decode("encoder", [20, 0, 0, 1], [20, 0, 0, 1, 0, 4], **change)
            )
        self.assertEqual(self.decode("encoder", [20, 0, 0, 1], [20, 0, 0, 1, 0, 4]), 4)
        self.assertIsNone(self.decode("encoder", [20, 0, 0, 1], [20, 0, 0, 0, 0, 4]))
        self.assertIsNone(self.decode("keymap-buffer", [18, 0, 0, 29], [18, 0, 0, 29]))
        self.assertEqual(
            self.decode("keymap-buffer", [18, 0, 0, 2], [18, 0, 0, 2, 0, 4]),
            bytes([0, 4]),
        )
        self.assertEqual(self.decode("layer-count", [17], [17, 4]), 4)
