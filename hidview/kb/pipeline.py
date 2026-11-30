"""Snapshot public sources and build the offline HIDVIEW device catalog."""

import argparse
import base64
import hashlib
import io
import json
import re
import subprocess
import sys
import tempfile
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from fnmatch import fnmatchcase
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote, urljoin
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache"
BUILD = ROOT / "build"
MAX_BYTES = 64 * 1024 * 1024


def atomic(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        f.write(data)
    try:
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def dump(value):
    return json.dumps(
        value, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    ).encode()


def catalog():
    rows = {}
    for line in (ROOT / "kb/sources.txt").read_text("utf-8-sig").splitlines():
        if line and not line.startswith("#"):
            name, url, paths, parser = line.split("|")
            rows[name] = (url, paths.split(), parser)
    return rows


def download(url):
    for attempt in range(4):
        try:
            req = Request(url, headers={"User-Agent": "HIDVIEW-research/1.0"})
            with urlopen(req, timeout=60) as response:
                data = response.read(MAX_BYTES + 1)
            if len(data) > MAX_BYTES:
                raise ValueError(f"file exceeds limit: {url}")
            return data
        except (OSError, HTTPError) as exc:
            if isinstance(exc, HTTPError) and exc.code not in (
                408,
                429,
                500,
                502,
                503,
                504,
            ):
                raise
            if attempt == 3:
                raise
            time.sleep(2**attempt)


def git(*args):
    return subprocess.run(
        ["git", *map(str, args)],
        check=True,
        stdout=subprocess.PIPE,
        stdin=subprocess.DEVNULL,
        timeout=360,
    ).stdout


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.files = set()

    def handle_starttag(self, tag, attrs):
        href = dict(attrs).get("href", "")
        if tag == "a" and re.fullmatch(r"[\w.-]+\.(?:pdf|txt)", href, re.IGNORECASE):
            self.files.add(href)


def git_blobs(repo, entries):
    """Fetch selected blobs in packs, then read a batch with one Git process."""
    for start in range(0, len(entries), 80):
        chunk = entries[start : start + 80]
        ids = "".join(oid + "\n" for _, oid in chunk).encode()
        cmd = ["git", "-C", str(repo)]
        check = subprocess.run(
            cmd + ["--no-lazy-fetch", "cat-file", "--batch-check"],
            input=ids,
            capture_output=True,
            check=True,
        )
        missing = [
            line.split()[0]
            for line in check.stdout.splitlines()
            if line.endswith(b" missing")
        ]
        if missing:
            subprocess.run(
                cmd
                + [
                    "-c",
                    "fetch.negotiationAlgorithm=noop",
                    "fetch",
                    "--quiet",
                    "--no-tags",
                    "--no-write-fetch-head",
                    "--no-recurse-submodules",
                    "origin",
                    "--stdin",
                ],
                input=b"\n".join(missing) + b"\n",
                check=True,
                timeout=360,
            )
        result = subprocess.run(
            cmd + ["cat-file", "--batch"], input=ids, capture_output=True, check=True
        )
        stream = io.BytesIO(result.stdout)
        for path, oid in chunk:
            ident, kind, length = stream.readline().split()
            if ident.decode() != oid or kind != b"blob" or int(length) > MAX_BYTES:
                raise ValueError(f"unexpected blob for {path}")
            data = stream.read(int(length))
            if len(data) != int(length) or stream.read(1) != b"\n":
                raise ValueError(f"short blob for {path}")
            yield path, data


def snapshot(name, source, limit, refresh):
    location, patterns, parser = source
    manifest = CACHE / "sources" / (name + ".json")
    previous = json.loads(manifest.read_bytes()) if manifest.exists() else {}
    cached = {r["path"]: r for r in previous.get("files", [])}
    blob_ids = {}
    if not patterns:
        url = location
        listing = None
        if parser == "archive" and previous.get("complete") and not refresh:
            paths = [r["path"] for r in previous["files"]]
            listing = b""
        elif parser == "archive":
            listing = download(url)
            links = Links()
            links.feed(listing.decode())
            paths = sorted(links.files)
        else:
            paths = [url.split("/")[-1]]
        revision = None

        def read(path):
            return download(urljoin(url, quote(path)) if listing is not None else url)
    else:
        url = location if "://" in location else f"https://github.com/{location}.git"
        revision = previous.get("revision") if not refresh else None
        locks = ROOT / "kb/revisions.json"
        if not revision and not refresh and locks.exists():
            revision = json.loads(locks.read_bytes()).get(name)
        if not revision:
            if "://" not in location:
                revision = json.loads(
                    download(
                        f"https://api.github.com/repos/{location}/commits?per_page=1"
                    )
                )[0]["sha"]
            else:
                revision = (
                    git("ls-remote", "--exit-code", url, "HEAD").decode().split()[0]
                )
        repo = CACHE / "repos" / name
        wildcard = any("*" in p for p in patterns)
        fixed_github = not wildcard and url.startswith("https://github.com/")
        if fixed_github:
            paths = patterns

            def read(path):
                api = f"https://api.github.com/repos/{location}/contents/{quote(path)}?ref={revision}"
                if name == "linux-hid":
                    return base64.b64decode(json.loads(download(api))["content"])
                return download(
                    f"https://raw.githubusercontent.com/{location}/{revision}/{quote(path)}"
                )
        else:
            if not repo.exists():
                repo.parent.mkdir(parents=True, exist_ok=True)
                git("init", "--quiet", "--bare", repo)
                git("-C", repo, "remote", "add", "origin", url)
            if (
                not (repo / "hidview-revision").exists()
                or (repo / "hidview-revision").read_text() != revision
            ):
                git(
                    "-C",
                    repo,
                    "fetch",
                    "--quiet",
                    "--depth=1",
                    "--filter=blob:none",
                    "origin",
                    revision,
                )
                atomic(repo / "hidview-revision", revision.encode())
            git("-C", repo, "update-ref", "refs/hidview/snapshot", revision)
            tree = git("-C", repo, "ls-tree", "-rz", revision).decode().split("\0")
            paths = []
            upstream = {}
            for entry in filter(None, tree):
                meta, path = entry.split("\t", 1)
                if not meta.startswith("100"):
                    continue
                upstream[path] = meta.split()[2]
                if any(fnmatchcase(path, p) for p in patterns):
                    paths.append(path)
                    blob_ids[path] = upstream[path]
            if name == "vial":
                from vial_profiles import target_paths

                selected = set(
                    json.loads((ROOT / "kb/vial-profile-targets.json").read_bytes())
                )
                boards = [
                    p.split("/keymaps/vial/")[0]
                    for p in paths
                    if p.endswith("/keymaps/vial/vial.json")
                    and p.split("/keymaps/vial/")[0] in selected
                ]
                for p in target_paths(boards, upstream):
                    paths.append(p)
                    blob_ids[p] = upstream[p]
            if parser == "vial":
                for definition in paths.copy():
                    if "/keymaps/" not in definition:
                        continue
                    board = definition.split("/keymaps/")[0]
                    for filename in ("keyboard.json", "info.json"):
                        metadata = f"{board}/{filename}"
                        if metadata in upstream:
                            paths.append(metadata)
                            blob_ids[metadata] = upstream[metadata]
    paths = sorted(set(paths))
    if not paths:
        raise ValueError("no matching upstream files")

    def reusable(path):
        old = cached.get(path)
        if (
            old
            and not refresh
            and previous.get("revision") == revision
            and (CACHE / "raw" / old["sha256"]).exists()
        ):
            return old
        return None

    def record(path, data):
        digest = hashlib.sha256(data).hexdigest()
        dest = CACHE / "raw" / digest
        if not dest.exists():
            atomic(dest, data)
        return {"path": path, "sha256": digest, "bytes": len(data)}

    selected = paths[:limit] if limit else paths
    records = {path: reusable(path) for path in selected}
    needed = [path for path in selected if records[path] is None]
    if blob_ids:
        for path, data in git_blobs(repo, [(p, blob_ids[p]) for p in needed]):
            records[path] = record(path, data)
    else:
        with ThreadPoolExecutor(4) as pool:
            records.update(zip(needed, pool.map(lambda p: record(p, read(p)), needed)))
    files = [records[path] for path in selected]
    result = {
        "source": name,
        "url": url,
        "revision": revision,
        "parser": parser,
        "available": len(paths),
        "complete": len(files) == len(paths),
        "files": files,
    }
    atomic(manifest, dump(result))
    print(f"{name}: {len(files)}/{len(paths)}", flush=True)


def build(names):
    from batch import compile_batch
    from candidate_cycle import review_candidates
    from command_layer import records, role
    from crawl_wave import integrate
    from extract import extract
    from hidpp_reads import apply_hidpp_reads
    from iterate import integrate_battery, integrate_rates
    from keyboard_coverage import apply_coverage
    from matrix_agreements import collect_matrix_agreements
    from offline_analysis import (
        analyze,
        group_remaining,
        link_feature_notes,
        locate_support,
    )
    from review import apply_reviews
    from vial_keyboard import integrate_vial
    from vial_profiles import integrate_profiles

    kb = {
        "schemaVersion": 2,
        "sources": [],
        "devices": [],
        "vendors": [],
        "identifiers": [],
        "features": [],
        "commands": [],
        "inputFormats": [],
    }
    fingerprints = {}
    command_candidates = []
    queue = []
    coverage = {}
    for name in names:
        manifest = json.loads((CACHE / "sources" / (name + ".json")).read_bytes())
        source = {k: v for k, v in manifest.items() if k != "files"}
        source["snapshotHash"] = hashlib.sha256(dump(manifest["files"])).hexdigest()
        kb["sources"].append(source)
        counts = Counter(
            files=len(manifest["files"]),
            discovered=manifest["available"],
            devices=0,
            candidates=0,
            parseIssues=0,
            commandSourceFiles=0,
            commandCandidates=0,
            commands=0,
        )
        coverage[name] = counts
        dispatch = ""
        dispatch_evidence = None
        if name == "qmk":
            for f in manifest["files"]:
                if f["path"] == "quantum/via.c":
                    dispatch = (CACHE / "raw" / f["sha256"]).read_text("utf8")
                    dispatch_evidence = {
                        "path": f["path"],
                        "sha256": f["sha256"],
                        "source": name,
                    }
        for record in manifest["files"]:
            evidence = {
                "source": name,
                "path": record["path"],
                "sha256": record["sha256"],
            }
            fingerprints[name, record["path"]] = record["sha256"]
            data = (CACHE / "raw" / record["sha256"]).read_bytes()
            if hashlib.sha256(data).hexdigest() != record["sha256"]:
                raise ValueError(f"corrupt snapshot: {record}")
            issue = None
            try:
                rows = list(extract(manifest["parser"], record["path"], data))
                counts["commandSourceFiles"] += int(role(name, record["path"]))
                rows.extend(records(name, record["path"], data, dispatch))
            except (ValueError, SyntaxError, UnicodeError) as exc:
                rows = []
                issue = f"{type(exc).__name__}: {str(exc)[:240]}"
            for table, row in rows:
                if table == "commandCandidates":
                    command_candidates.append(dict(row, evidence=evidence))
                else:
                    if name == "qmk" and table == "commands":
                        row["dispatchEvidence"] = dispatch_evidence
                    kb[table].append(dict(row, evidence=evidence))
                counts[table] += 1
            structured = manifest["parser"] in {
                "qmkapi",
                "vendors",
                "via",
                "vial",
                "ratbag",
                "fwupd",
                "qmk",
            }
            if (
                structured
                and rows
                and record["path"].endswith(
                    (".json", ".device", ".quirk", "usb.ids", "/all")
                )
            ):
                continue
            if manifest["parser"] in {"qmkapi", "vendors"} and rows:
                continue
            counts["candidates"] += 1
            counts["parseIssues"] += int(issue is not None)
            queue.append(
                dict(
                    evidence,
                    extractionConfidence="low",
                    revision=manifest["revision"],
                    sourceUrl=manifest["url"],
                    rawFile=".cache/raw/" + record["sha256"],
                    bytes=len(data),
                    extractedRecords=len(rows),
                    parseIssue=issue,
                    adapter=manifest["parser"],
                )
            )
    followups = apply_reviews(kb, command_candidates, fingerprints)
    compile_batch(kb, command_candidates, fingerprints, CACHE / "raw")
    analyze(kb, command_candidates, fingerprints, CACHE / "raw")
    integrate(kb, fingerprints, CACHE / "raw")
    integrate_rates(kb, fingerprints, CACHE / "raw")
    integrate_battery(kb, fingerprints)
    integrate_vial(kb, fingerprints)
    integrate_profiles(kb, fingerprints, CACHE / "raw")
    promoted = {
        row[key]["path"]: row["keyboard"]
        for row in kb["keyboardProfiles"]
        for key in ("evidence", "uidEvidence")
    }
    for item in queue:
        if item["source"] == "vial" and item["path"] in promoted:
            item["registeredKeyboardProfile"] = promoted[item["path"]]
    # Parent definitions and USB IDs can be joined only after all files are available.
    resolved = {
        e["sha256"]
        for d in kb["devices"]
        for e in [d["evidence"], *d.get("fieldEvidence", {}).values()]
        if e["source"] == "keychron-firmware"
    }
    for item in queue:
        if item["source"] == "keychron-firmware" and item["sha256"] in resolved:
            coverage[item["source"]]["candidates"] -= 1
    queue = [
        item
        for item in queue
        if not (item["source"] == "keychron-firmware" and item["sha256"] in resolved)
    ]
    link_feature_notes(kb, command_candidates)
    rounds = review_candidates(kb, command_candidates, fingerprints, CACHE / "raw")
    apply_coverage(kb, command_candidates, fingerprints)
    apply_hidpp_reads(kb, command_candidates, fingerprints)
    matrix_audit = collect_matrix_agreements(kb, fingerprints, CACHE / "raw")
    remaining = group_remaining(command_candidates)
    locate_support(remaining, queue, CACHE / "raw")
    for source, counts in coverage.items():
        counts["keyboardProfiles"] = sum(
            p["evidence"]["source"] == source for p in kb["keyboardProfiles"]
        )
        counts["devices"] = sum(
            d["evidence"]["source"] == source for d in kb["devices"]
        )
        counts["commands"] = sum(
            r["evidence"]["source"] == source for r in kb["commands"]
        )
    candidates = b"".join(dump(row) + b"\n" for row in queue)
    command_bytes = b"".join(dump(row) + b"\n" for row in command_candidates)
    kb["kbVersion"] = hashlib.sha256(
        dump(kb) + candidates + command_bytes + dump(followups) + dump(remaining)
    ).hexdigest()
    # Immutable paired outputs; current.json is published only after both succeed.
    folder = BUILD / kb["kbVersion"]
    atomic(folder / "kb.json", dump(kb))
    atomic(folder / "candidates.jsonl", candidates)
    atomic(folder / "command-candidates.jsonl", command_bytes)
    atomic(folder / "followups.json", dump(followups))
    atomic(folder / "pending-groups.json", dump(remaining))
    atomic(folder / "coverage.json", dump(coverage))
    atomic(folder / "matrix-review.json", dump(matrix_audit))
    atomic(folder / "candidate-rounds.json", dump(rounds))
    atomic(BUILD / "current.json", dump({"version": kb["kbVersion"]}))
    print(
        f"{folder}: {len(kb['devices'])} device records, {len(queue)} candidate files"
    )


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("action", choices=["list", "collect", "build"])
    cli.add_argument("sources", nargs="*")
    cli.add_argument("--limit", type=int, help="sample this many files per source")
    cli.add_argument(
        "--refresh", action="store_true", help="resolve new upstream revisions"
    )
    args = cli.parse_args()
    sources = catalog()
    names = sorted(set(args.sources or sources))
    if set(names) - sources.keys() or (args.limit is not None and args.limit < 1):
        cli.error("unknown source or invalid sample size")
    if args.action == "list":
        print("\n".join(names))
    elif args.action == "build":
        build(names)
    else:
        failures = []
        for name in names:
            try:
                snapshot(name, sources[name], args.limit, args.refresh)
            except (OSError, ValueError, KeyError, subprocess.SubprocessError) as exc:
                failures.append(name)
                print(f"{name}: {exc}", file=sys.stderr, flush=True)
        return bool(failures)


if __name__ == "__main__":
    sys.exit(main())
