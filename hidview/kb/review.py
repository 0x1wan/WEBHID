"""Apply versioned, evidence-bound decisions to passive command candidates."""

import json
from pathlib import Path


def decoded_request_matches(rule, observation):
    """Compare normalized observations only after the decoder resolves the feature."""
    fields = rule.get("decodedMatch")
    return bool(
        fields
        and observation.get("protocol") == rule["protocol"]
        and observation.get("direction") == rule["direction"]
        and observation.get("decodedHidpp20Request") is True
        and all(observation.get(k) == v for k, v in fields.items())
    )


def apply_reviews(kb, candidates, fingerprints, cases=None):
    if cases is None:
        cases = json.loads(Path(__file__).with_name("reviews.json").read_bytes())
    meanings = []
    tasks = []
    rules = kb["commands"]
    for case in cases:
        refs = case["evidence"]
        subjects = {
            (e["source"], e["path"], name) for e in refs for name in case["subjects"]
        }
        linked = [
            c
            for c in candidates
            if (c["evidence"]["source"], c["evidence"]["path"], c["symbol"]) in subjects
        ]
        linked = [
            c
            for c in linked
            if any(
                ref["source"] == c["evidence"]["source"]
                and ref["path"] == c["evidence"]["path"]
                and ("page" not in ref or ref["page"] == c.get("page"))
                for ref in refs
            )
        ]
        if not linked:
            if any(source == refs[0]["source"] for source, _ in fingerprints):
                tasks.append(
                    {
                        "review": case["id"],
                        "reason": "Reviewed symbol absent. Recheck its source and extractor.",
                        "paths": [refs[0]["path"]],
                    }
                )
            continue
        changed = [
            e for e in refs if fingerprints.get((e["source"], e["path"])) != e["sha256"]
        ]
        if changed:
            tasks.append(
                {
                    "review": case["id"],
                    "reason": "Refresh missing or changed source evidence.",
                    "paths": [e["path"] for e in changed],
                }
            )
            for c in linked:
                c["reviewStatus"] = "needs-recheck"
            continue
        meaning = {k: case[k] for k in ("id", "meaning", "evidence")}
        rule = None
        if "existingRule" in case:
            rule = next(
                (
                    r
                    for r in rules
                    if r["meaning"] == case["existingRule"]
                    and r["evidence"] == linked[0]["evidence"]
                ),
                None,
            )
        if "decodedMatch" in case:
            rule = {
                "protocol": "HID++ 2.0",
                "direction": "output",
                "vid": None,
                "reportId": None,
                "usagePage": None,
                "meaning": case["meaning"],
                "risk": case.get("risk", "low"),
                "confidence": "medium",
                "requires": {"decodedHidpp20Request": True},
                "decodedMatch": case["decodedMatch"],
                "evidence": linked[0]["evidence"],
            }
            if "category" in case:
                rule["category"] = case["category"]
                meaning["category"] = case["category"]
            rules.append(rule)
        if rule is not None:
            rule["reviewId"] = case["id"]
        else:
            tasks.append(
                {
                    "review": case["id"],
                    "reason": case.get("missing", "Recheck the compiled rule."),
                    "paths": sorted({e["path"] for e in refs}),
                }
            )
        for c in linked:
            c.update(
                reviewId=case["id"],
                reviewStatus="rule-confirmed" if rule else "meaning-confirmed",
            )
        meanings.append(meaning)
    # Exact source and line link previously compiled rules. Other occurrences stay queued.
    compiled = {
        (r["evidence"]["source"], r["evidence"]["sha256"], r["line"])
        for r in rules
        if "line" in r
    }
    for c in candidates:
        key = (c["evidence"]["source"], c["evidence"]["sha256"], c.get("line"))
        c.setdefault(
            "reviewStatus", "existing-rule" if key in compiled else "awaiting-review"
        )
    kb["commandMeanings"] = meanings
    return tasks
