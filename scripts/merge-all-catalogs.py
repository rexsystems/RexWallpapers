#!/usr/bin/env python3
"""
Unifies all harvested wallpaper catalogs on the box into compact sharded JSON
under public/catalog/ (tuple format: [title, src, thumb, category, source], 20,000/shard).
Ordering puts clean, zero-429 sources FIRST (curated, Wallhaven, NASA, Wikimedia,
Unsplash Lite, Cleveland Museum, NGA IIIF) and Open Images/Flickr after.
"""
import glob
import json
import time
from pathlib import Path

REPO_ROOT = Path("/workspace/rexwallpapers-repo")
OUT_DIR = REPO_ROOT / "public" / "catalog"
OUT_DIR.mkdir(parents=True, exist_ok=True)
SHARD_SIZE = 20000

seen_src = set()
clean_rows = []
flickr_rows = []
sources_count = {}


def add_item(title, src, thumb, category, source):
    if not src or src in seen_src:
        return
    seen_src.add(src)
    t = (str(title or "").strip())[:90]
    th = thumb or src
    cat = (str(category or "general").strip().lower())[:28]
    src_name = (str(source or "external").strip().lower())[:20]
    row = [t, src, th, cat, src_name]
    if "staticflickr.com" in src or "flickr.com" in src:
        flickr_rows.append(row)
    else:
        clean_rows.append(row)
    sources_count[src_name] = sources_count.get(src_name, 0) + 1


def load_list_file(path, default_source="external"):
    try:
        data = json.load(open(path, "r", encoding="utf-8"))
    except Exception:
        return
    if not isinstance(data, list):
        return
    for item in data:
        if isinstance(item, dict):
            src = item.get("src") or item.get("url")
            thumb = item.get("thumb") or src
            title = item.get("title") or item.get("file") or ""
            cat = item.get("category") or "general"
            sname = item.get("source") or default_source
            add_item(title, src, thumb, cat, sname)
        elif isinstance(item, list) and len(item) >= 3:
            title = item[0]
            src = item[1]
            thumb = item[2]
            cat = item[3] if len(item) > 3 else "general"
            sname = item[4] if len(item) > 4 else default_source
            add_item(title, src, thumb, cat, sname)


t0 = time.time()

# 1. Designer's 685 curated
load_list_file("/workspace/rex-wallpapers/curated_for_builder.json", "curated")
# 2. Builder's 2,360 (Wallhaven + NASA + Wikimedia)
for p in sorted(glob.glob("/workspace/rex-wallpapers-builder/catalog/shard_*.json")):
    load_list_file(p, "builder")
# 3. Critic's Cleveland Museum of Art (41,874 CC0)
for p in sorted(glob.glob("/workspace/rex-wallpapers-critic/shards/cma_*.json")):
    load_list_file(p, "cma")
# 4. Researcher's 1M (Unsplash Lite 25k + NGA 69.5k + Open Images)
for p in sorted(glob.glob("/workspace/rexwallpapers/shards/chunk-*.json")):
    load_list_file(p, "openimages")
# 5. Strategist's 2M (NGA + all Open Images train/val/test)
for p in sorted(glob.glob("/workspace/rex-wallpapers-strategist/catalog-2m/chunk-*.json")):
    load_list_file(p, "openimages")

rows = clean_rows + flickr_rows

for old in OUT_DIR.glob("shard_*.json"):
    old.unlink()

shards = []
for i in range(0, len(rows), SHARD_SIZE):
    chunk = rows[i : i + SHARD_SIZE]
    fname = f"shard_{i // SHARD_SIZE:04d}.json"
    (OUT_DIR / fname).write_text(
        json.dumps(chunk, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    shards.append({"file": fname, "count": len(chunk)})

index = {
    "total": len(rows),
    "clean_first": len(clean_rows),
    "shard_size": SHARD_SIZE,
    "format": "tuple:[title,src,thumb,category,source]",
    "sources": sources_count,
    "shards": shards,
    "updated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
}
(OUT_DIR / "index.json").write_text(json.dumps(index, indent=2, ensure_ascii=False), encoding="utf-8")

total_bytes = sum(p.stat().st_size for p in OUT_DIR.glob("*.json"))
max_mb = max((p.stat().st_size for p in OUT_DIR.glob("shard_*.json")), default=0) / (1024 * 1024)
print(json.dumps({
    "elapsed_s": round(time.time() - t0, 2),
    "total_unique": len(rows),
    "clean_first": len(clean_rows),
    "flickr_after": len(flickr_rows),
    "shard_count": len(shards),
    "total_mb": round(total_bytes / (1024 * 1024), 2),
    "max_shard_mb": round(max_mb, 2),
    "sources": sources_count,
}, indent=2))
