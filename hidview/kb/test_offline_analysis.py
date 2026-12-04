import unittest

from offline_analysis import group_remaining, joystick_layout


class OfflineTests(unittest.TestCase):
    def test_axis_offset_includes_padding_and_excludes_other_reports(self):
        raw = bytes.fromhex(
            "05 01 09 04 a1 01 85 01 75 04 95 01 81 01 09 30 75 0c 81 02 85 09 75 08 95 01 b1 02 c0"
        )
        layout = joystick_layout(raw)
        self.assertEqual(layout["reportId"], 1)
        self.assertEqual(layout["payloadBytes"], 2)
        self.assertEqual(
            layout["fields"], [{"name": "X", "bitOffset": 4, "bitLength": 12}]
        )

    def test_truncated_item(self):
        with self.assertRaises(ValueError):
            joystick_layout(bytes.fromhex("75"))

    def test_queue_preserves_separate_evidence(self):
        e = {"source": "src", "path": "one", "sha256": "abc"}
        c = {
            "symbol": "helper",
            "evidence": e,
            "line": 1,
            "reviewStatus": "awaiting-review",
        }
        groups = group_remaining(
            [c, c | {"line": 2}, c | {"reviewStatus": "not-a-command"}]
        )
        self.assertEqual([v["line"] for v in groups[0]["locations"]], [1, 2])


class PublishedSolarFixtureTests(unittest.TestCase):
    def test_k750_example_uses_big_endian_lux(self):
        import tempfile
        from pathlib import Path

        from offline_analysis import analyze

        with tempfile.TemporaryDirectory() as directory:
            kb = {"devices": [], "commandMeanings": []}
            kb["inputFormats"] = []
            analyze(
                kb,
                [],
                {
                    (
                        "logitech-archive",
                        "4301_k750_solarkeyboard_lightandbattery.pdf",
                    ): "b98ea5a60cdb0faeaeb93c04a2e313ce9c320b38436f924676571436bb7af093"
                },
                Path(directory),
            )
            fmt = kb["inputFormats"][0]
            self.assertEqual(
                fmt["requires"],
                {
                    "resolvedFeatureId": 0x4301,
                    "eventIndex": 1,
                    "frameKind": "notification",
                },
            )
            payload = bytes.fromhex("60013f")
            result = {
                f["name"]: int.from_bytes(
                    payload[f["byteOffset"] : f["byteOffset"] + f["byteLength"]],
                    f.get("byteOrder", "big"),
                )
                for f in fmt["fields"]
            }
            self.assertEqual(result, {"batteryLevel": 96, "ambientLight": 319})
