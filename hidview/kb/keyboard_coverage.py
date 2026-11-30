"""Apply source-reviewed request/reply pairs for the keyboard coverage cycle."""

import json
from pathlib import Path


def apply_coverage(kb, candidates, fingerprints):
    data = json.loads(Path(__file__).with_name("keyboard-coverage.json").read_bytes())
    for case in data["cases"]:
        refs = [data["files"][key] for key in case["evidence"]]
        if any(fingerprints.get((r["source"], r["path"])) != r["sha256"] for r in refs):
            continue
        proto, meaning = case["protocol"], case["meaning"]
        rule = next(
            (
                r
                for r in kb["commands"]
                if (r["protocol"], r["meaning"]) == (proto, meaning)
            ),
            None,
        )
        if not case["request"] and (
            rule is None
            or not any(f["id"] == case["reply"]["id"] for f in kb["inputFormats"])
        ):
            continue
        if rule is None:
            if not ({"pattern", "decodedMatch"} & case["request"].keys()):
                continue
            rule = {
                "protocol": proto,
                "meaning": meaning,
                "risk": "low",
                "confidence": "medium",
                "category": "keyboard",
                "vid": None,
                "usagePage": None,
                "reportId": None,
                "direction": "output",
                "requires": {},
                "evidence": refs[0],
            }
            kb["commands"].append(rule)
        for name, value in case["request"].items():
            if name == "requires":
                rule[name].update(value)
            else:
                rule[name] = value
        fmt = case["reply"]
        rule.update(replyFormat=fmt["id"], coverageId=fmt["id"], coverageEvidence=refs)
        if "hostIdentificationHint" in case:
            rule["hostIdentificationHint"] = case["hostIdentificationHint"]
        previous = next((f for f in kb["inputFormats"] if f["id"] == fmt["id"]), None)
        if previous is None:
            kb["inputFormats"].append(dict(fmt, transport=proto, evidence=refs))
        else:
            previous["corroboratingEvidence"] = refs
            previous["requires"].update(case.get("replyConditions", {}))
        for row in candidates:
            if (row["evidence"]["source"], row["symbol"]) == tuple(
                case["candidate"]
            ) and row["reviewStatus"] in {"awaiting-review", "meaning-confirmed"}:
                row.update(
                    reviewStatus="rule-confirmed",
                    reviewId=fmt["id"],
                    reviewReason=meaning,
                )

    for profile in data["profiles"]:
        refs = [data["files"][key] for key in profile["refs"]]
        if all(fingerprints.get((r["source"], r["path"])) == r["sha256"] for r in refs):
            entry = {k: v for k, v in profile.items() if k != "refs"}
            kb["keyboardProfiles"].append(
                dict(
                    entry,
                    evidence=refs[0],
                    uidEvidence=refs[0],
                    usbEvidence={"vid": refs[0], "pid": refs[0]},
                    supportingEvidence=refs[1:],
                )
            )
