"""Offline analysis of the versioned source corpus."""

import hashlib
import re
from collections import defaultdict

AXES = {
    0x30: "X",
    0x31: "Y",
    0x32: "Z",
    0x33: "Rx",
    0x34: "Ry",
    0x35: "Rz",
    0x36: "Slider",
    0x37: "Dial",
    0x39: "Hat",
}
# These are the two reviewed joystick dumps. Different revisions require revalidation.
DUMPS = {
    "9747b1bc3b1a715f057c8dd11dd1ec6622914155b438bd14b01153f5384fc596",
    "068de52a6c55f18238a2976b3fbf743e82441c253d1552609ccd15373ad1ccd0",
}


# Reviewed pure color conversion bodies, normalized for whitespace.
COLOR_HELPERS = [
    "0a5b363cf0613b9a9d39659a0202758d48b4561c39b64254ffbe11a851c97c5a",
    "2cc243c0cf20da2fedf9446ad527acb75258d2333452da6c256837e807de9477",
    "2ee1eb2dc6244a9e6c670b0dc8031fffc707f65c626b55cfeeb8dd3874b2a5bf",
    "58bdf8f9672e67e83110475262121c95a3c44679d7ee540cfa4f911c2e4cb229",
    "719aed60960db18cda29a8f071932da1473e5958e0f2905fd53d6e9f0b4edae6",
    "89dd5283200628102af97f4d1e703101958257f05c176811af2149f6dbcaeb05",
]


def joystick_layout(descriptor):
    """Read the small short-item subset used by the reviewed descriptors."""
    pos = bits = size = count = page = report = 0
    uses, fields = [], []
    input_ids = set()
    while pos < len(descriptor):
        prefix = descriptor[pos]
        width = (0, 1, 2, 4)[prefix & 3]
        if prefix == 0xFE or pos + width + 1 > len(descriptor):
            raise ValueError("invalid short item")
        value = int.from_bytes(descriptor[pos + 1 : pos + 1 + width], "little")
        pos += width + 1
        item = prefix & 0xFC
        if item in (0xA4, 0xB4):
            raise ValueError("stacked globals unsupported")
        if item == 0x04:
            page = value
        elif item == 0x74:
            size = value
        elif item == 0x94:
            count = value
        elif item == 0x84:
            report = value
        elif item == 0x08:
            uses.append(value)
        elif prefix & 0x0C == 0:
            if item == 0x80:
                input_ids.add(report)
                if len(input_ids) > 1 or not size or not count:
                    raise ValueError("unsupported input")
                if page == 1 and value & 7 == 2 and len(uses) == count:
                    for j, usage in enumerate(uses):
                        if usage in AXES:
                            fields.append(
                                {
                                    "name": AXES[usage],
                                    "bitOffset": bits + j * size,
                                    "bitLength": size,
                                }
                            )
                bits += size * count
            uses.clear()
    return {
        "reportId": next(iter(input_ids)),
        "payloadBytes": (bits + 7) // 8,
        "bitOrder": "lsb0",
        "fields": fields,
    }


def analyze(kb, candidates, fingerprints, raw):
    def text(e):
        return (raw / e["sha256"]).read_text("utf8")

    for dev in kb["devices"]:
        e = dev["evidence"]
        if e["source"] != "input-db" or e["sha256"] not in DUMPS:
            continue
        section = text(e).split("## Windows - HID Descriptor", 1)[1]
        block = re.search(r"```\s*\n([\da-fA-F\s]+)\n```", section)[1]
        descriptor = bytes.fromhex(block)
        fid = "joystick-" + format(dev["pid"], "04x")
        kb["inputFormats"].append(
            dict(
                id=fid,
                transport="HID",
                direction="input",
                requires={
                    "vid": dev["vid"],
                    "pid": dev["pid"],
                    "reportDescriptorSHA256": hashlib.sha256(descriptor).hexdigest(),
                },
                **joystick_layout(descriptor),
                evidence=[e],
            )
        )
        dev["inputFormat"] = fid

    refs = next(
        (
            m["evidence"]
            for m in kb["commandMeanings"]
            if m["id"] == "hidpp-battery-capability"
        ),
        [],
    )
    impl = next(
        (e for e in refs if e["path"].endswith("IBatteryLevelStatus.cpp")), None
    )
    hdr = next((e for e in refs if e["path"].endswith(".h")), None)
    fixture = "tests/logitech_receiver/test_hidpp20_simple.py"
    fixture_hash = fingerprints.get(("solaar", fixture))
    if (
        impl
        and hdr
        and fixture_hash
        == "d894b6bbe2b324b06ab1ea9317e646a88e9f4108cbd4d158eda3085b1de8371d"
    ):
        kb["inputFormats"].append(
            {
                "id": "hidpp-battery-status-event",
                "transport": "HID++ 2.0",
                "direction": "input",
                "requires": {
                    "resolvedFeatureId": 4096,
                    "eventIndex": 0,
                    "frameKind": "notification",
                },
                "payloadBase": "decoded event parameters",
                "minimumBytes": 3,
                "fields": [
                    {"name": n, "bitOffset": i * 8, "bitLength": 8}
                    for i, n in enumerate(
                        [
                            "reportedBatteryLevel",
                            "reportedNextLevel",
                            "batteryStatusCode",
                        ]
                    )
                ],
                "evidence": [
                    dict(impl, lines=[48, 61]),
                    dict(hdr, lines=[41, 51]),
                    refs[-1],
                    {
                        "source": "solaar",
                        "path": fixture,
                        "sha256": fixture_hash,
                        "lines": [416, 425],
                    },
                ],
            }
        )

    # Independent declarations corroborate these legacy model associations only.
    kb["inputSourceAgreements"] = []
    woot = {
        (d["vid"], d["pid"]): d
        for d in kb["devices"]
        if d["evidence"]["source"] == "wooting-analog"
    }
    for d in kb["devices"]:
        other = woot.get((d["vid"], d["pid"]))
        if d["evidence"]["source"] == "analogsense" and other:
            kb["inputSourceAgreements"].append(
                {
                    "vid": d["vid"],
                    "pid": d["pid"],
                    "claim": "listed by both analog input SDKs",
                    "evidence": [d["evidence"], other["evidence"]],
                }
            )

    solar_path = "4301_k750_solarkeyboard_lightandbattery.pdf"
    digest = fingerprints.get(("logitech-archive", solar_path))
    if digest == "b98ea5a60cdb0faeaeb93c04a2e313ce9c320b38436f924676571436bb7af093":
        kb["inputFormats"].append(
            {
                "id": "k750-light-measurement",
                "transport": "HID++ 2.0",
                "direction": "input",
                "requires": {
                    "resolvedFeatureId": 0x4301,
                    "eventIndex": 1,
                    "frameKind": "notification",
                },
                "payloadBase": "decoded event parameters",
                "minimumBytes": 3,
                "fields": [
                    {
                        "name": "batteryLevel",
                        "unit": "percent",
                        "byteOffset": 0,
                        "byteLength": 1,
                    },
                    {
                        "name": "ambientLight",
                        "unit": "lux",
                        "byteOffset": 1,
                        "byteLength": 2,
                        "byteOrder": "big",
                    },
                ],
                "evidence": [
                    {
                        "source": "logitech-archive",
                        "path": solar_path,
                        "sha256": digest,
                        "page": page,
                    }
                    for page in (1, 3)
                ],
            }
        )
    analog_digest = fingerprints.get(("analogsense", "AnalogSense.js"))
    if (
        analog_digest
        == "60ce3cede8324fffc79d62a2c36b1d89b1f7ac297fc20a152d74481d23b59677"
    ):
        kb["inputFormats"].append(
            {
                "id": "wooting-v2-framing",
                "transport": "HID",
                "direction": "input",
                "completeness": "framing-only",
                "requires": {"confirmedProvider": "AsProviderWootingV2"},
                "payloadBase": "WebHID event data",
                "recordStrideBytes": 4,
                "tailPolicy": "count complete records only",
                "fields": [],
                "evidence": [
                    {
                        "source": "analogsense",
                        "path": "AnalogSense.js",
                        "sha256": analog_digest,
                        "lines": [377, 394],
                    }
                ],
            }
        )
    qmk_path = "quantum/via.c"
    dispatch_hash = fingerprints.get(("qmk", qmk_path))
    if dispatch_hash:
        dispatch = (raw / dispatch_hash).read_text("utf8")
        for c in candidates:
            symbol = c["symbol"]
            if (
                c["evidence"]["source"] != "qmk"
                or c["reviewStatus"] != "awaiting-review"
                or not re.fullmatch(r"id_dynamic_keymap_\w+", symbol)
            ):
                continue
            handler = re.search(
                r"(?ms)^        case " + symbol + r": \{(.*?)^        }", dispatch
            )
            action = symbol.removeprefix("id_")
            if handler and re.search(r"\b" + action + r"\(", handler[1]):
                ident = "via/" + symbol
                kb["commandMeanings"].append(
                    {
                        "id": ident,
                        "protocol": "VIA",
                        "category": "configuration",
                        "meaning": "Requests the QMK operation: "
                        + action.replace("_", " "),
                        "evidence": [
                            c["evidence"],
                            {
                                "source": "qmk",
                                "path": qmk_path,
                                "sha256": dispatch_hash,
                                "line": dispatch.count("\n", 0, handler.start()) + 1,
                            },
                        ],
                    }
                )
                c.update(reviewStatus="meaning-confirmed", reviewId=ident)

    kb["pluginBehaviors"] = []
    by_file = defaultdict(list)
    for c in candidates:
        if c["reviewStatus"] == "awaiting-review":
            e = c["evidence"]
            by_file[e["source"], e["path"], e["sha256"]].append(c)
    for (source, path, digest), rows in by_file.items():
        if source != "signalrgb":
            continue
        lines = (raw / digest).read_text("utf-8-sig").splitlines()
        for c in rows:
            start = c["line"] - 1
            end = next(
                (i for i in range(start + 1, len(lines)) if lines[i].startswith("}")),
                None,
            )
            if end is None:
                continue
            body = "\n".join(lines[start : end + 1])
            if (
                c["symbol"] == "hexToRgb"
                and hashlib.sha256(" ".join(body.split()).encode()).hexdigest()
                in COLOR_HELPERS
            ):
                c.update(
                    reviewStatus="not-a-command",
                    reviewReason="Verified local color conversion helper",
                )
                continue
            if (
                c["symbol"] in {"requestSignalRGBProtocolVersion", "requestTotalLeds"}
                and re.search(r"(?m)^\s*device\.write\(\[", body)
                and "commandHandler();" in body
            ):
                label = (
                    "Queries the plugin protocol version"
                    if c["symbol"] == "requestSignalRGBProtocolVersion"
                    else "Queries the number of LEDs"
                )
                receiver = c["symbol"].replace("request", "return", 1)
                if not re.search(
                    r"^function " + receiver + r"\(data\)",
                    "\n".join(lines),
                    re.MULTILINE,
                ):
                    continue
                meaning_id = f"signalrgb/{c['symbol']}"
                existing = next(
                    (m for m in kb["commandMeanings"] if m["id"] == meaning_id), None
                )
                evidence = dict(c["evidence"], lines=[start + 1, end + 1])
                if existing:
                    existing["evidence"].append(evidence)
                else:
                    kb["commandMeanings"].append(
                        {
                            "id": meaning_id,
                            "protocol": "SignalRGB plugin",
                            "category": "capabilities",
                            "meaning": label,
                            "evidence": [evidence],
                        }
                    )
                c.update(reviewStatus="meaning-confirmed", reviewId=meaning_id)
                continue
            if not re.match(r"^\s*(?:async\s+)?function\s+\w+\([^)]*\)\s*\{", body):
                continue
            # Recognize a straight source assignment/use pair in a named lighting function.
            if not re.search(
                r"(?m)^\s*(?:(?:let|const|var)\s+)?\w+\s*=\s*device\.color\(", body
            ):
                continue
            if not re.search(
                r"(?m)^\s*device\.(?:write|send_report|sendFeatureReport)\(", body
            ):
                continue
            meaning_id = f"signalrgb/{path}/{c['symbol']}:{start + 1}"
            kb["pluginBehaviors"].append(
                {
                    "id": meaning_id,
                    "protocol": "SignalRGB plugin",
                    "category": "lighting",
                    "meaning": "This plugin function reads a configured lighting color and calls the device transport.",
                    "evidence": [dict(c["evidence"], lines=[start + 1, end + 1])],
                }
            )
            c.update(reviewStatus="implementation-only", reviewId=meaning_id)


def link_feature_notes(kb, candidates):
    """Link Solaar's feature table to already reviewed operations by feature identity."""
    known = {}
    for rule in kb["commands"]:
        match = rule.get("decodedMatch", {})
        key = (rule.get("reviewId", ""), match.get("featureId"))
        if key[0]:
            known[key] = rule
    for row in candidates:
        if (
            row["reviewStatus"] != "awaiting-review"
            or row["evidence"]["source"] != "solaar-features"
        ):
            continue
        symbol = row["symbol"]
        ident = "solaar/" + symbol
        for feature in kb["features"]:
            if feature["evidence"] != row["evidence"]:
                continue
            if (ident, feature["featureId"]) not in known:
                continue
            # A symbol alone is insufficient: require this row's actual feature ID.
            if row.get("featureId") != feature["featureId"]:
                continue
            row.update(reviewStatus="existing-rule", reviewId=ident)
            break


def group_remaining(candidates):
    groups = defaultdict(list)
    for c in candidates:
        if c["reviewStatus"] == "awaiting-review":
            groups[c["evidence"]["source"], c["symbol"]].append(c)
    return [
        {
            "source": s,
            "symbol": symbol,
            "occurrences": len(rows),
            "locations": [
                {**r["evidence"], **{k: r[k] for k in ("line", "page") if k in r}}
                for r in rows
            ],
        }
        for (s, symbol), rows in sorted(groups.items())
    ]


def locate_support(groups, queue, raw):
    """Index exact symbol mentions across other cached files. These are review leads."""
    from io import BytesIO
    from pathlib import PurePosixPath

    wanted = {g["symbol"] for g in groups}
    if not wanted:
        return
    matches = defaultdict(list)
    for item in queue:
        suffix = PurePosixPath(item["path"]).suffix.lower()
        if suffix not in {
            ".py",
            ".cpp",
            ".c",
            ".h",
            ".rs",
            ".js",
            ".ts",
            ".rst",
            ".md",
            ".txt",
            ".pdf",
        }:
            continue
        blob = raw / item["sha256"]
        if suffix == ".pdf":
            from pypdf import PdfReader

            sections = (
                (page, p.extract_text() or "")
                for page, p in enumerate(PdfReader(BytesIO(blob.read_bytes())).pages, 1)
            )
            location = "page"
        else:
            sections = enumerate(
                blob.read_text("utf8", errors="replace").splitlines(), 1
            )
            location = "line"
        seen = set()
        for pos, content in sections:
            hits = (
                wanted.intersection(re.findall(r"[A-Za-z_$][A-Za-z0-9_$]*", content))
                - seen
            )
            for symbol in hits:
                matches[symbol].append(
                    {k: item[k] for k in ("source", "path", "sha256")} | {location: pos}
                )
            seen.update(hits)
    for g in groups:
        original = {e["sha256"] for e in g["locations"]}
        leads = [e for e in matches[g["symbol"]] if e["sha256"] not in original]
        g["otherCachedFiles"] = leads
        g["nextCheck"] = (
            "Compare these local references for the same protocol and device scope."
            if leads
            else "No other indexed file mentions this exact symbol. Check aliases or obtain a labeled fixture."
        )
