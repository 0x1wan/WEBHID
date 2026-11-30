import unittest

from vial_profiles import keyboard_definition, target_paths, uid_literal


class KeyboardProfileTests(unittest.TestCase):
    def test_uid_preserves_wire_order_and_requires_an_unconditional_definition(self):
        decl = "#define VIAL_KEYBOARD_UID {0x11,0x00,0x01,0x02,0x03,0x04,0x05,0xFF}"
        self.assertEqual(uid_literal(decl), "11000102030405ff")
        for source in (
            "/* " + decl + " */",
            "#if VARIANT\n" + decl + "\n#endif",
            decl + "\n#undef VIAL_KEYBOARD_UID",
            decl + "\n" + decl,
        ):
            self.assertIsNone(uid_literal(source))

    def test_board_selection_never_uses_sibling_identity(self):
        parent = "keyboards/maker"
        board = parent + "/model/ansi"
        cousin = parent + "/model/iso/keyboard.json"
        keymap = board + "/keymaps/vial/config.h"
        info = parent + "/model/info.json"
        self.assertEqual(
            target_paths([board], [keymap, cousin, info]), sorted([keymap, info])
        )

    def test_pointing_devices_are_out_of_scope(self):
        layout = '{"layouts":{"keymap":[["0,0"]]}}'
        self.assertFalse(keyboard_definition("keyboards/ploopyco/mouse", layout))
        self.assertTrue(keyboard_definition("keyboards/maker/numpad", layout))
