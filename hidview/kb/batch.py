"""Compile scoped, non-lighting command knowledge from a verified build snapshot."""

import ast
import re

from command_layer import enum

# Each entry names an upstream API whose observed behavior has been reviewed.
SOLAAR = {
    "get_battery_unified": ("power", "Query unified battery status"),
    "get_battery_voltage": ("power", "Query battery voltage"),
    "get_adc_measurement": ("power", "Query ADC measurement"),
    "get_kind": ("identity", "Query device type"),
    "get_ids": ("identity", "Query device identifiers"),
    "get_mouse_pointer_info": ("pointer", "Query mouse pointer capabilities"),
    "get_pointer_speed_info": ("pointer", "Query pointer speed"),
    "get_vertical_scrolling_info": ("scrolling", "Query vertical wheel capabilities"),
    "get_hi_res_scrolling_info": (
        "scrolling",
        "Query high-resolution scrolling settings",
    ),
    "get_lowres_wheel_status": ("scrolling", "Query low-resolution wheel status"),
    "get_new_fn_inversion": ("keyboard", "Query Fn-key inversion setting"),
    "get_remaining_pairing": ("pairing", "Query remaining pairing capacity"),
    "get_configuration_cookie": ("configuration", "Query configuration change marker"),
    "get_onboard_mode": ("profile", "Query onboard profile mode"),
}

RAZER = {
    "get_firmware_version": ("identity", "Query firmware version"),
    "get_battery_level": ("power", "Query battery level"),
    "get_low_battery_threshold": ("power", "Query low battery warning threshold"),
    "get_charging_status": ("power", "Query charging status"),
    "get_polling_rate": ("reporting", "Query polling rate"),
    "get_polling_rate2": (
        "reporting",
        "Query polling rate (alternate protocol variant)",
    ),
    "get_dpi_xy": ("pointer", "Query horizontal and vertical DPI"),
    "set_dpi_xy": ("pointer", "Change horizontal and vertical DPI"),
    "set_polling_rate": ("reporting", "Change polling rate"),
}


def compile_batch(kb, candidates, fingerprints, raw_dir):
    def document(source, path):
        digest = fingerprints.get((source, path))
        if not digest:
            return "", {}
        return (raw_dir / digest).read_text("utf8"), {
            "source": source,
            "path": path,
            "sha256": digest,
        }

    def add(symbol, group, meaning, refs, protocol, match=None, risk="low"):
        primary = refs[0]
        identifier = f"{primary['source']}/{symbol}"
        kb["commandMeanings"].append(
            {
                "id": identifier,
                "category": group,
                "meaning": meaning,
                "protocol": protocol,
                "evidence": refs,
            }
        )
        if match is not None:
            kb["commands"].append(
                {
                    "protocol": protocol,
                    "direction": "output",
                    "vid": None,
                    "usagePage": None,
                    "reportId": None,
                    "meaning": meaning,
                    "category": group,
                    "reviewId": identifier,
                    "risk": risk,
                    "confidence": "medium",
                    "requires": {"decodedHidpp20Request": True},
                    "decodedMatch": match,
                    "evidence": primary,
                }
            )
        for c in candidates:
            if c["symbol"] == symbol and any(
                c["evidence"]["path"] == e["path"]
                and c["evidence"]["sha256"] == e["sha256"]
                for e in refs
            ):
                c.update(
                    reviewId=identifier,
                    reviewStatus="rule-confirmed" if match else "meaning-confirmed",
                )

    def calls(node, name):
        return [
            x
            for x in ast.walk(node)
            if isinstance(x, ast.Call)
            and isinstance(x.func, ast.Attribute)
            and x.func.attr == name
        ]

    implementation, impl_ref = document("solaar", "lib/logitech_receiver/hidpp20.py")
    tests, test_ref = document(
        "solaar", "tests/logitech_receiver/test_hidpp20_simple.py"
    )
    constants, const_ref = document(
        "solaar", "lib/logitech_receiver/hidpp20_constants.py"
    )
    fixtures = {
        x.name: x for x in ast.parse(tests).body if isinstance(x, ast.FunctionDef)
    }
    for fn in ast.walk(ast.parse(implementation)):
        if not isinstance(fn, ast.FunctionDef) or fn.name not in SOLAAR:
            continue
        requests = calls(fn, "feature_request")
        test = fixtures.get("test_" + fn.name)
        if (
            len(requests) != 1
            or test is None
            or not calls(test, fn.name)
            or not any(isinstance(x, ast.Assert) for x in ast.walk(test))
        ):
            continue
        req = requests[0]
        if (
            not req.args
            or not isinstance(req.args[0], ast.Attribute)
            or ast.unparse(req.args[0].value) != "SupportedFeature"
        ):
            continue
        feature = req.args[0].attr
        value = re.search(
            r"(?m)^    " + feature + r"\s*=\s*(0x[\da-fA-F]+)\b", constants
        )
        expected_features = [
            ast.unparse(k.value)
            for c in calls(test, "Device")
            for k in c.keywords
            if k.arg == "feature"
        ]
        if (
            not value
            or expected_features != ["SupportedFeature." + feature]
            or len(req.args) > 2
        ):
            continue
        code = 0 if len(req.args) == 1 else getattr(req.args[1], "value", None)
        if type(code) is not int or code not in range(0, 256, 16):
            continue
        packets = [
            c.args[1].value
            for c in calls(test, "Response")
            if len(c.args) > 1 and isinstance(c.args[1], ast.Constant)
        ]
        if 0x0400 + code not in packets:
            continue
        refs = [
            dict(impl_ref, lines=[fn.lineno, fn.end_lineno]),
            dict(test_ref, lines=[test.lineno, test.end_lineno]),
            dict(const_ref, line=constants.count("\n", 0, value.start()) + 1),
        ]
        add(
            fn.name,
            *SOLAAR[fn.name],
            refs,
            "HID++ 2.0",
            {"featureId": int(value[1], 16), "functionId": code >> 4},
        )

    for interface, category, meanings in [
        (
            "IAdjustableDPI",
            "pointer",
            {
                "GetSensorCount": "Query sensor count",
                "GetSensorDPIList": "Query supported sensor DPI values",
                "GetSensorDPI": "Query sensor DPI",
                "SetSensorDPI": "Change sensor DPI",
            },
        ),
        (
            "IFeatureSet",
            "capabilities",
            {
                "GetCount": "Query number of supported features",
                "GetFeatureID": "Look up supported feature by index",
            },
        ),
    ]:
        header, h = document("hidpp", f"src/libhidpp/hidpp20/{interface}.h")
        body, cpp = document("hidpp", f"src/libhidpp/hidpp20/{interface}.cpp")
        feature = re.search(r"constexpr uint16_t ID\s*=\s*(0x\w+);", header)
        for symbol, (function, line) in enum(header, "Function").items():
            invoked = re.search(
                r"(?m)^\s*(?:results\s*=\s*)?call\s*\(\s*" + symbol + r"\s*[,)]", body
            )
            if feature and invoked and symbol in meanings:
                add(
                    symbol,
                    category,
                    meanings[symbol],
                    [
                        dict(h, line=line),
                        dict(cpp, line=body.count("\n", 0, invoked.start()) + 1),
                    ],
                    "HID++ 2.0",
                    {"featureId": int(feature[1], 16), "functionId": function},
                    "medium" if symbol == "SetSensorDPI" else "low",
                )

    implementation, impl_ref = document("openrazer", "driver/razerchromacommon.c")
    header, h = document("openrazer", "driver/razerchromacommon.h")
    for m in re.finditer(
        r"(?m)^struct razer_report (razer_chroma_(?:standard|misc)_(\w+))\([^;{}]*\)\s*\{([^}]+)",
        implementation,
    ):
        symbol, op, body = m.groups()
        declaration = re.search(r"\b" + symbol + r"\s*\(", header)
        if op in RAZER and declaration and "get_razer_report(" in body:
            add(
                symbol,
                *RAZER[op],
                [
                    dict(impl_ref, line=implementation.count("\n", 0, m.start()) + 1),
                    dict(h, line=header.count("\n", 0, declaration.start()) + 1),
                ],
                "Razer Chroma",
            )
