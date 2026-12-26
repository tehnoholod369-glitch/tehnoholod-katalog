#!/usr/bin/env python3
"""Validate public product URL maps. Read-only; no dependencies."""
import argparse
import collections
import json
from pathlib import Path
import re
import subprocess
import sys


ROOT = Path(__file__).resolve().parent
DATA = "novy-dizayn/data/"
ID_URL = re.compile(r"^(\d+)-[^/]+$")
PRODUCT_ID = re.compile(r"^\d+$")
GROUP = re.compile(r"^[a-z0-9-]+$")


def unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"Duplicate JSON key: {key}")
        result[key] = value
    return result


def read_json(name, ref=None, strict=False):
    if ref is None:
        raw = (ROOT / "data" / name).read_text(encoding="utf-8-sig")
    else:
        raw = subprocess.check_output(["git", "show", f"{ref}:{DATA}{name}"],
                                      cwd=ROOT.parent, text=True, encoding="utf-8")
    return json.loads(raw, object_pairs_hook=unique_pairs if strict else None)


def audit(ref=None):
    errors, warnings = set(), set()
    f = read_json("tproduct-forward.json", ref, True)
    b = read_json("tproduct-map.json", ref, True)
    if not isinstance(f, dict) or not isinstance(b, dict):
        raise ValueError("Both maps must be JSON objects.")

    forward, reverse = {}, {}
    by_id, by_key = collections.defaultdict(list), collections.defaultdict(list)
    for key, url in f.items():
        parts = key.split("|")
        m = ID_URL.fullmatch(url) if isinstance(url, str) else None
        if len(parts) != 2 or not GROUP.fullmatch(parts[0]) or not parts[1] or not m:
            errors.add(f"Malformed forward entry: {key}")
            continue
        forward[key] = (m.group(1), url)
        by_id[m.group(1)].append(key)
    for uid, pair in b.items():
        if (not PRODUCT_ID.fullmatch(uid) or not isinstance(pair, list) or len(pair) != 2
                or not all(isinstance(x, str) and x for x in pair)
                or not GROUP.fullmatch(pair[0])):
            errors.add(f"Malformed reverse entry: {uid}")
            continue
        key = "|".join(pair)
        reverse[uid] = key
        by_key[key].append(uid)
    for uid, keys in by_id.items():
        if len(keys) > 1:
            errors.add(f"Duplicate forward ID: {uid}: {', '.join(sorted(keys))}")
    for key, uids in by_key.items():
        if len(uids) > 1:
            errors.add(f"Duplicate reverse target: {key}: {', '.join(sorted(uids))}")

    cache = {}
    def rows(key):
        group, slug = key.split("|", 1)
        if group not in cache:
            try:
                data = read_json(group + ".json", ref)
                if isinstance(data, dict):
                    data = data.get("items", data.get("products"))
                if not isinstance(data, list):
                    raise ValueError("Expected a product list")
                idx = collections.defaultdict(list)
                for product in data:
                    if isinstance(product, dict):
                        idx[product.get("sl")].append(product)
                cache[group] = idx
            except (OSError, ValueError, subprocess.CalledProcessError):
                errors.add(f"Cannot read product group: {group}")
                cache[group] = {}
        return cache[group].get(slug, [])

    for key, (uid, url) in forward.items():
        if uid not in reverse:
            errors.add(f"Missing reverse entry: {key} -> {uid}")
            continue
        target = reverse[uid]
        src = rows(key)
        dst = rows(target)
        if target != key:
            # Retired category aliases can continue to redirect to the same SKU.
            if not src and len(dst) == 1 and key.split("|", 1)[1] == target.split("|", 1)[1]:
                warnings.add(f"Legacy category alias: {key} -> {target}")
            else:
                errors.add(f"Conflicting reverse entry: {key} -> {uid} -> {target}")
        if len(src) != 1:
            warnings.add(f"Forward source has {len(src)} catalog rows: {key}")
        if len(src) == 1 and src[0].get("tp"):
            tp = str(src[0]["tp"]).split("/tproduct/")[-1]
            if tp != url:
                errors.add(f"Product URL does not match forward map: {key}")
    for uid, key in reverse.items():
        count = len(rows(key))
        if count != 1:
            warnings.add(f"Reverse target has {count} catalog rows: {uid} -> {key}")
        if key in forward and forward[key][0] != uid:
            errors.add(f"Conflicting forward entry: {uid} -> {key}")
    return len(f), len(b), errors, warnings


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline-ref", help="Compare catalog warnings against this Git commit SHA.")
    args = parser.parse_args()
    try:
        n_f, n_b, errors, warnings = audit()
        new = set()
        if args.baseline_ref:
            if not re.fullmatch(r"[0-9a-fA-F]{7,64}", args.baseline_ref):
                raise ValueError("Baseline must be a commit SHA.")
            _, _, _, old_warnings = audit(args.baseline_ref)
            new = warnings - old_warnings
        print(f"Forward: {n_f}; reverse: {n_b}; errors: {len(errors)}; "
              f"catalog warnings: {len(warnings)}; new warnings: {len(new)}")
        for item in sorted(errors):
            print("ERROR:", item)
        for item in sorted(warnings):
            print("NEW WARNING:" if item in new else "WARNING:", item)
        return 1 if errors or new else 0
    except (OSError, ValueError, subprocess.CalledProcessError) as e:
        print(f"ERROR: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
