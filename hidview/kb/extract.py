"""Passive metadata adapters. Source code is always treated as data."""

import ast
import configparser
import json
import re
from pathlib import PurePosixPath

HEX = r"0[xX][0-9a-fA-F]+"
USB = r"[0-9A-Fa-f]{4}"


def number(value):
    if type(value) is int:
        n = value
    elif isinstance(value, str) and re.fullmatch(r"0[xX][0-9a-fA-F]+|[0-9]+", value):
        n = int(value, 16 if value.lower().startswith("0x") else 10)
    else:
        return None
    return n if 0 <= n <= 65535 else None


def device(vid, pid, name, **fields):
    vid, pid = number(vid), number(pid)
    if vid is not None and pid is not None and (vid, pid) != (0, 0):
        yield (
            "devices",
            dict(
                vid=vid,
                pid=pid,
                name=name,
                collectionHash=None,
                inputFormat=None,
                **({"kind": None, "protocol": None} | fields),
            ),
        )


def qmk_device(obj, path):
    usb = obj.get("usb", {})
    yield from device(
        usb.get("vid"),
        usb.get("pid"),
        obj.get("keyboard_name"),
        keyboard=path,
        kind="keyboard",
        bootloaderFamily=obj.get("bootloader"),
    )


def definitions(t):
    return dict(re.findall(r"(?m)^\s*#\s*define\s+(\w+)\s+(0[xX][\da-fA-F]+)\b", t))


def parse_json(text):
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        import hjson

        try:
            return hjson.loads(text)
        except ValueError:
            import json5

            return json5.loads(text)


def extract(parser, path, data):
    if parser in {"archive", "review", "tool"}:
        return
    try:
        t = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        if parser != "vendors":
            raise
        t = "\n".join(line.decode("utf8", "replace") for line in data.splitlines())
    if parser == "qmkapi":
        for folder, obj in json.loads(t)["keyboards"].items():
            yield from qmk_device(obj, folder)
    elif parser == "qmk" and path.endswith("via.h"):
        m = re.search(r"\bid_get_protocol_version\s*=\s*(0x\w+)", t)
        if m:
            yield (
                "commands",
                {
                    "protocol": "VIA",
                    "vid": None,
                    "usagePage": None,
                    "reportId": None,
                    "direction": "output",
                    "pattern": {"offset": 0, "bytes": [int(m[1], 16)]},
                    "meaning": "get protocol version",
                    "risk": "low",
                    "confidence": "medium",
                },
            )
    elif parser == "qmk" and path.endswith(".hjson"):
        if "/extras/" not in path:
            for keycode, entry in parse_json(t).get("keycodes", {}).items():
                value = number(keycode)
                if isinstance(entry, dict) and value is not None and entry.get("key"):
                    yield (
                        "identifiers",
                        {
                            "symbol": entry["key"],
                            "value": value,
                            "namespace": "QMK keycode",
                        },
                    )
        return
    elif parser in {"qmk", "via", "vial"}:
        obj = parse_json(t)
        if not isinstance(obj, dict):
            return
        if parser == "qmk" or (parser == "vial" and not path.endswith("/vial.json")):
            yield from qmk_device(obj, str(PurePosixPath(path).parent))
        else:
            yield from device(
                obj.get("vendorId"),
                obj.get("productId"),
                obj.get("name"),
                kind="keyboard",
                protocol=parser.upper(),
            )
    elif parser == "vendors":
        for vid, name in re.findall(r"(?m)^([\da-fA-F]{4})  (.+)$", t):
            yield "vendors", {"vid": int(vid, 16), "name": name.strip()}
    elif parser == "ratbag":
        ini = configparser.ConfigParser(interpolation=None)
        ini.read_string(t)
        section = ini["Device"]
        for vid, pid in re.findall(
            rf"\busb:({USB}):({USB})\b", section.get("DeviceMatch", ""), re.IGNORECASE
        ):
            yield from device(
                int(vid, 16),
                int(pid, 16),
                section.get("Name"),
                driver=section.get("Driver"),
                kind=section.get("DeviceType"),
            )
    elif parser == "fwupd":
        for header, body in re.findall(r"(?m)^\[([^\]\n]+)\]([^\[]*)", t):
            m = re.fullmatch(rf"USB\\VID_({USB})&PID_({USB})", header, re.IGNORECASE)
            if m:
                attrs = {
                    k.strip(): v.strip()
                    for k, v in re.findall(r"(?m)^([\w.-]+)\s*=\s*(.*)$", body)
                }
                flags = re.split(r"[,|;\s]+", attrs.get("Flags", ""))
                yield from device(
                    int(m[1], 16),
                    int(m[2], 16),
                    attrs.get("Name"),
                    bootloader=True if "is-bootloader" in flags else None,
                    plugin=attrs.get("Plugin"),
                )
    elif parser == "openrazer":
        for name, vid, pid in re.findall(
            rf"(?m)^\|\s*([^|]+?)\s*\|\s*({USB}):({USB})\s*\|", t
        ):
            yield from device(int(vid, 16), int(pid, 16), name.strip())
    elif parser == "corsair":
        family = ""
        for line in t.splitlines():
            cells = [c.strip() for c in line.strip("|").split("|")]
            if len(cells) < 4:
                continue
            family = cells[0] or family
            if (
                re.fullmatch(USB, cells[3])
                and "supported" in cells[2].lower()
                and "unsupported" not in cells[2].lower()
            ):
                yield from device(
                    0x1B1C, int(cells[3], 16), f"{family} {cells[1]}".strip()
                )
    elif parser == "descriptor":
        m = re.search(rf"USB-0x({USB})_0x({USB})-(.+)\.md$", path)
        if m:
            yield from device(int(m[1], 16), int(m[2], 16), m[3], descriptorSource=path)
    elif parser == "sino":
        pattern = r"const DEVICE_(\w+): DeviceSpec = DeviceSpec\s*\{([^}]+)"
        for name, block in re.findall(pattern, t):
            fields = dict(re.findall(rf"\b(vendor_id|product_id):\s*({HEX})", block))
            yield from device(fields.get("vendor_id"), fields.get("product_id"), name)
    elif parser == "analog":
        for obj, comment in re.findall(
            r"(?m)^\s*filters\.push\(\{([^{}]+)\}\);([^\n]*)", t
        ):
            attrs = dict(
                re.findall(rf"\b(usagePage|vendorId|productId):\s*({HEX}|\d+)\b", obj)
            )
            yield from device(
                attrs.get("vendorId"),
                attrs.get("productId"),
                comment.strip().removeprefix("//").strip() or None,
                usagePage=number(attrs.get("usagePage")),
            )
    elif parser == "wooting":
        for vid, pid in re.findall(rf"add_devices\(({HEX}),\s*({HEX})\)", t):
            yield from device(vid, pid, None, kind="keyboard")
    elif parser == "solaar":
        for call in ast.walk(ast.parse(t)):
            if (
                isinstance(call, ast.Call)
                and isinstance(call.func, ast.Name)
                and call.func.id == "_D"
            ):
                args = {
                    kw.arg: kw.value.value
                    for kw in call.keywords
                    if isinstance(kw.value, ast.Constant)
                }
                name = (
                    call.args[0].value
                    if call.args and isinstance(call.args[0], ast.Constant)
                    else None
                )
                yield from device(
                    0x046D,
                    args.get("usbid"),
                    name,
                    protocolVersion=args.get("protocol"),
                )
    elif parser == "signal":

        def returned(fn):
            m = re.search(
                rf"export\s+function\s+{fn}\s*\(\s*\)\s*\{{\s*return\s+([^;\n}}]+)", t
            )
            return m[1].strip() if m else ""

        pid = returned("ProductId")
        pids = (
            pid.strip("[]").split(",")
            if pid.startswith("[") and pid.endswith("]")
            else [pid]
        )
        for item in pids:
            yield from device(
                returned("VendorId"),
                item.strip(),
                returned("Name").strip("'\x22") or None,
            )
    elif parser == "openrgb":
        literals = definitions(t)
        for name, vid, pid in re.findall(
            r'REGISTER_HID_DETECTOR\w*\(\s*"([^"]+)",\s*\w+,\s*(\w+),\s*(\w+)\s*[,)]', t
        ):
            yield from device(literals.get(vid, vid), literals.get(pid, pid), name)
    elif parser == "constants":
        literals = definitions(t)
        for name, value in literals.items():
            if (
                re.search(r"VENDOR_ID|DEVICE_ID|PRODUCT_ID|_VID\d*$|_PID$", name)
                and number(value) is not None
            ):
                yield "identifiers", {"symbol": name, "value": number(value)}
        for vid, pid in re.findall(r"hid_enumerate\((\w+),\s*(\w+)\)", t):
            yield from device(literals.get(vid), literals.get(pid), pid)
    elif parser == "features":
        for name, value in re.findall(rf"(?m)^\s*`([A-Z_0-9]+)`\s*\|\s*`({HEX})`", t):
            yield (
                "features",
                {"protocol": "HID++", "featureId": int(value, 16), "name": name},
            )
    elif parser == "featuredoc":
        m = re.search(rf"/(0x{USB})-(\w+)\.rst$", path)
        if m:
            yield (
                "features",
                {"protocol": "HID++", "featureId": int(m[1], 16), "name": m[2]},
            )
    else:
        raise ValueError(f"unknown adapter: {parser}")
