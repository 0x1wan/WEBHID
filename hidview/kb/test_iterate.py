import unittest

from iterate import integrate_battery, rate_examples


class IterationTests(unittest.TestCase):
    def test_rate_fixture_keeps_transport_and_report_id(self):
        fixture = "--polling-rate 500\n< 03 00 | 04 02\n--dpi 800\n< 02 00 | 01 02"
        self.assertEqual(
            list(rate_examples("model.txt", fixture, "model")),
            [(500, bytes.fromhex("03 00 04 02"))],
        )

    def test_receiver_reply_needs_matching_provider_and_test(self):
        kb = {"commands": [], "inputFormats": []}
        fingerprints = {
            (
                "halobattery",
                "providers/keychron.py",
            ): "cf72d43d499e6f11ca3c90de05d83bd40d5b59c9de45bd4d1c19546e8fb2c9a3",
        }
        integrate_battery(kb, fingerprints)
        self.assertFalse(kb["commands"])
        fingerprints["halobattery", "tests/test_keychron.py"] = (
            "eec0889d486defd48c699981abf09777d4aeeb09348f6375b4679c15a79ab09c"
        )
        integrate_battery(kb, fingerprints)
        (query,) = kb["commands"]
        (reply,) = kb["inputFormats"]
        self.assertEqual((query["usagePage"], query["requires"]["usage"]), (0xFFC1, 1))
        self.assertEqual((query["reportId"], reply["reportId"]), (0xB3, 0xB4))
        data = bytes([6] + [0] * 18 + [0x80 | 99])
        level, charging = reply["fields"]
        self.assertEqual(data[level["byteOffset"]] & level["mask"], 99)
        self.assertTrue(data[charging["byteOffset"]] & charging["mask"])
