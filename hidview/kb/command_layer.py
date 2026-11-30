"""Extract passive classification rules and separately retain unverified symbols."""

import io
import re
from pathlib import PurePosixPath

# A symbol is evidence for review. It is never used as a packet signature.
SYMBOLS = {
    "signalrgb": r"^\s*(?:async\s+)?function\s+([\w$]*(?:Color|RGB|Lighting|Brightness|LED)[\w$]*)\s*\(",
    "openrgb": r"^\s*void\s+\w+::(\w*(?:Color|RGB|Lighting|Brightness|LED)\w*)\s*\(",
    "wooting-rgb": r"^\s*bool\s+(wooting_rgb_\w+)\s*\(",
    "openrazer": r"\b(razer_chroma_\w+)\s*\(",
    "libratbag": r"\b(ratbag_led_\w+)\s*\(",
    "solaar": r"^\s*def\s+(get_\w+)\s*\(",
    "solaar-features": r"`(get_\w+)`",
    "ckb-next-driver": r"^\s*(?:static\s+)?(?:int|void)\s+(\w*(?:rgb|light)\w*)\s*\(",
    "vial": r"^\s*(vial_\w+)\s*=\s*0x",
    "sinowealth": r"^#{2,3}\s+(Reading|Writing|Erasing)\s*$",
    "hidpp": r"\bcall\s*\(\s*([A-Z]\w+)\s*[,)]",
}


def role(source, path):
    if source == "rivalcfg":
        return path == "rivalcfg/mouse.py" or path.startswith("rivalcfg/devices/")
    if source == "battery-hub":
        return path.startswith("src/main/hid/drivers/") or (
            path.startswith("test/")
            and any(
                term in path
                for term in ("protocols", "keyboards", "mice", "drivers", "tabled")
            )
        )
    if source == "g-helper-keyboards":
        return True
    if source == "ckb-next-driver":
        return True
    if source in {
        "logitech-cpg",
        "logitech-archive",
        "hidpp",
        "signalrgb",
        "solaar-features",
    }:
        return True
    if source == "openrgb":
        return not path.endswith("Detect.cpp")
    return path in {
        "quantum/via.h",
        "quantum/via.c",
        "quantum/vial.h",
        "plugins/logitech-hidpp/README.md",
        "lib/logitech_receiver/hidpp20.py",
        "src/wooting-rgb-sdk.c",
        "src/wooting-rgb-sdk.h",
        "src/libratbag.h",
        "driver/razerchromacommon.h",
        "driver/razerchromacommon.c",
    } or (source == "sinowealth" and path == "README.md")


def enum(text, name):
    block = re.search(r"\benum\s+" + name + r"\s*\{([^}]*)\}", text)
    if not block:
        return {}
    return {
        m[1]: (int(m[2], 0), text.count("\n", 0, block.start(1) + m.start()) + 1)
        for m in re.finditer(r"(?m)^\s*(\w+)\s*=\s*(0x[\da-fA-F]+|\d+)\s*,", block[1])
    }


def via(text, dispatch):
    commands = enum(text, "via_command_id")
    for symbol, (_, line) in commands.items():
        if symbol != "id_unhandled":
            yield (
                "commandCandidates",
                {"symbol": symbol, "line": line, "kind": "command declaration"},
            )
    version = re.search(r"#define\s+VIA_PROTOCOL_VERSION\s+(0x[\da-fA-F]+)", text)
    if not version or not re.search(r"command_id\s*=\s*&\(data\[0\]\)", dispatch):
        return
    base = {
        "protocol": "VIA",
        "direction": "output",
        "vid": None,
        "reportId": None,
        "usagePage": None,
        "risk": "low",
        "confidence": "medium",
        "requires": {
            "confirmedProtocolVersion": int(version[1], 16),
            "confirmedViaChannel": True,
        },
    }
    for name in ["id_get_protocol_version", "id_dynamic_keymap_get_layer_count"]:
        if name in commands and f"case {name}:" in dispatch:
            opcode, line = commands[name]
            yield (
                "commands",
                dict(
                    base,
                    meaning=name[3:].replace("_", " "),
                    line=line,
                    pattern={"offset": 0, "bytes": [opcode]},
                ),
            )
    query = commands.get("id_get_keyboard_value")
    knowledge = {
        "id_uptime": ("timer_read32()", "Query keyboard uptime", "diagnostics"),
        "id_layout_options": (
            "via_get_layout_options()",
            "Query keyboard layout options",
            "keyboard",
        ),
        "id_firmware_version": (
            "VIA_FIRMWARE_VERSION",
            "Query keyboard firmware version",
            "identity",
        ),
    }
    branch = re.search(
        r"case id_get_keyboard_value:\s*\{(.*?)\n        \}", dispatch, re.DOTALL
    )
    if (
        query
        and branch
        and "switch (command_data[0])" in branch[1]
        and re.search(r"command_data\s*=\s*&\(data\[1\]\)", dispatch)
    ):
        for value_name, (field, line) in enum(text, "via_keyboard_value_id").items():
            if value_name not in knowledge:
                continue
            expression, meaning, category = knowledge[value_name]
            handler = re.search(r"case " + value_name + r":\s*\{([^}]*)}", branch[1])
            if (
                handler
                and expression in handler[1]
                and "command_data[1] =" in handler[1]
            ):
                yield (
                    "commands",
                    dict(
                        base,
                        meaning=meaning,
                        category=category,
                        line=line,
                        pattern={"offset": 0, "bytes": [query[0], field]},
                    ),
                )
    for family in ["backlight", "rgblight", "rgb_matrix", "led_matrix"]:
        prefix = "id_qmk_" + family
        channels = enum(text, "via_channel_id")
        channel = channels.get(prefix + "_channel")
        if not channel or f"*channel_id == {prefix}_channel" not in dispatch:
            continue
        for op in ["get", "set"]:
            opcode = commands.get(f"id_custom_{op}_value")
            handler = re.search(
                r"void via_qmk_"
                + family
                + "_"
                + op
                + r"_value\(uint8_t \*data\)\s*\{(.*?)\n\}",
                dispatch,
                re.DOTALL,
            )
            if not handler or not opcode:
                continue
            for symbol, (field, line) in enum(
                text, "via_qmk_" + family + "_value"
            ).items():
                if f"case {symbol}:" in handler[1]:
                    yield (
                        "commands",
                        dict(
                            base,
                            requires=dict(
                                base["requires"], standardQmkLightingChannel=family
                            ),
                            category="lighting",
                            meaning=op
                            + " "
                            + symbol.removeprefix("id_qmk_").replace("_", " "),
                            line=line,
                            pattern={
                                "offset": 0,
                                "bytes": [opcode[0], channel[0], field],
                            },
                        ),
                    )


def records(source, path, data, dispatch=""):
    if not role(source, path):
        return
    if source == "logitech-archive" and path.endswith(".pdf"):
        from pypdf import PdfReader

        seen = set()
        for page, obj in enumerate(PdfReader(io.BytesIO(data)).pages, 1):
            for name in re.findall(
                r"\[\s*(?:0x)?[0-9a-fA-F]+\s*\]\s*([A-Za-z]\w+)\s*\(",
                obj.extract_text() or "",
            ):
                if (page, name) not in seen:
                    yield (
                        "commandCandidates",
                        {"symbol": name, "page": page, "kind": "documented function"},
                    )
                    seen.add((page, name))
        return
    t = data.decode("utf-8-sig")
    if source in {"battery-hub", "g-helper-keyboards"}:
        pattern = (
            r"^\s*(?:async\s+)?function\s+(readBattery|parseReply|parseBattery|asusKeyboard)\s*\("
            if source == "battery-hub"
            else r"^\s*(?:public|protected)\s+(?:(?:virtual|override)\s+)?(?:void|int)\s+(ReadBattery|ParseBattery)\s*\("
        )
        for line, content in enumerate(t.splitlines(), 1):
            m = re.match(pattern, content)
            if m:
                yield (
                    "commandCandidates",
                    {"symbol": m[1], "line": line, "kind": "battery reader or decoder"},
                )
        return
    if source == "qmk":
        if path.endswith("via.h"):
            yield from via(t, dispatch)
        return
    if source == "logitech-cpg":
        feature = re.fullmatch(r"(0x[\da-fA-F]{4})-\w+\.rst", PurePosixPath(path).name)
        table = re.search(
            r"(?ims)^\.\. table::[^\n]* - Functions\s*\n(.*?)(?=^\.\. table::|\Z)", t
        )
        if feature and table:
            for m in re.finditer(r"(?m)^\s*(\d+)\s+``(\w+)``[ \t]+([^\n]+)", table[1]):
                line = t.count("\n", 0, table.start(1) + m.start(1)) + 1
                yield (
                    "commandCandidates",
                    {"symbol": m[2], "line": line, "kind": "specification function"},
                )
                if m[2] in {"GetFeature", "GetProtocolVersion"}:
                    yield (
                        "commands",
                        {
                            "protocol": "HID++ 2.0",
                            "direction": "output",
                            "vid": None,
                            "reportId": None,
                            "usagePage": None,
                            "meaning": m[2],
                            "line": line,
                            "confidence": "high",
                            "risk": "low",
                            "requires": {"decodedHidpp20Request": True},
                            "decodedMatch": {
                                "featureId": int(feature[1], 16),
                                "functionId": int(m[1]),
                            },
                        },
                    )
        return
    if source == "hidpp" and path.endswith(".h"):
        for name, (_, line) in enum(t, "Function").items():
            yield (
                "commandCandidates",
                {"symbol": name, "line": line, "kind": "function declaration"},
            )
        return
    if source == "solaar-features":
        for line, content in enumerate(t.splitlines(), 1):
            feature = re.match(r"^\s*`[A-Z0-9_]+`\s*\|\s*`(0x[\da-fA-F]+)`", content)
            for m in re.finditer(SYMBOLS[source], content):
                candidate = {"symbol": m[1], "line": line, "kind": "source symbol"}
                if feature:
                    candidate["featureId"] = int(feature[1], 16)
                yield "commandCandidates", candidate
        return
    pattern = SYMBOLS.get(source)
    if source == "logitech-archive":
        pattern = r"^\.(\w+)\(\) request packet format"
    if pattern:
        for line, content in enumerate(t.splitlines(), 1):
            for m in re.finditer(
                pattern,
                content,
                re.IGNORECASE if source in {"signalrgb", "sinowealth"} else 0,
            ):
                yield (
                    "commandCandidates",
                    {"symbol": m[1], "line": line, "kind": "source symbol"},
                )
