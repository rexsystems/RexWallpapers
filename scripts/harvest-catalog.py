#!/usr/bin/env python3
"""
Multi-source free wallpaper catalog harvester for RexWallpapers.
Writes sharded JSON files under public/catalog/ (5,000 items/shard) + public/catalog/index.json
so the site scales cleanly to 1,000,000+ wallpapers within GitHub & Cloudflare Pages limits.
"""
import argparse
import concurrent.futures
import json
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = REPO_ROOT / "public" / "catalog"
OUT_DIR.mkdir(parents=True, exist_ok=True)
SHARD_SIZE = 5000
HEADERS = {"User-Agent": "RexWallpapersHarvester/1.0 (https://github.com/rexsystems/RexWallpapers)"}


def fetch_json(url, timeout=20):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def normalize_entry(raw):
    # Convert either old builder format or native format into App.vue-compatible compact entry
    wid = str(raw.get("id") or raw.get("file"))
    src = raw.get("src") or raw.get("url")
    thumb = raw.get("thumb") or src
    if not src:
        return None
    ext = ".jpg"
    lower = src.lower().split("?")[0]
    if lower.endswith(".png"):
        ext = ".png"
    elif lower.endswith(".webp"):
        ext = ".webp"
    safe_file = wid.replace(":", "-").replace("/", "-") + ext
    return {
        "id": wid,
        "file": raw.get("file") or safe_file,
        "src": src,
        "thumb": thumb,
        "title": (raw.get("title") or wid)[:140],
        "category": raw.get("category") or "general",
        "source": raw.get("source") or "external",
        "ai": False,
    }


def harvest_cleveland(items, max_items=20000):
    batch_size = 200
    skips = list(range(0, max_items, batch_size))

    def fetch_batch(skip):
        url = f"https://openaccess-api.clevelandart.org/api/artworks/?has_image=1&cc0=1&fields=id,title,department,images&limit={batch_size}&skip={skip}"
        try:
            return fetch_json(url, timeout=25).get("data", [])
        except Exception as e:
            print(f"[cleveland] skip={skip} err: {e}", file=sys.stderr)
            return []

    added = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
        for rows in ex.map(fetch_batch, skips):
            for w in rows:
                imgs = w.get("images") or {}
                web_url = (imgs.get("web") or {}).get("url")
                print_url = (imgs.get("print") or {}).get("url")
                src = print_url or web_url
                thumb = web_url or print_url
                if not src:
                    continue
                wid = f"cleveland:{w['id']}"
                if wid in items:
                    continue
                entry = normalize_entry({
                    "id": wid,
                    "source": "cleveland",
                    "title": w.get("title") or f"Artwork {w['id']}",
                    "src": src,
                    "thumb": thumb,
                    "category": (w.get("department") or "art").lower()[:40],
                })
                if entry:
                    items[wid] = entry
                    added += 1
    return added


def load_existing_into(items, directory):
    loaded = 0
    d = Path(directory)
    if not d.exists():
        return 0
    for p in sorted(d.glob("shard_*.json")):
        try:
            for row in json.loads(p.read_text(encoding="utf-8")):
                entry = normalize_entry(row)
                if entry and entry["id"] not in items:
                    items[entry["id"]] = entry
                    loaded += 1
        except Exception as e:
            print(f"[load] {p} err: {e}", file=sys.stderr)
    return loaded


def save_sharded(items):
    # Clean old shards first
    for old in OUT_DIR.glob("shard_*.json"):
        old.unlink()
    all_rows = list(items.values())
    shards = []
    sources = {}
    for row in all_rows:
        src = row.get("source", "external")
        sources[src] = sources.get(src, 0) + 1
    for i in range(0, len(all_rows), SHARD_SIZE):
        chunk = all_rows[i : i + SHARD_SIZE]
        shard_name = f"shard_{i // SHARD_SIZE:04d}.json"
        (OUT_DIR / shard_name).write_text(
            json.dumps(chunk, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        shards.append({"file": shard_name, "count": len(chunk)})
    index = {
        "total": len(all_rows),
        "shard_size": SHARD_SIZE,
        "sources": sources,
        "shards": shards,
        "updated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    (OUT_DIR / "index.json").write_text(json.dumps(index, indent=2, ensure_ascii=False), encoding="utf-8")
    return index


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cleveland", type=int, default=20000)
    args = ap.parse_args()

    items = {}
    load_existing_into(items, OUT_DIR)
    load_existing_into(items, "/workspace/rex-wallpapers-builder/catalog")
    c_added = harvest_cleveland(items, max_items=args.cleveland)
    idx = save_sharded(items)
    print(json.dumps({"cleveland_added": c_added, "index": idx}, indent=2))


if __name__ == "__main__":
    main()
