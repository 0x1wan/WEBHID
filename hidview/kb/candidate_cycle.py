"""Resolve source-grounded keyboard command candidates; count one round per symbol."""

import re
from collections import Counter, defaultdict

RAZER = {
    "driver/razerchromacommon.c": "1a0c9be75e82f1bf09d19f10aa3df17387e56813a2dfc443314da241f7dbbe64",
    "driver/razerchromacommon.h": "bb2b0417355b27ce3eb857e941c1a834366265f8ff38e0bd1b1d343fd803468c",
    "driver/razerkbd_driver.c": "def24b0df424aa5d92d21394eee4fe869c77d9e832ee2603d1aedbaac106e521",
    "driver/razercommon.c": "984c3f95cba20710e84f3eed8a26b1e2eddf0f8b6e5fe8bca51a32166744509e",
    "driver/razercommon.h": "a914dfdc96095da5cd3f2ba404dd445c5530fb5d902b8ff4815bc068423bbc00",
}
WOOTING = {
    "src/wooting-rgb-sdk.c": "2bca56f8838c526d984a50354ccf95b3c6a6047f5e09f7ed38431b6e46562281",
    "src/wooting-usb.c": "1f37cad35f6efe6406e46b268622f24e2312f051ab7b933f2d32862ac178e0a4",
    "src/wooting-usb.h": "04bee6dae9162814c3601a7eaaeeadddf2a6801d3e2a2e99323f3e5e6f9e5202",
}
VIAL = {
    "quantum/vial.h": "db5ea5a835ba98883302930d1035a9496e6bcbd73373f60fa793cee104c97284",
    "quantum/vial.c": "713c5a9ba680a3bd39f25fea00cbff66d9506ef8951be33b36aed50b0cc4b52b",
}


def evidence(source, paths, fingerprints):
    if any(fingerprints.get((source, p)) != digest for p, digest in paths.items()):
        return []
    return [{"source": source, "path": p, "sha256": d} for p, d in paths.items()]


def rule(
    protocol, title, refs, category, scope, pattern, report_id, vid=None, read=True
):
    return {
        "protocol": protocol,
        "meaning": title,
        "direction": "feature-send",
        "vid": vid,
        "reportId": report_id,
        "usagePage": None,
        "risk": "low" if read else "medium",
        "confidence": "medium",
        "requires": scope,
        "pattern": pattern,
        "category": category,
        "evidence": refs[0],
        "supportingEvidence": refs[1:],
    }


def vial_operations(fingerprints):
    from vial_keyboard import REVIEWED

    refs = evidence("vial", VIAL, fingerprints)
    client = evidence(
        "vial-client",
        {p: d for (src, p), d in REVIEWED.items() if src == "vial-client"},
        fingerprints,
    )
    if not refs or not client:
        return
    for symbol, opcode, title, field in [
        (
            "vial_get_def",
            2,
            "Read one page of the Vial keyboard definition",
            "pageIndex",
        ),
        (
            "vial_qmk_settings_query",
            9,
            "List supported keyboard setting IDs above a cursor",
            "afterSettingId",
        ),
        ("vial_qmk_settings_get", 10, "Read a keyboard setting by ID", "settingId"),
    ]:
        scope = {
            "deviceKind": "keyboard",
            "confirmedVialChannel": True,
            "confirmedProtocolVersion": 6,
            "usage": 97,
        }
        if opcode == 10:
            scope["qmkSettingsEnabled"] = True
        pat = {
            "offset": 0,
            "bytes": [254, opcode],
            "exactPayloadLength": 32,
            "fields": [{"name": field, "byteOffset": 2, "type": "uint16le"}],
        }
        row = rule(
            "Vial", title, refs + client, "keyboard configuration", scope, pat, 0
        )
        row.update(direction="output", usagePage=0xFF60)
        yield "vial", symbol, "rule-confirmed", [("commands", row)], title


def razer_operations(fingerprints, raw):
    refs = evidence("openrazer", RAZER, fingerprints)
    if not refs:
        return
    source, driver = [(raw / refs[i]["sha256"]).read_text("utf8") for i in (0, 2)]
    functions = list(
        re.finditer(
            r"^(?:static )?struct razer_report (razer_chroma_\w+)\([^;\n]*\)\s*\{(.*?)^\}",
            source,
            re.MULTILINE | re.DOTALL,
        )
    )
    constructor = re.compile(
        r"get_razer_report\((0x[\da-f]+), (0x[\da-f]+), (0x[\da-f]+)\)", re.IGNORECASE
    )
    signatures = Counter(
        m.groups() for f in functions for m in constructor.finditer(f[2])
    )
    for f in functions:
        symbol, body = f[1], f[2]
        call = re.search(r"\b" + symbol + r"\(", driver)
        if not call or "dock_charge" in symbol:
            continue
        family, label = symbol.removeprefix("razer_chroma_").split("_", 1)
        title = label.replace("_", " ").replace("led", "LED").replace("rgb", "RGB")
        title = title[0].upper() + title[1:]
        support = [
            dict(refs[0], line=source.count("\n", 0, f.start()) + 1),
            refs[1],
            dict(refs[2], line=driver.count("\n", 0, call.start()) + 1),
            *refs[3:],
        ]
        category = (
            "lighting"
            if any(k in label for k in ("led", "matrix", "brightness"))
            else "configuration"
        )
        if "serial" in label:
            category = "identity"
        if "battery" in label:
            category = "power"
        if "polling" in label:
            category = "reporting"
        scope = {
            "deviceKind": "keyboard",
            "confirmedOpenRazerKeyboardControlInterface": True,
            "confirmedReportFamily": family,
            "validRazerRequestEnvelope": True,
            "supportedByDeviceDriver": symbol,
        }
        sig = constructor.search(body)
        if sig and signatures[sig.groups()] == 1:
            cls, cmd, size = (int(x, 16) for x in sig.groups())
            item = rule(
                "Razer keyboard control",
                title,
                support,
                category,
                scope,
                {"offset": 4, "bytes": [0, size, cls, cmd], "exactPayloadLength": 90},
                0,
                0x1532,
                read=label.startswith("get_") or "_get_" in label,
            )
            yield "openrazer", symbol, "rule-confirmed", [("commands", item)], title
        elif sig or re.search(
            r"razer_chroma_(?:standard|extended)_matrix_(?:effect_base|set_custom_frame2)\(",
            body,
        ):
            item = {
                "id": "openrazer/" + symbol,
                "protocol": "Razer keyboard control",
                "meaning": title,
                "category": category,
                "requires": scope,
                "evidence": support,
            }
            yield (
                "openrazer",
                symbol,
                "meaning-confirmed",
                [("commandMeanings", item)],
                title,
            )


def wooting_operations(fingerprints):
    refs = evidence("wooting-rgb", WOOTING, fingerprints)
    if not refs:
        return
    # SDK source order. Several public API calls only manage local state.
    prefix = "wooting_rgb_"
    local = {
        "build_v1_buffers": "Builds legacy RGB buffers in host memory.",
        "kbd_connected": "Checks device availability through the host discovery routine.",
        "close": "Resets RGB on selected devices and closes host handles.",
        "reset": "Alias for the SDK close routine.",
        "array_set_single": "Changes a cached key color; optional transmission delegates to the existing array update operation.",
        "array_set_full": "Changes a cached matrix; optional transmission delegates to the existing array update operation.",
        "select_buffer": "Changes the active host-side buffer pointer.",
    }
    operations = {
        "reset_rgb": (32, "Reset all keyboard lighting"),
        "direct_set_key": (30, "Set one key color"),
        "direct_reset_key": (31, "Reset one key color"),
    }
    for short in (
        "build_v1_buffers",
        "kbd_connected",
        "reset_rgb",
        "close",
        "reset",
        "direct_set_key",
        "direct_reset_key",
        "array_update_keyboard",
        "array_set_single",
        "array_set_full",
        "select_buffer",
    ):
        sym = prefix + short
        if short in local:
            status = (
                "not-a-command"
                if short in ("select_buffer", "build_v1_buffers", "kbd_connected")
                else "implementation-only"
            )
            yield "wooting-rgb", sym, status, [], local[short]
        elif short in operations:
            cmd, title = operations[short]
            rules = []
            for multi in (False, True):
                fixed = [0xD1 if multi else 0xD0, 0xDA, cmd]
                if short == "reset_rgb":
                    fixed.extend([0] * 4)
                pat = {"offset": 0, "bytes": fixed, "exactPayloadLength": 7}
                if short == "direct_reset_key":
                    pat["fixedBytes"] = [{"offset": 4, "bytes": [0, 0, 0]}]
                item = rule(
                    "Wooting RGB",
                    title,
                    refs,
                    "lighting",
                    {
                        "deviceKind": "keyboard",
                        "confirmedWootingRgbChannel": True,
                        "multiReport": multi,
                    },
                    pat,
                    int(multi),
                    read=False,
                )
                rules.append(("commands", item))
            yield "wooting-rgb", sym, "rule-confirmed", rules, title
        else:
            title = "Transfer the cached key color matrix using the selected keyboard interface"
            item = {
                "id": "wooting-rgb/" + sym,
                "protocol": "Wooting RGB",
                "category": "lighting",
                "meaning": title,
                "evidence": refs,
                "requires": {"confirmedWootingRgbChannel": True},
            }
            yield (
                "wooting-rgb",
                sym,
                "meaning-confirmed",
                [("commandMeanings", item)],
                title,
            )


def review_candidates(kb, candidates, fingerprints, raw):
    from itertools import chain

    pending = defaultdict(list)
    for c in candidates:
        if c["reviewStatus"] == "awaiting-review":
            pending[c["evidence"]["source"], c["symbol"]].append(c)
    rounds = []
    for source, symbol, status, entries, note in chain(
        vial_operations(fingerprints),
        razer_operations(fingerprints, raw),
        wooting_operations(fingerprints),
    ):
        records = pending.get((source, symbol), [])
        if not records:
            continue
        ident = source + "/" + symbol
        for table, item in entries:
            item["reviewId"] = ident
            kb[table].append(item)
        for c in records:
            c.update(reviewStatus=status, reviewId=ident, reviewReason=note)
        rounds.append(
            {
                "source": source,
                "symbol": symbol,
                "status": status,
                "reviewId": ident,
                "candidateOccurrences": [
                    dict(c["evidence"], line=c["line"]) for c in records
                ],
                "newRules": sum(t == "commands" for t, _ in entries),
                "newMeanings": sum(t == "commandMeanings" for t, _ in entries),
                "note": note,
            }
        )
        if len(rounds) >= 3 and all(
            not (r["newRules"] or r["newMeanings"]) for r in rounds[-3:]
        ):
            break
    return rounds
