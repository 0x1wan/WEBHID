"""Match a Vial keymap definition to the UID declared by that same keyboard build."""

import re
from pathlib import PurePosixPath

from extract import number, parse_json


def uid_literal(text):
    text = re.sub(r"/\*.*?\*/|//[^\n]*", "", text, flags=re.DOTALL)
    depth = 0
    uid = None
    for line in text.splitlines():
        directive = re.match(r"^\s*#\s*(\w+)\b(.*)$", line)
        if not directive:
            continue
        op, value = directive[1], directive[2].strip()
        if op in {"if", "ifdef", "ifndef"}:
            depth += 1
        elif op == "endif":
            depth -= 1
        elif re.match(r"VIAL_KEYBOARD_UID\b", value) and op in {"define", "undef"}:
            match = re.fullmatch(r"VIAL_KEYBOARD_UID\s+\{([^{}]*)\}", value)
            if depth or op != "define" or uid or not match:
                return None
            tokens = [token.strip() for token in match[1].split(",")]
            if len(tokens) != 8 or not all(
                re.fullmatch(r"0[xX][0-9a-fA-F]{1,2}", t) for t in tokens
            ):
                return None
            uid = bytes(int(t, 16) for t in tokens).hex()
    return uid


def profile(board, fingerprints, raw):
    def load(path):
        digest = fingerprints.get(("vial", path))
        if digest is None:
            return None, None
        return (raw / digest).read_text("utf-8-sig"), {
            "source": "vial",
            "path": path,
            "sha256": digest,
        }

    config, config_ref = load(board + "/keymaps/vial/config.h")
    if config is None:
        return None, "no keymap-local config"
    uid = uid_literal(config)
    if not uid:
        return None, "no unambiguous literal UID"
    definition, definition_ref = load(board + "/keymaps/vial/vial.json")
    if definition is None:
        return None, "no matching definition"
    try:
        obj = parse_json(definition)
    except ValueError:
        return None, "invalid definition"
    if not keyboard_layout(board, obj):
        return None, "keyboard layout not established"
    matrix = obj.get("matrix", {}) if isinstance(obj, dict) else {}
    if not isinstance(matrix, dict) or not all(
        type(matrix.get(k)) is int and 0 < matrix[k] < 256 for k in ("rows", "cols")
    ):
        return None, "matrix dimensions unresolved"

    # Keep the source-declared USB identity separate from a hardware observation.
    usb = {}
    origins = {}
    ancestors = [
        str(p)
        for p in reversed(PurePosixPath(board).parents)
        if str(p).startswith("keyboards/")
    ]
    for directory in [*ancestors, board]:
        for filename in ("info.json", "keyboard.json"):
            source, ref = load(directory + "/" + filename)
            if source is None:
                continue
            try:
                metadata = parse_json(source)
            except ValueError:
                return None, "invalid board metadata"
            for key, val in metadata.get("usb", {}).items():
                if key in ("vid", "pid"):
                    usb[key], origins[key] = number(val), ref
    for key, label in (("vid", "vendorId"), ("pid", "productId")):
        if label in obj:
            val = number(obj[label])
            if key in usb and val != usb[key]:
                return None, "definition and firmware USB IDs disagree"
            usb[key], origins[key] = val, definition_ref
    if any(usb.get(k) in (None, 0) for k in ("vid", "pid")):
        return None, "USB identity unresolved"
    return {
        "keyboard": board,
        "protocol": "Vial",
        **usb,
        "uidWireHex": uid,
        "matrix": {k: matrix[k] for k in ("rows", "cols")},
        "evidence": definition_ref,
        "uidEvidence": config_ref,
        "usbEvidence": origins,
    }, None


def integrate_profiles(kb, fingerprints, raw):
    boards = sorted(
        path.split("/keymaps/vial/")[0]
        for source, path in fingerprints
        if source == "vial" and path.endswith("/keymaps/vial/config.h")
    )
    kb["keyboardProfiles"] = []
    for board in boards:
        row, _ = profile(board, fingerprints, raw)
        if row:
            kb["keyboardProfiles"].append(row)


def target_paths(boards, tree):
    """Select matching configuration and inherited board metadata from the pinned tree."""
    paths = set()
    for board in boards:
        paths.add(board + "/keymaps/vial/config.h")
        parents = [
            str(p)
            for p in PurePosixPath(board).parents
            if str(p).startswith("keyboards/")
        ]
        for ancestor in [board, *parents]:
            paths.update(ancestor + "/" + f for f in ("keyboard.json", "info.json"))
    return sorted(paths.intersection(tree))


def keyboard_definition(board, raw):
    try:
        return keyboard_layout(board, parse_json(raw))
    except ValueError:
        return False


def keyboard_layout(board, obj):
    if re.search(
        r"(?:^|/)(?:ploopyco|vial_example|[^/]*(?:trackball|mouse|joystick|gamepad)[^/]*)(?:/|$)",
        board,
    ):
        return False
    layout = obj.get("layouts", {}).get("keymap", []) if isinstance(obj, dict) else []
    positions = {
        key.splitlines()[0]
        for row in layout
        if isinstance(row, list)
        for key in row
        if isinstance(key, str) and re.match(r"^\d+,\d+(?:$|\n)", key)
    }
    return len(positions) >= 24 or bool(
        positions and re.search(r"macropad|numpad|keypad", board)
    )
