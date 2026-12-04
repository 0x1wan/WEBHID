"""Compile reviewed HID++ observations from pinned keyboard feature implementations."""

import json
from pathlib import Path


def apply_hidpp_reads(kb, candidates, fingerprints):
    catalog = json.loads(
        Path(__file__).with_name("hidpp-read-fields.json").read_bytes()
    )
    links = {}
    for group in catalog["features"]:
        refs = [catalog["files"][key] for key in group["sources"]]
        if not all(
            fingerprints.get((r["source"], r["path"])) == r["sha256"] for r in refs
        ):
            continue
        for op in group["operations"]:
            feature, fn = group["featureId"], op["function"]
            decoded = {"featureId": feature, "functionId": fn}
            ident = f"hidpp-reply-{feature:04x}-{fn}"
            scope = op.get("scope", {})
            rule = next(
                (
                    r
                    for r in kb["commands"]
                    if r["protocol"] == "HID++ 2.0" and r.get("decodedMatch") == decoded
                ),
                None,
            )
            if rule is None:
                rule = {
                    "protocol": "HID++ 2.0",
                    "direction": "output",
                    "vid": None,
                    "reportId": None,
                    "usagePage": None,
                    "decodedMatch": decoded,
                    "meaning": op["meaning"],
                    "category": group["category"],
                    "confidence": "medium",
                    "risk": "low",
                    "requires": {"decodedHidpp20Request": True, **scope},
                    "evidence": refs[0],
                    "supportingEvidence": refs[1:],
                }
                kb["commands"].append(rule)
            rule["replyFormat"] = ident
            if op.get("requestFields"):
                rule["decodedParameterFields"] = op["requestFields"]
            kb["inputFormats"].append(
                {
                    "id": ident,
                    "transport": "HID++ 2.0",
                    "direction": "input",
                    "payloadBase": "decoded successful reply parameters",
                    "minimumBytes": op["minimumBytes"],
                    "requires": {
                        "resolvedFeatureId": feature,
                        "functionId": fn,
                        "matchedQuery": rule["meaning"],
                        "matchedSoftwareId": True,
                        "sameDeviceAndChannel": True,
                        "successfulReply": True,
                        "frameKind": "reply",
                        **scope,
                    },
                    "fields": op["fields"],
                    "evidence": refs,
                    **op.get("constraints", {}),
                }
            )
            for symbol in op.get("candidates", []):
                links.setdefault(symbol, []).append(ident)
    for request in catalog.get("requestOnly", []):
        refs = [catalog["files"][key] for key in request["sources"]]
        if all(fingerprints.get((r["source"], r["path"])) == r["sha256"] for r in refs):
            kb["commands"].append(
                {
                    "protocol": "HID++ 2.0",
                    "direction": "output",
                    "vid": None,
                    "reportId": None,
                    "usagePage": None,
                    "decodedMatch": {
                        key: request[key] for key in ("featureId", "functionId")
                    },
                    "meaning": request["meaning"],
                    "category": request["category"],
                    "risk": request["risk"],
                    "confidence": "medium",
                    "requires": {"decodedHidpp20Request": True},
                    "decodedParameterFields": request["fields"],
                    "replyPolicy": request["replyPolicy"],
                    "evidence": refs[0],
                    "supportingEvidence": refs[1:],
                }
            )
    for c in candidates:
        if (
            c["evidence"]["source"] == "solaar"
            and c["evidence"]["path"] == "lib/logitech_receiver/hidpp20.py"
            and c["reviewStatus"] == "awaiting-review"
            and c["symbol"] in links
        ):
            if c["symbol"] == "get_host_names":
                c["linkedReadFormats"] = links[c["symbol"]]
                c["reviewReason"] = "Read operations verified; helper can also change a host name."
                continue
            c.update(
                reviewStatus="rule-confirmed",
                reviewId=links[c["symbol"]][0],
                linkedReadFormats=links[c["symbol"]],
                reviewReason="Read operations matched to resolved feature functions; helper may also perform other operations.",
            )
