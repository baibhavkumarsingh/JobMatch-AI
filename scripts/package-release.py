#!/usr/bin/env python3
"""
Deterministic Phase 9 packager for JobMatch AI.
Packages `.output/chrome-mv3` -> `release/chrome/jobmatch-ai-chrome.zip`
and `.output/edge-mv3` -> `release/edge/jobmatch-ai-edge.zip`,
using sorted entries, POSIX `/` paths, and fixed ZIP timestamps for bit-for-bit reproducibility,
and writes `release/release-manifest.json`.
"""

import hashlib
import json
import os
import zipfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REPRODUCIBLE_ZIP_DT = (2026, 12, 17, 0, 0, 0)

TARGETS = [
    {
        "browser": "chrome",
        "source_dir": ROOT / ".output" / "chrome-mv3",
        "zip_path": ROOT / "release" / "chrome" / "jobmatch-ai-chrome.zip",
    },
    {
        "browser": "edge",
        "source_dir": ROOT / ".output" / "edge-mv3",
        "zip_path": ROOT / "release" / "edge" / "jobmatch-ai-edge.zip",
    },
]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def build_deterministic_zip(source_dir: Path, zip_path: Path) -> dict:
    if not source_dir.is_dir():
        raise FileNotFoundError(f"Missing production build directory: {source_dir}")

    manifest_file = source_dir / "manifest.json"
    if not manifest_file.is_file():
        raise FileNotFoundError(f"Missing manifest.json inside {source_dir}")

    manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
    zip_path.parent.mkdir(parents=True, exist_ok=True)

    rel_files = sorted(
        p.relative_to(source_dir).as_posix()
        for p in source_dir.rglob("*")
        if p.is_file()
    )

    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for rel in rel_files:
            full = source_dir / rel
            data = full.read_bytes()
            zinfo = zipfile.ZipInfo(filename=rel, date_time=REPRODUCIBLE_ZIP_DT)
            zinfo.compress_type = zipfile.ZIP_DEFLATED
            zinfo.external_attr = 0o644 << 16
            zf.writestr(zinfo, data)

    size_bytes = zip_path.stat().st_size
    return {
        "productName": manifest.get("name"),
        "releaseVersion": manifest.get("version"),
        "versionName": manifest.get("version_name", manifest.get("version")),
        "manifestVersion": manifest.get("manifest_version"),
        "minimumBrowserVersion": manifest.get("minimum_chrome_version"),
        "fileCount": len(rel_files),
        "files": rel_files,
        "packageFilename": zip_path.relative_to(ROOT).as_posix(),
        "packageSizeBytes": size_bytes,
        "sha256": sha256_file(zip_path),
    }


def main() -> None:
    pkg = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    build_date = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    packages = {}
    for target in TARGETS:
        info = build_deterministic_zip(target["source_dir"], target["zip_path"])
        info["targetBrowser"] = (
            "Google Chrome (MV3)" if target["browser"] == "chrome" else "Microsoft Edge (MV3)"
        )
        info["buildCommand"] = (
            "npm.cmd run build" if target["browser"] == "chrome" else "npm.cmd run build:edge"
        )
        info["buildVerificationStatus"] = "PENDING_VERIFICATION"
        packages[target["browser"]] = info
        print(
            f"[Package] {target['browser']}: {info['packageFilename']} "
            f"({info['packageSizeBytes']} bytes, {info['fileCount']} files, sha256={info['sha256']})"
        )

    release_manifest = {
        "productName": "JobMatch AI",
        "releaseVersion": pkg["version"],
        "versionName": packages["chrome"]["versionName"],
        "manifestVersion": 3,
        "minimumSupportedBrowserVersion": packages["chrome"]["minimumBrowserVersion"],
        "buildDateUtc": build_date,
        "reproducibility": {
            "zipTimestampsFixedUtc": "2026-12-17T00:00:00Z",
            "entryOrdering": "sorted-posix",
            "commands": [
                "npm.cmd run build",
                "npm.cmd run build:edge",
                "python scripts/package-release.py",
                "node scripts/verify-release.mjs",
            ],
        },
        "packages": packages,
    }

    out_manifest = ROOT / "release" / "release-manifest.json"
    out_manifest.write_text(json.dumps(release_manifest, indent=2) + "\n", encoding="utf-8")
    print(f"[Manifest] Wrote {out_manifest.relative_to(ROOT).as_posix()}")


if __name__ == "__main__":
    main()
