"""Reviewed keyboard-only Vial v6 observations for the public raw HID channel."""

REVIEWED = {
    (
        "vial",
        "quantum/vial.h",
    ): "db5ea5a835ba98883302930d1035a9496e6bcbd73373f60fa793cee104c97284",
    (
        "vial",
        "quantum/vial.c",
    ): "713c5a9ba680a3bd39f25fea00cbff66d9506ef8951be33b36aed50b0cc4b52b",
    (
        "vial-client",
        "src/main/python/protocol/constants.py",
    ): "e944a87d6bf508aaefbe0bc29f9d95dfd8ada5fc4bce28d45bf0cd794f9e86f4",
    (
        "vial-client",
        "src/main/python/util.py",
    ): "729fddb4792774cfebc149d303a640f353d585c4cf133c0cec76d1fb5de52336",
    (
        "vial-client",
        "src/main/python/protocol/keyboard_comm.py",
    ): "d71b73a6217c5d12a05ff0cd3c85ea06b8f9df798cfb5f1a783207af4623ecdb",
    (
        "vial-client",
        "src/main/python/protocol/dynamic.py",
    ): "a5f0908a7cd1e531bc276af65b971fe5756d9d636339d28c8ec506be0aab6aa6",
}


def integrate_vial(kb, fingerprints):
    if any(fingerprints.get(key) != digest for key, digest in REVIEWED.items()):
        return
    refs = [{"source": s, "path": p, "sha256": h} for (s, p), h in REVIEWED.items()]
    specs = [
        (
            "identity",
            "Query Vial keyboard identity",
            [254, 0],
            [("protocolVersion", 0, "uint32le"), ("keyboardUid", 4, "uint64le")],
        ),
        (
            "definition-size",
            "Query keyboard definition size",
            [254, 1],
            [("compressedDefinitionBytes", 0, "uint32le")],
        ),
        (
            "encoder",
            "Query encoder key assignments",
            [254, 3],
            [
                ("direction0Keycode", 0, "uint16be"),
                ("direction1Keycode", 2, "uint16be"),
            ],
        ),
        (
            "capacity",
            "Query keyboard dynamic feature capacities",
            [254, 13, 0],
            [
                ("tapDanceSlots", 0, "uint8"),
                ("comboSlots", 1, "uint8"),
                ("keyOverrideSlots", 2, "uint8"),
                ("altRepeatKeySlots", 3, "uint8"),
            ],
        ),
    ]
    for name, meaning, prefix, fields in specs:
        scope = {
            "deviceKind": "keyboard",
            "confirmedVialChannel": True,
            "confirmedProtocolVersion": 6,
            "usage": 0x61,
        }
        pattern = {"offset": 0, "bytes": prefix, "exactPayloadLength": 32}
        if name == "encoder":
            scope["encoderMapEnabled"] = True
            pattern["fields"] = [
                {"name": "layer", "byteOffset": 2, "type": "uint8"},
                {"name": "encoderIndex", "byteOffset": 3, "type": "uint8"},
            ]
        common = {"reportId": 0, "usagePage": 0xFF60}
        fmt = "vial-v6-" + name
        kb["commands"].append(
            {
                **common,
                "vid": None,
                "protocol": "Vial",
                "direction": "output",
                "meaning": meaning,
                "pattern": pattern,
                "category": "keyboard configuration",
                "risk": "low",
                "confidence": "medium",
                "requires": scope,
                "replyFormat": fmt,
                "evidence": refs[1],
                "supportingEvidence": refs[:1]
                + refs[2:4]
                + [refs[5 if name == "capacity" else 4]],
            }
        )
        kb["inputFormats"].append(
            {
                **common,
                "id": fmt,
                "transport": "Vial",
                "direction": "input",
                "requires": {
                    **scope,
                    "matchedQuery": meaning,
                    "sameDeviceAndChannel": True,
                    "singleOutstandingQuery": True,
                },
                "exactPayloadLength": 32,
                "payloadBase": "WebHID data excluding report ID",
                "fields": [
                    {"name": field, "byteOffset": offset, "type": kind}
                    for field, offset, kind in fields
                ],
                "evidence": [refs[1], refs[5 if name == "capacity" else 4]],
            }
        )
