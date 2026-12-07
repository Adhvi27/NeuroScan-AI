"""Download one Medical Segmentation Decathlon task (public, research use)."""

from __future__ import annotations

import argparse
import shutil
import sys
import tarfile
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

    try:
        with urllib.request.urlopen(url, timeout=60) as response, tar_path.open("wb") as output:
            total = int(response.headers.get("Content-Length", "0"))
            downloaded = 0
            last_reported = 0
            while chunk := response.read(4 * 1024 * 1024):
                output.write(chunk)
                downloaded += len(chunk)
                if downloaded == total or downloaded - last_reported >= 100_000_000:
                    total_text = f"{total / 1e9:.2f}" if total else "?"
                    print(f"Downloaded {downloaded / 1e9:.2f}/{total_text} GB", flush=True)
                    last_reported = downloaded
    except Exception:
        tar_path.unlink(missing_ok=True)
        raise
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
        tar_path.unlink(missing_ok=True)
        shutil.rmtree(staging, ignore_errors=True)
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
