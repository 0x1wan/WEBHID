"""Read-only importers for the first external keyboard and mouse source batch."""

import ast
import re
from pathlib import PurePosixPath


def literal(node):
    try:
        return ast.literal_eval(node)
    except (ValueError, TypeError, SyntaxError):
        return None


def entries(node):
    if not isinstance(node, ast.Dict):
        return {}
    return {
        k.value: v
        for k, v in zip(node.keys, node.values)
        if isinstance(k, ast.Constant) and isinstance(k.value, str)
    }


def rival_profile(data):
    assignments = [
        n
        for n in ast.parse(data).body
        if isinstance(n, ast.Assign)
        and any(isinstance(t, ast.Name) and t.id == "profile" for t in n.targets)
    ]
    return entries(assignments[0].value) if len(assignments) == 1 else {}


def rival_models(profile):
    models = profile.get("models")
    for node in getattr(models, "elts", []):
        model = literal(node)
        if isinstance(model, dict) and all(
            type(model.get(k)) is int and 0 <= model[k] <= 0xFFFF
            for k in ("vendor_id", "product_id")
        ):
            yield model


def import_file(parser, path, data):
    from extract import device

    if parser == "rival" and path.startswith("rivalcfg/devices/"):
        profile = rival_profile(data)
        for model in rival_models(profile):
            yield from device(
                model["vendor_id"],
                model["product_id"],
                model.get("name"),
                kind="mouse",
                driver="rivalcfg",
                driverInterface=model.get("endpoint"),
            )
    if parser == "mousehwdb":
        for block in re.split(r"\n\s*\n", data.decode().replace("\r\n", "\n")):
            prop = re.search(r"(?m)^ MOUSE_DPI=(.+)$", block)
            if not prop:
                continue
            for m in re.finditer(
                r"(?im)^(mouse:usb:v([\da-f]{4})p([\da-f]{4})(?::[^\n]*)?)$", block
            ):
                yield from device(
                    int(m[2], 16),
                    int(m[3], 16),
                    None,
                    kind="mouse",
                    hwdbMatch=m[1],
                    configuredDpi=prop[1].strip(),
                )


def integrate(kb, fingerprints, raw_dir):
    def ref(source, path, **location):
        return dict(
            source=source, path=path, sha256=fingerprints[(source, path)], **location
        )

    from extract import device, parse_json

    vendor_source = "keychron-firmware"
    configs = {
        PurePosixPath(path): parse_json((raw_dir / digest).read_text("utf-8-sig"))
        for (source, path), digest in fingerprints.items()
        if source == vendor_source
    }
    imported = {
        d["evidence"]["path"]
        for d in kb["devices"]
        if d["evidence"]["source"] == vendor_source
    }
    for path in configs:
        if path.name != "keyboard.json" or str(path) in imported:
            continue
        values = {}
        origins = {}
        ancestors = list(reversed(path.parent.parents)) + [path.parent]
        for parent in ancestors:
            for candidate in (parent / "info.json", parent / "keyboard.json"):
                layer = configs.get(candidate, {})
                for key, val in dict(
                    layer.get("usb", {}), keyboard_name=layer.get("keyboard_name")
                ).items():
                    if key in {"pid", "vid", "keyboard_name"} and val is not None:
                        values[key], origins[key] = val, str(candidate)
        for _, record in device(
            values.get("vid"),
            values.get("pid"),
            values.get("keyboard_name"),
            kind="keyboard",
            keyboard=str(path.parent),
            fieldEvidence={k: ref(vendor_source, v) for k, v in origins.items()},
        ):
            kb["devices"].append(dict(record, evidence=ref(vendor_source, str(path))))
    transport = ("rivalcfg", "rivalcfg/mouse.py")
    if (
        fingerprints.get(transport)
        == "9e22a12d35f547025240cfd1b22a53770ee53831c15924e6e0df9c04ec1a38cd"
    ):
        for (source, path), digest in fingerprints.items():
            if source != "rivalcfg" or not path.startswith("rivalcfg/devices/"):
                continue
            profile = rival_profile((raw_dir / digest).read_bytes())
            models = list(rival_models(profile))
            supported = {
                "polling_rate": ("reporting", "Change mouse polling rate"),
                "sleep_timer": ("power", "Change idle sleep timeout"),
                "sensitivity": ("pointer", "Change mouse sensitivity presets"),
                "sensitivity1": ("pointer", "Change primary sensitivity setting"),
                "sensitivity2": ("pointer", "Change secondary sensitivity setting"),
                "lift_off_distance": ("pointer", "Change sensor lift-off distance"),
            }
            for setting, definition in entries(profile.get("settings")).items():
                details = entries(definition)
                if (
                    not models
                    or setting not in supported
                    or "command" not in details
                    or "description" not in details
                ):
                    continue
                identifier = f"rivalcfg/{setting}"
                meaning = next(
                    (row for row in kb["commandMeanings"] if row["id"] == identifier),
                    None,
                )
                if meaning is None:
                    category, label = supported[setting]
                    meaning = {
                        "id": identifier,
                        "category": category,
                        "meaning": label,
                        "protocol": "SteelSeries / rivalcfg",
                        "evidence": [ref(*transport, lines=[324, 362])],
                        "profileSupport": [],
                    }
                    kb["commandMeanings"].append(meaning)
                evidence = ref(source, path, line=details["command"].lineno)
                meaning["evidence"].append(evidence)
                meaning["profileSupport"].append(
                    {
                        "profile": path,
                        "models": [[m["vendor_id"], m["product_id"]] for m in models],
                    }
                )
            for key, title in [
                ("battery_level", "Query mouse battery level"),
                ("firmware_version", "Query mouse firmware version"),
            ]:
                item = entries(profile.get(key))
                packet = literal(item.get("command"))
                report_type = item.get("report_type")
                if (
                    not models
                    or not isinstance(packet, list)
                    or not packet
                    or not all(type(b) is int and 0 <= b <= 255 for b in packet)
                ):
                    continue
                direction = {
                    "usbhid.HID_REPORT_TYPE_OUTPUT": "output",
                    "usbhid.HID_REPORT_TYPE_FEATURE": "feature-send",
                }.get(ast.unparse(report_type) if report_type else "")
                if not direction:
                    continue
                evidence = ref(source, path, line=item["command"].lineno)
                kb["commands"].append(
                    {
                        "protocol": "SteelSeries / rivalcfg",
                        "direction": direction,
                        "reportId": 0,
                        "usagePage": None,
                        "vid": None,
                        "meaning": title,
                        "category": "power" if key == "battery_level" else "identity",
                        "confidence": "medium",
                        "risk": "low",
                        "pattern": {
                            "offset": 0,
                            "bytes": packet,
                            "exactPayloadLength": len(packet),
                        },
                        "requires": {
                            "confirmedProfile": path,
                            "models": [
                                {
                                    k: m[k]
                                    for k in ("vendor_id", "product_id", "endpoint")
                                    if k in m
                                }
                                for m in models
                            ],
                        },
                        "evidence": evidence,
                        "dispatchEvidence": ref(*transport),
                    }
                )
    table = ("battery-hub", "src/main/hid/drivers/table.js")
    tests = ("battery-hub", "test/keyboards-2026-11-27.test.js")
    if (
        fingerprints.get(table)
        != "8843c59ddd7113db83cca3591e0f6ae0de1824ee2c8e6adc1bde410025fa54a9"
        or fingerprints.get(tests)
        != "61e5ba92b3c5ff8a09590d5fbac15420f4b960af3f0580f425c735017a00b11d"
    ):
        return
    text = (raw_dir / fingerprints[table]).read_text("utf8")
    for m in re.finditer(
        r"name: '(ASUS ROG [^']+)', kind: 'keyboard', vendorId: 0x0b05,\s*productIds: \[([^\]]+)\],\s*channel: \{ usagePage: 0xff00, usage: 0x01 \},\s*steps: \[\{ request: pad\(\[0x00, 0x12, 0x01\], 65\), parse: \(f\) => asusKeyboard\(f, (5|10)\)",
        text,
    ):
        products = [int(v.strip(), 16) for v in m[2].split(",")]
        offset = int(m[3])
        evidence = ref(*table, line=text.count("\n", 0, m.start()) + 1)
        requires = {"productIds": products, "usage": 1, "confirmedBatteryChannel": True}
        rule = {
            "protocol": "ASUS ROG keyboard battery",
            "direction": "output",
            "vid": 0x0B05,
            "usagePage": 0xFF00,
            "reportId": 0,
            "requires": requires,
            "meaning": "Query keyboard battery status",
            "category": "power",
            "risk": "low",
            "confidence": "medium",
            "pattern": {
                "offset": 0,
                "bytes": [0x12, 1],
                "exactPayloadLength": 64,
                "remainingBytesEqual": 0,
            },
            "evidence": evidence,
            "fixtureEvidence": ref(*tests, lines=[14, 23]),
        }
        kb["commands"].append(rule)
        fid = f"rog-battery-{offset}"
        kb["inputFormats"].append(
            {
                "id": fid,
                "transport": rule["protocol"],
                "direction": "input",
                "reportId": None,
                "requires": dict(
                    requires,
                    vid=0x0B05,
                    usagePage=0xFF00,
                    matchedQuery="Query keyboard battery status",
                    confirmedInputFraming="Battery Hub table parser frame",
                ),
                "payloadBase": "normalized frame as passed to Battery Hub asusKeyboard()",
                "minimumBytes": max(9, offset + 1),
                "prefix": [0x12, 1],
                "offlineMarkers": [
                    {"offset": 0, "bytes": [255, 170]},
                    {"prefix": [0x12], "offset": 5, "bytes": [255, 170]},
                ],
                "fields": [
                    {
                        "name": "batteryLevel",
                        "byteOffset": offset,
                        "byteLength": 1,
                        "validRange": [1, 100],
                        "unit": "percent",
                    },
                    {"name": "charging", "byteOffset": 8, "byteLength": 1, "equals": 1},
                ],
                "evidence": [
                    evidence,
                    ref(*table, lines=[251, 258]),
                    ref(*tests, lines=[14, 23]),
                ],
            }
        )
        supporting = kb["inputFormats"][-1]["evidence"]
        base = ("g-helper-keyboards", "app/Peripherals/Keyboard/AsusKeyboard.cs")
        variant = ("g-helper-keyboards", "app/Peripherals/Keyboard/Models/Falchion.cs")
        if (
            fingerprints.get(base)
            == "097dfbb5cbee31b66068e66075af80702d5d94b4aaebe5335b0e6a80049d7eac"
        ):
            supporting.append(ref(*base, lines=[411, 428]))
        if (
            offset == 10
            and fingerprints.get(variant)
            == "231b70355f157ba8a17e200a63e0dca77ef63ebd3a9c36f49dcd6caa32ef35f4"
        ):
            supporting.append(ref(*variant, lines=[25, 32]))
        for pid in products:
            kb["devices"].append(
                {
                    "vid": 0x0B05,
                    "pid": pid,
                    "name": m[1],
                    "kind": "keyboard",
                    "protocol": rule["protocol"],
                    "collectionHash": None,
                    "inputFormat": fid,
                    "evidence": evidence,
                }
            )
