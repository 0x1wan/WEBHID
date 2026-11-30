"""Corroborate VIA switch coordinates against concrete layout alternatives in QMK."""

import json
import re
from collections import defaultdict

from extract import number, parse_json


def dimensions(obj):
    if isinstance(obj, dict):
        rows, cols = obj.get("rows"), obj.get("cols")
        if all(type(n) is int and 0 < n <= 255 for n in (rows, cols)):
            return rows, cols
    return None


def positions(keys, size):
    if not size or not keys:
        return None
    out = set()
    for pair in keys:
        if (
            not isinstance(pair, (list, tuple))
            or len(pair) != 2
            or not all(
                type(v) is int and 0 <= v < limit for v, limit in zip(pair, size)
            )
        ):
            return None
        out.add(tuple(pair))
    return tuple(sorted(out))


def via_choices(definition, size):
    layout = definition.get("layouts", {})
    if (
        not size
        or not isinstance(layout, dict)
        or not isinstance(layout.get("keymap"), list)
    ):
        return None
    labels = layout.get("labels", [])
    if not isinstance(labels, list):
        return None
    options = []
    for label in labels:
        count = (
            2
            if isinstance(label, str)
            else len(label) - 1
            if isinstance(label, list)
            else 0
        )
        if count <= 0:
            return None
        options.append([set() for _ in range(count)])
    common = set()
    for row in layout["keymap"]:
        if not isinstance(row, list):
            return None
        decal = False
        for label in row:
            if isinstance(label, dict):
                decal = label.get("d", decal)
                continue
            if not isinstance(label, str):
                return None
            if decal:
                decal = False
                continue
            parts = label.split("\n")
            if re.fullmatch(r"e\d+", parts[0]) or any(
                cell.strip() == "e" for cell in parts[1:]
            ):
                continue
            match = re.fullmatch(r"\s*(\d+)\s*,\s*(\d+)\s*", parts[0])
            if not match:
                return None
            coord = tuple(map(int, match.groups()))
            if not positions([coord], size):
                return None
            meta = parts[3].strip() if len(parts) > 3 else ""
            if not meta:
                common.add(coord)
                continue
            pair = re.fullmatch(r"(\d+)\s*,\s*(\d+)", meta)
            if not pair:
                return None
            group, choice = map(int, pair.groups())
            if group >= len(options) or choice >= len(options[group]):
                return None
            options[group][choice].add(coord)
    return common, options


def matching_choices(common, options, target):
    target = frozenset(target)
    if not common <= target:
        return None
    states = {frozenset(common): ()}
    suffix = [set() for _ in range(len(options) + 1)]
    for j in range(len(options) - 1, -1, -1):
        suffix[j] = suffix[j + 1].union(*(k for k in options[j] if k <= target))
    for j, choices in enumerate(options):
        following = {}
        for i, keys in enumerate(choices):
            if not keys <= target:
                continue
            for cells, selected in states.items():
                if target <= cells | keys | suffix[j + 1]:
                    following.setdefault(cells | keys, selected + (i,))
        states = following
        if not states:
            return None
    return states.get(target)


def collect_matrix_agreements(kb, fingerprints, raw):
    kb["matrixAgreements"] = []
    audit = []
    digest = fingerprints.get(("qmk-api", "all"))
    if not digest:
        return audit
    boards = json.loads((raw / digest).read_bytes())["keyboards"]
    index = defaultdict(lambda: defaultdict(list))
    for path, board in boards.items():
        if not isinstance(board, dict):
            continue
        usb = board.get("usb", {})
        ids = (number(usb.get("vid")), number(usb.get("pid")))
        if None in ids:
            continue
        size = dimensions(board.get("matrix_size"))
        for name, layout in board.get("layouts", {}).items():
            cells = positions(
                [key.get("matrix") for key in layout.get("layout", [])], size
            )
            if cells:
                index[ids][size, cells].append(
                    {
                        "board": path,
                        "layout": name,
                        "evidence": {
                            "source": "qmk-api",
                            "path": "all",
                            "sha256": digest,
                        },
                    }
                )
    # Some vendor layouts have not reached the QMK API snapshot. Index only
    # complete local vendor declarations, retaining the provenance on each match.
    for (source, path), sha in fingerprints.items():
        if source not in ("keychron-firmware", "qmk", "vial") or not path.endswith(
            "keyboard.json"
        ):
            continue
        board = parse_json((raw / sha).read_text("utf-8-sig"))
        if not isinstance(board, dict):
            continue
        usb = board.get("usb", {})
        ids = (number(usb.get("vid")), number(usb.get("pid")))
        if None in ids:
            continue
        size = dimensions(board.get("matrix_size"))
        pins = board.get("matrix_pins", {})
        if not size and isinstance(pins, dict) and not board.get("split"):
            rows, cols = pins.get("rows"), pins.get("cols")
            if isinstance(rows, list) and isinstance(cols, list):
                size = dimensions({"rows": len(rows), "cols": len(cols)})
        for name, layout in board.get("layouts", {}).items():
            cells = positions(
                [key.get("matrix") for key in layout.get("layout", [])], size
            )
            if cells:
                index[ids][size, cells].append(
                    {
                        "board": path.rsplit("/", 1)[0],
                        "layout": name,
                        "evidence": {"source": source, "path": path, "sha256": sha},
                    }
                )
    matched = defaultdict(list)
    for (source, path), sha in sorted(fingerprints.items()):
        if source not in ("via", "keychron-via") or not path.endswith(".json"):
            continue
        try:
            obj = parse_json((raw / sha).read_text("utf-8-sig"))
        except ValueError:
            obj = None
        status = "no board definition"
        if isinstance(obj, dict):
            ids = (number(obj.get("vendorId")), number(obj.get("productId")))
            size = dimensions(obj.get("matrix"))
            geometry = via_choices(obj, size)
            if geometry is None:
                status = "incomplete coordinate evidence"
            elif ids not in index:
                status = "no QMK USB match"
            else:
                status = "geometry differs"
                for qsize, cells in index[ids]:
                    if size != qsize:
                        continue
                    choices = matching_choices(*geometry, cells)
                    if choices is None:
                        continue
                    status = "matched"
                    matched[ids, size, cells].append(
                        {
                            "source": source,
                            "path": path,
                            "sha256": sha,
                            "matchingLayoutChoices": choices,
                        }
                    )
        audit.append((source, path, status))
    for (ids, size, cells), refs in sorted(matched.items()):
        kb["matrixAgreements"].append(
            {
                "vid": ids[0],
                "pid": ids[1],
                "rows": size[0],
                "cols": size[1],
                "switchCoordinates": cells,
                "viaDefinitions": refs,
                "qmkLayouts": sorted(
                    index[ids][size, cells], key=lambda x: (x["board"], x["layout"])
                ),
                "requires": {
                    "matchedFirmwareLayout": True,
                    "confirmedViaLayoutChoices": True,
                },
                "meaning": "Declared switch positions shared by the listed layouts",
            }
        )
    return audit
