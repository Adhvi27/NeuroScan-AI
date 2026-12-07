"""Download and train task-specific models for the real MSD datasets."""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ml.msd_registry import MSD_TASKS, MSD_MODELS
from ml.model_registry import profile_from_msd, single_channel_variant


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--epochs", type=int, default=50)
    parser.add_argument("--tasks", nargs="*", default=list(MSD_TASKS.keys()))
    parser.add_argument("--data", type=Path, default=Path("backend/data/msd_real"))
    parser.add_argument("--out", type=Path, default=Path("ml/checkpoints"))
    parser.add_argument("--roi-size", type=int, default=64)
    parser.add_argument("--download", action="store_true", help="Download any missing official MSD task archives")
    args = parser.parse_args()
    unknown = sorted(set(args.tasks) - set(MSD_TASKS))
    if unknown:
        raise SystemExit(f"Unknown task(s): {', '.join(unknown)}")

    if args.download:
        for task in args.tasks:
            rc = subprocess.call([
                sys.executable, "ml/download_msd.py", "--task", task, "--out", str(args.data)
            ])
            if rc:
                raise SystemExit(rc)

    backup = args.out / f"pre_real_msd_{datetime.now().strftime('%Y%m%d_%H%M%S')}"
    profiles = [profile_from_msd(MSD_MODELS[t]) for t in args.tasks]
    profiles += [single_channel_variant(profile) for profile in profiles if profile.in_channels > 1]
    checkpoint_files = [args.out / profile.checkpoint_name for profile in profiles]
    metadata_files = [args.out / f"checkpoint_meta_{profile.model_id}.json" for profile in profiles]
    history_files = [args.out / f"training_history_{profile.model_id}.json" for profile in profiles]
    existing = [path for path in checkpoint_files + metadata_files + history_files if path.is_file()]
    if existing:
        backup.mkdir(parents=True, exist_ok=True)
        for path in existing:
            shutil.copy2(path, backup / path.name)
        print(f"Backed up existing task checkpoints and metrics to {backup}", flush=True)

    for task in args.tasks:
        print(f"\n=== Training {task} ===", flush=True)
        rc = subprocess.call([
            sys.executable,
            "ml/train_msd.py",
            "--task", task,
            "--data", str(args.data),
            "--out", str(args.out),
            "--epochs", str(args.epochs),
            "--roi-size", str(args.roi_size),
        ])
        if rc:
            raise SystemExit(rc)
    print("All requested real MSD models trained.", flush=True)


if __name__ == "__main__":
    main()
