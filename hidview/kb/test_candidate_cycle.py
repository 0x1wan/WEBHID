import unittest

from candidate_cycle import WOOTING, wooting_operations


class CandidateReviewTests(unittest.TestCase):
    def test_wooting_report_id_not_in_webhid_payload(self):
        pins = {("wooting-rgb", path): h for path, h in WOOTING.items()}
        entries = next(
            entries
            for _, sym, _, entries, _ in wooting_operations(pins)
            if sym == "wooting_rgb_reset_rgb"
        )
        for (_, row), (rid, magic) in zip(entries, [(0, 0xD0), (1, 0xD1)], strict=True):
            self.assertEqual(row["reportId"], rid)
            self.assertEqual(row["pattern"]["bytes"], [magic, 0xDA, 32, 0, 0, 0, 0])
            self.assertEqual(row["pattern"]["exactPayloadLength"], 7)
        pins.pop(("wooting-rgb", "src/wooting-usb.c"))
        self.assertEqual(list(wooting_operations(pins)), [])
