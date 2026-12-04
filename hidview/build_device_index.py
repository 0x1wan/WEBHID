"""Build the extension's VID/PID candidate index offline from the frozen release."""
import gzip
import hashlib
import json
import re
from pathlib import Path

root = Path(__file__).resolve().parent
release = root / "releases" / "wave-07"
source = gzip.decompress((release / "kb.json.gz").read_bytes())
if hashlib.sha256(source).hexdigest() != json.loads((release / "summary.json").read_bytes())["sha256"]:
    raise ValueError("Unexpected wave-07 KB digest")
kb = json.loads(source)
# Build only from facts attached to the device evidence. Command prerequisites
# describe what must be proved and cannot themselves prove a device fact.
profiles = []
for row in kb["devices"]:
    telemetry = row.get("direction") == "input" and (row.get("facts") or {}).get("inputRole") in ("telemetry","rgb")
    if ((row.get("protocol") != "VIA" and not telemetry) or
            not re.fullmatch("[0-9a-f]{64}", row.get("collectionHash") or "") or
            not all(isinstance(row.get(k), int) for k in ("vid","pid","usagePage","usage","reportId")) or
            not isinstance(row.get("facts"), dict) or not row.get("evidence", {}).get("path")):
        continue
    profile = {k:row[k] for k in ("collectionHash","protocol","usagePage","usage","reportId","facts","evidence")}
    if telemetry:
        profile["direction"] = "input"
    profiles.append({**profile, "vendorId":row["vid"], "productId":row["pid"]})
(root / "extension" / "kb-profiles.json").write_text(
    json.dumps(profiles, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
# A DFU plugin is weaker evidence than an explicit bootloader flag. A QMK
# family on a runtime device does not identify that runtime VID/PID as a loader.
loaders = {}
for row in kb["devices"]:
    if row.get("bootloader") is True:
        label = "KB 부트로더 ID"
    elif row.get("plugin") == "dfu":
        label = "KB DFU 플러그인 ID"
    else:
        continue
    if isinstance(row.get("vid"), int) and isinstance(row.get("pid"), int):
        key = f"{row['vid']}:{row['pid']}"
        if key not in loaders or row.get("bootloader") is True:
            loaders[key] = {"label": label, "source": row["evidence"]["path"]}
(root / "extension" / "loader-ids.js").write_text(
    "// Generated from releases/wave-07 by build_device_index.py\nexport const loaderIds = " +
    json.dumps(loaders, ensure_ascii=False, sort_keys=True, indent=2) + ";\n", encoding="utf-8")
index = {}
for row in kb["devices"]:
    vid, pid = row["vid"], row["pid"]
    if isinstance(vid, int) and isinstance(pid, int) and isinstance(row["name"], str) and row["name"]:
        index.setdefault(f"{vid}:{pid}", set()).add((row["name"], row["evidence"]["source"]))
payload = {key: sorted(names) for key, names in sorted(index.items())}
encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
(root / "extension" / "devices.json.gz").write_bytes(gzip.compress(encoded, mtime=0))

via_devices = sorted({f"{r['vid']}:{r['pid']}" for r in kb["devices"]
                      if r.get("protocol") == "VIA" and isinstance(r["vid"], int) and isinstance(r["pid"], int)})
(root / "extension" / "via-devices.json").write_text(json.dumps(via_devices), encoding="utf-8")

# The collector retains at most three discriminator bytes on the VIA channel.
# Export only rules whose entire pattern and prerequisites the matcher understands.
rules = []
for rule in kb["commands"]:
    pattern = rule.get("pattern", {})
    if (rule["protocol"] != "VIA" or rule["direction"] != "output"
            or set(pattern) - {"bytes", "offset", "fields", "exactPayloadLength"}
            or pattern.get("fields") or pattern.get("offset") != 0
            or not 1 <= len(pattern.get("bytes", [])) <= 3):
        continue
    rules.append({key: rule[key] for key in
                  ("protocol", "meaning", "pattern", "requires", "direction", "reportId",
                   "usagePage", "vid", "risk", "confidence", "evidence", "line")})
(root / "extension" / "via-rules.json").write_text(
    json.dumps(rules, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
