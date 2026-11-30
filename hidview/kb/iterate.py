"""Compile polling-rate and receiver battery observations from public fixtures."""

import ast
import re
from pathlib import PurePosixPath

from crawl_wave import entries, literal, rival_models, rival_profile

TRANSPORT = {
    "rivalcfg/mouse.py": "9e22a12d35f547025240cfd1b22a53770ee53831c15924e6e0df9c04ec1a38cd",
    "rivalcfg/handlers/choice.py": "64655a1d98c5b732704d4fc8f5d19e713d90d066440dfc857f8d1c47c240183b",
    "rivalcfg/helpers.py": "82be90fa67e8c713dd57c0dea73e273bc6edb4de2435ef32a522dbef7a739d45",
    "rivalcfg/usbhid.py": "c6b7894df79b93f6693cc30e1afa976561becf744c7c0831afe4b84aede32caf",
}


def rate_examples(path, text, profile_name):
    if path.endswith(".txt"):
        for m in re.finditer(
            r"(?m)^--polling-rate (\d+)\s*\n< ([\da-fA-F ]+)\| ([\da-fA-F ]+)$", text
        ):
            yield int(m[1]), bytes.fromhex(m[2] + m[3])
    else:
        tree = ast.parse(text)
        if not any(
            isinstance(n, ast.Attribute) and ast.unparse(n) == profile_name + ".profile"
            for n in ast.walk(tree)
        ):
            return
        for fn in ast.walk(tree):
            if (
                not isinstance(fn, ast.FunctionDef)
                or fn.name != "test_set_polling_rate"
            ):
                continue
            for deco in fn.decorator_list:
                if (
                    not isinstance(deco, ast.Call)
                    or len(deco.args) < 2
                    or literal(deco.args[0]) != "value,expected_hid_report"
                ):
                    continue
                for pair in literal(deco.args[1]) or []:
                    if (
                        isinstance(pair, tuple)
                        and len(pair) == 2
                        and type(pair[0]) is int
                        and isinstance(pair[1], bytes)
                    ):
                        yield pair


def integrate_rates(kb, fingerprints, raw):
    source = "rivalcfg"
    if any(fingerprints.get((source, p)) != h for p, h in TRANSPORT.items()):
        return

    def evidence(path):
        return {"source": source, "path": path, "sha256": fingerprints[source, path]}

    for (n, path), digest in fingerprints.items():
        if (
            n != source
            or not path.startswith("rivalcfg/devices/")
            or not path.endswith(".py")
        ):
            continue
        profile = rival_profile((raw / digest).read_bytes())
        models = list(rival_models(profile))
        setting = entries(entries(profile.get("settings")).get("polling_rate"))
        if (
            not models
            or literal(setting.get("value_type")) != "choice"
            or any(k in setting for k in ("command_suffix", "packet_length"))
        ):
            continue
        opcode, choices = (
            literal(setting.get("command")),
            literal(setting.get("choices")),
        )
        kind = ast.unparse(setting["report_type"]) if "report_type" in setting else ""
        if (
            not opcode
            or not isinstance(choices, dict)
            or kind
            not in ("usbhid.HID_REPORT_TYPE_OUTPUT", "usbhid.HID_REPORT_TYPE_FEATURE")
        ):
            continue
        prefix = bytes([2 if kind.endswith("OUTPUT") else 3, 0, *opcode])
        name = PurePosixPath(path).stem
        for fixture in (
            f"test/devices/specs/{name}.txt",
            f"test/devices/old_specs/test_{name}.py",
        ):
            h = fingerprints.get((source, fixture))
            if not h:
                continue
            cases = dict(rate_examples(fixture, (raw / h).read_text("utf8"), name))
            if len(cases) < 2 or any(
                type(choices.get(rate)) is not int
                or data != prefix + bytes([choices[rate]])
                for rate, data in cases.items()
            ):
                continue
            kb["commands"].append(
                {
                    "protocol": "SteelSeries / rivalcfg",
                    "direction": "output"
                    if kind.endswith("OUTPUT")
                    else "feature-send",
                    "vid": None,
                    "reportId": 0,
                    "usagePage": None,
                    "category": "reporting",
                    "risk": "medium",
                    "confidence": "medium",
                    "meaning": "Change mouse polling rate",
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
                    "pattern": {
                        "offset": 0,
                        "bytes": opcode,
                        "exactPayloadLength": len(opcode) + 1,
                        "valueAt": {
                            "offset": len(opcode),
                            "allowed": sorted({choices[v] for v in cases}),
                            "pollingRateHzByByte": {
                                str(choices[rate]): rate for rate in sorted(cases)
                            },
                        },
                    },
                    "evidence": dict(evidence(path), line=setting["command"].lineno),
                    "fixtureEvidence": evidence(fixture),
                    "dispatchEvidence": [evidence(p) for p in TRANSPORT],
                }
            )
            break


def integrate_battery(kb, fingerprints):
    """Promote only the reviewed receiver configurations and their reply frames."""
    source = "halobattery"
    specs = [
        (
            "aerox",
            "providers/steelseries.py",
            "bdf930bbcd895afee0a3fe909fb557d021f350673efdacf5b3c85e93ba33faf4",
            "tests/test_steelseries_aerox.py",
            "a2e9be3e847adbf29001ba845e0e4381387b949e47ff53cef1280126f0d86b8c",
        ),
        (
            "keychron",
            "providers/keychron.py",
            "cf72d43d499e6f11ca3c90de05d83bd40d5b59c9de45bd4d1c19546e8fb2c9a3",
            "tests/test_keychron.py",
            "eec0889d486defd48c699981abf09777d4aeeb09348f6375b4679c15a79ab09c",
        ),
    ]
    for family, path, digest, test, test_digest in specs:
        if (
            fingerprints.get((source, path)) != digest
            or fingerprints.get((source, test)) != test_digest
        ):
            continue
        refs = [
            {"source": source, "path": path, "sha256": digest},
            {"source": source, "path": test, "sha256": test_digest},
        ]
        if family == "aerox":
            vendor = 0x1038
            ids = [0x1838, 0x1878, 0x1852, 0x185C, 0x1860, 0x1858, 0x1874]
            proto = "SteelSeries Aerox wireless battery"
            requires = {"productIds": ids, "confirmedWirelessBatteryChannel": True}
            direction, report, usage, prefix, length = "output", 0, None, [0xD2], 63
            fid = "aerox-wireless-battery"
            fmt = {
                "payloadBase": "receiver frame after removing optional leading zero report ID",
                "prefix": [0xD2],
                "minimumBytes": 2,
                "fields": [
                    {
                        "name": "batteryLevel",
                        "byteOffset": 1,
                        "mask": 127,
                        "unit": "percent",
                        "validRange": [1, 100],
                        "segments": [
                            {"range": [1, 21], "subtract": 1, "multiply": 5},
                            {"range": [22, 100], "identity": True},
                        ],
                    },
                    {"name": "charging", "byteOffset": 1, "mask": 128, "nonzero": True},
                ],
            }
        else:
            vendor = 0x3434
            ids = [0xD028, 0xD048, 0xD026]
            proto = "Keychron receiver battery"
            requires = {"productIds": ids, "usage": 1, "confirmedBatteryChannel": True}
            direction, report, usage, prefix, length = (
                "feature-send",
                0xB3,
                0xFFC1,
                [6],
                63,
            )
            fid = "keychron-receiver-battery"
            fmt = {
                "payloadBase": "WebHID report data excluding report ID",
                "prefix": [6],
                "minimumBytes": 20,
                "fields": [
                    {
                        "name": "batteryLevel",
                        "byteOffset": 19,
                        "mask": 127,
                        "validRange": [0, 100],
                        "unit": "percent",
                    },
                    {
                        "name": "charging",
                        "byteOffset": 19,
                        "mask": 128,
                        "nonzero": True,
                    },
                ],
            }
        title = "Query receiver battery status"
        kb["commands"].append(
            {
                "protocol": proto,
                "direction": direction,
                "vid": vendor,
                "reportId": report,
                "usagePage": usage,
                "requires": requires,
                "category": "power",
                "risk": "low",
                "confidence": "medium",
                "meaning": title,
                "pattern": {
                    "offset": 0,
                    "bytes": prefix,
                    "exactPayloadLength": length,
                    "remainingBytesEqual": 0,
                },
                "evidence": refs[0],
                "fixtureEvidence": refs[1],
            }
        )
        kb["inputFormats"].append(
            {
                "id": fid,
                "transport": proto,
                "direction": "input",
                "reportId": 0xB4 if family == "keychron" else None,
                "requires": dict(
                    requires, vid=vendor, usagePage=usage, matchedQuery=title
                ),
                **fmt,
                "evidence": refs,
            }
        )
