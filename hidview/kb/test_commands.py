import unittest

from command_layer import records, via


class CommandTests(unittest.TestCase):
    def test_official_table_stops_before_events(self):
        rst = b""".. table:: Table 1 - Functions

     0 ``GetFeature``         Queries a feature
     1 ``GetProtocolVersion`` Queries a version

.. table:: Table 2 - Events

     0 ``Changed``            A notification
"""
        rows = list(records("logitech-cpg", "hidpp20/features/0x0000-IRoot.rst", rst))
        rules = [r for table, r in rows if table == "commands"]
        self.assertEqual([0, 1], [r["decodedMatch"]["functionId"] for r in rules])
        self.assertTrue(all(r["requires"]["decodedHidpp20Request"] for r in rules))
        self.assertNotIn("Changed", [r.get("symbol") for _, r in rows])

    def test_via_symbol_without_dispatch_is_only_a_candidate(self):
        header = "#define VIA_PROTOCOL_VERSION 0x000D\nenum via_command_id {\n id_get_protocol_version = 0x01,\n};"
        self.assertEqual(["commandCandidates"], [t for t, _ in via(header, "")])
        rows = list(
            via(header, "command_id = &(data[0]);\ncase id_get_protocol_version:")
        )
        rule = next(r for t, r in rows if t == "commands")
        self.assertEqual(
            rule["requires"],
            {"confirmedProtocolVersion": 13, "confirmedViaChannel": True},
        )

    def test_plugin_helper_does_not_create_a_rule(self):
        rows = list(
            records(
                "signalrgb", "Plugins/example.js", b"function sendColorPacket() {\n}"
            )
        )
        self.assertEqual(["commandCandidates"], [t for t, _ in rows])
