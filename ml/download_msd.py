"""Download one Medical Segmentation Decathlon task (public, research use)."""

from __future__ import annotations

import argparse
import re
import shutil
import sys
import tarfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ml.msd_registry import MSD_RELEASE_BASE, MSD_TASKS


def download_task(task_id: str, out_root: Path) -> Path:
    if task_id not in MSD_TASKS:
        raise SystemExit(f"Unknown task {task_id}. Choose from: {', '.join(MSD_TASKS)}")

    out_root.mkdir(parents=True, exist_ok=True)
    dest_dir = out_root / task_id
    if (dest_dir / "imagesTr").exists() and (dest_dir / "labelsTr").exists():
        print(f"Already present: {dest_dir}")
        return dest_dir

    url = f"{MSD_RELEASE_BASE}/{task_id}.tar"
    tar_path = out_root / f"{task_id}.tar"
    staging = out_root / f".{task_id}.extracting"
    print(f"Downloading {url} (large public dataset)…", flush=True)

    total = 0
    stalled_attempts = 0
    try:
        while not total or tar_path.stat().st_size < total:
            existing_size = tar_path.stat().st_size if tar_path.exists() else 0
            request = urllib.request.Request(
                url,
                headers={"Range": f"bytes={existing_size}-"} if existing_size else {},
            )
            try:
                response = urllib.request.urlopen(request, timeout=60)
            except urllib.error.HTTPError as exc:
                if not existing_size or exc.code != 416:
                    raise
                tar_path.unlink(missing_ok=True)
                total = 0
                continue
            except (urllib.error.URLError, TimeoutError, OSError) as exc:
                stalled_attempts += 1
                if stalled_attempts >= 8:
                    raise IOError(
                        f"MSD download could not reconnect at byte {existing_size}; "
                        "partial archive retained for resume."
                    ) from exc
                delay = min(stalled_attempts * 3, 15)
                print(
                    f"Temporary connection failure at {existing_size / 1e9:.2f} GB; "
                    f"retrying in {delay}s ({stalled_attempts}/8).",
                    flush=True,
                )
                time.sleep(delay)
                continue

            before = existing_size
            with response:
                partial = existing_size > 0 and getattr(response, "status", 200) == 206
                content_range = response.headers.get("Content-Range", "")
                range_match = re.fullmatch(r"bytes\s+(\d+)-(\d+)/(\d+|\*)", content_range)
                if partial and range_match:
                    range_start, range_end = int(range_match.group(1)), int(range_match.group(2))
                    if range_start != existing_size:
                        raise IOError(f"Server resumed at byte {range_start}, expected {existing_size}")
                    if range_match.group(3) != "*":
                        response_total = int(range_match.group(3))
                        if total and response_total != total:
                            raise IOError(f"Dataset size changed from {total} to {response_total} bytes")
                        total = response_total
                else:
                    if existing_size and not partial:
                        print("Server does not support range resume; restarting this archive transfer.", flush=True)
                    existing_size = 0
                    range_end = -1
                    tar_length = int(response.headers.get("Content-Length", "0"))
                    if tar_length:
                        total = tar_length

                mode = "ab" if partial else "wb"
                downloaded = existing_size
                if partial and range_match:
                    print(f"Resuming at {downloaded / 1e9:.2f} GB", flush=True)
                with tar_path.open(mode) as output:
                    last_reported = downloaded
                    while chunk := response.read(4 * 1024 * 1024):
                        output.write(chunk)
                        downloaded += len(chunk)
                        if downloaded - last_reported >= 100_000_000:
                            total_text = f"{total / 1e9:.2f}" if total else "?"
                            print(f"Downloaded {downloaded / 1e9:.2f}/{total_text} GB", flush=True)
                            last_reported = downloaded
                    output.flush()
            if total and tar_path.stat().st_size >= total:
                break
            after = tar_path.stat().st_size if tar_path.exists() else 0
            if after > before:
                stalled_attempts = 0
                print(f"Transfer segment ended at {after / 1e9:.2f} GB; resuming…", flush=True)
                continue
            stalled_attempts += 1
            if stalled_attempts >= 8:
                raise IOError(f"MSD download stalled at {after} bytes; partial archive retained for resume")
            time.sleep(min(stalled_attempts * 2, 10))
    except Exception:
        print(f"Download stopped; keeping partial archive for resume: {tar_path}", flush=True)
        raise
    if total and tar_path.stat().st_size != total:
        raise IOError(
            f"Incomplete dataset archive: received {tar_path.stat().st_size} of {total} bytes; "
            "the partial file is retained for a later resume."
        )
    print("Extracting and validating archive…", flush=True)
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir(parents=True)
    try:
        with tarfile.open(tar_path, "r:*") as archive:
            members = archive.getmembers()
            for member in members:
                member_path = Path(member.name)
                if member_path.is_absolute() or ".." in member_path.parts or member.issym() or member.islnk():
                    raise RuntimeError(f"Unsafe path in dataset archive: {member.name}")
            archive.extractall(path=staging, members=members, filter="data")
        extracted = staging / task_id
        if not (extracted / "imagesTr").is_dir() or not (extracted / "labelsTr").is_dir():
            raise RuntimeError(f"Archive did not contain the expected {task_id}/imagesTr and labelsTr folders")
        image_count = sum(
            path.stat().st_size > 1024 and not path.name.startswith("._")
            for path in (extracted / "imagesTr").glob("*.nii*")
        )
        label_count = sum(
            path.stat().st_size > 1024 and not path.name.startswith("._")
            for path in (extracted / "labelsTr").glob("*.nii*")
        )
        if image_count < 2 or label_count < 2:
            raise RuntimeError(f"Downloaded archive is incomplete ({image_count} images, {label_count} labels)")
        if dest_dir.exists():
            shutil.rmtree(dest_dir)
        shutil.move(str(extracted), str(dest_dir))
    finally:
        shutil.rmtree(staging, ignore_errors=True)
    tar_path.unlink(missing_ok=True)
    print(f"Ready: {dest_dir}")
    return dest_dir


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Download one MSD task for organ-specific clinical model training."
    )
    parser.add_argument("--task", default="Task03_Liver", choices=list(MSD_TASKS.keys()))
    parser.add_argument("--out", type=Path, default=Path("backend/data/msd_real"))
    args = parser.parse_args()
    download_task(args.task, args.out)


if __name__ == "__main__":
    main()
