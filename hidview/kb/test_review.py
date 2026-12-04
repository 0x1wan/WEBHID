import unittest

from review import apply_reviews, decoded_request_matches


class ReviewTests(unittest.TestCase):
    def test_battery_request_and_near_misses(self):
        rule = {
            "protocol": "HID++ 2.0",
            "direction": "output",
            "decodedMatch": {"featureId": 0x1000, "functionId": 0},
        }
        observed = {
            "protocol": "HID++ 2.0",
            "direction": "output",
            "decodedHidpp20Request": True,
            "featureId": 0x1000,
            "functionId": 0,
        }
        self.assertTrue(decoded_request_matches(rule, observed))
        for changed in [
            {"featureId": 0x1001},
            {"functionId": 1},
            {"direction": "input"},
            {"decodedHidpp20Request": False},
            {"protocol": "HID++ 1.0"},
        ]:
            self.assertFalse(decoded_request_matches(rule, observed | changed))

    def test_evidence_change_suspends_promotion(self):
        e = {"source": "sdk", "path": "battery.h", "sha256": "old"}
        case = {
            "id": "battery",
            "meaning": "Battery status",
            "subjects": ["battery"],
            "evidence": [e],
            "decodedMatch": {"featureId": 0x1000, "functionId": 0},
        }
        kb = {"commands": []}
        candidates = [{"symbol": "battery", "evidence": e}]
        tasks = apply_reviews(kb, candidates, {("sdk", "battery.h"): "new"}, [case])
        self.assertEqual([], kb["commands"])
        self.assertEqual([], kb["commandMeanings"])
        self.assertEqual("needs-recheck", candidates[0]["reviewStatus"])
        self.assertEqual("battery", tasks[0]["review"])
