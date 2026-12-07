"""Train an MSD 3D U-Net with patient-level validation and memory-bounded patches."""

from __future__ import annotations

import argparse
import json
import os
import random
import sys
import subprocess
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import numpy as np
import torch
from monai.data import DataLoader, Dataset
from monai.inferers import sliding_window_inference
from monai.losses import DiceCELoss
from monai.transforms import (
    Compose,
    EnsureChannelFirstd,
    LoadImaged,
    RandCropByPosNegLabeld,
    RandFlipd,
    RandRotate90d,
    RandScaleIntensityd,
    RandShiftIntensityd,
    ScaleIntensityd,
    SpatialPadd,
    ToTensord,
)
from torch.optim import AdamW

from ml.evaluate import dice_score, iou_score
from ml.inference import build_unet
from ml.model_registry import profile_from_msd, single_channel_variant
from ml.msd_registry import MSD_MODELS


def load_msd_pairs(task_dir: Path) -> list[dict]:
    images = sorted(
        path for path in (task_dir / "imagesTr").glob("*.nii*")
        if not path.name.startswith("._") and path.stat().st_size > 1024
    )
    return [
        {"image": str(img), "label": str(task_dir / "labelsTr" / img.name)}
        for img in images
        if (task_dir / "labelsTr" / img.name).is_file()
    ]


class FirstChanneld:
    def __init__(self, keys: list[str]):
        self.keys = keys

    def __call__(self, item: dict) -> dict:
        result = dict(item)
        for key in self.keys:
            image = result[key]
            if image.ndim == 4 and image.shape[0] > 1:
                result[key] = image[:1]
        return result


def validate_task_manifest(task_dir: Path, profile, spec, allow_first_channel: bool = False) -> None:
    manifest_path = task_dir / "dataset.json"
    if not manifest_path.is_file():
        return
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if "synthetic" in str(manifest.get("description", "")).lower():
        raise SystemExit(
            f"{spec.task_id} at {task_dir} is a synthetic demo fixture. "
            "Use the official MSD archive under backend/data/msd_real for model training."
        )
    raw_labels = manifest.get("labels", {})
    if isinstance(raw_labels, dict):
        label_ids = {int(value) for value in raw_labels}
    else:
        label_ids = set(range(len(raw_labels))) if isinstance(raw_labels, list) else set()
    expected_ids = {0, *profile.region_names.keys()}
    if label_ids and label_ids != expected_ids:
        raise SystemExit(
            f"{spec.task_id} label map {sorted(label_ids)} does not match the configured "
            f"regions {sorted(expected_ids)}. Update ml/msd_registry.py before training."
        )
    raw_modalities = manifest.get("modality", {})
    modality_count = len(raw_modalities) if isinstance(raw_modalities, (dict, list)) else 0
    if modality_count and modality_count != profile.in_channels and not (
        allow_first_channel and modality_count > profile.in_channels
    ):
        raise SystemExit(
            f"{spec.task_id} provides {modality_count} input modalities, but its model profile "
            f"expects {profile.in_channels}. Update ml/model_registry.py before training."
        )


def _predict(model: torch.nn.Module, image: torch.Tensor, roi: tuple[int, int, int]) -> np.ndarray:
    device = next(model.parameters()).device
    image = image.cpu()

    def predictor(patch: torch.Tensor) -> torch.Tensor:
        patch = patch.to(device, non_blocking=True)
        with torch.autocast(device_type=device.type, enabled=device.type == "cuda"):
            return model(patch)

    logits = sliding_window_inference(
        image,
        roi_size=roi,
        sw_batch_size=1,
        predictor=predictor,
        overlap=0.25,
        mode="gaussian",
        sw_device=device,
        device="cpu",
    )
    return torch.argmax(logits, dim=1).squeeze(0).cpu().numpy().astype(np.uint8)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--task", default="Task03_Liver", choices=list(MSD_MODELS.keys()))
    parser.add_argument("--data", type=Path, default=Path("backend/data/msd_real"))
    parser.add_argument("--epochs", type=int, default=50)
    parser.add_argument("--batch-size", type=int, default=1)
    parser.add_argument("--lr", type=float, default=3e-4)
    parser.add_argument("--roi-size", type=int, default=64)
    parser.add_argument("--val-fraction", type=float, default=0.2)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--single-channel", action="store_true", help="Train a companion model on the first sequence for single-sequence uploads")
    parser.add_argument("--out", type=Path, default=Path("ml/checkpoints"))
    args = parser.parse_args()
    if args.roi_size < 16 or args.roi_size % 16:
        raise SystemExit("--roi-size must be at least 16 and divisible by 16")
    if not 0.05 <= args.val_fraction < 0.5:
        raise SystemExit("--val-fraction must be between 0.05 and 0.49")

    random.seed(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(args.seed)

    spec = MSD_MODELS[args.task]
    profile = profile_from_msd(spec)
    if args.single_channel:
        if profile.in_channels <= 1:
            raise SystemExit(f"{args.task} is already a single-channel task.")
        profile = single_channel_variant(profile)
    task_dir = args.data / args.task
    validate_task_manifest(task_dir, profile, spec, allow_first_channel=args.single_channel)
    pairs = load_msd_pairs(task_dir)
    if len(pairs) < 2:
        raise SystemExit(
            f"Need at least two real MSD image/label pairs under {task_dir}.\n"
            f"Download with: python ml/download_msd.py --task {args.task} --out {args.data}"
        )

    random.Random(args.seed).shuffle(pairs)
    val_count = max(1, round(len(pairs) * args.val_fraction))
    val_pairs, train_pairs = pairs[:val_count], pairs[val_count:]
    roi = (args.roi_size,) * 3
    channel_select = [FirstChanneld(keys=["image"])] if profile.in_channels == 1 else []
    train_tf = Compose([
        LoadImaged(keys=["image", "label"]),
        EnsureChannelFirstd(keys=["image", "label"]),
        ScaleIntensityd(keys="image", channel_wise=True),
        *channel_select,
        SpatialPadd(keys=["image", "label"], spatial_size=roi),
        RandCropByPosNegLabeld(
            keys=["image", "label"], label_key="label", spatial_size=roi,
            pos=1, neg=1, num_samples=1, image_key="image", image_threshold=0,
        ),
        RandScaleIntensityd(keys="image", factors=0.1, prob=0.5),
        RandShiftIntensityd(keys="image", offsets=0.1, prob=0.5),
        RandFlipd(keys=["image", "label"], prob=0.5, spatial_axis=0),
        RandFlipd(keys=["image", "label"], prob=0.5, spatial_axis=1),
        RandRotate90d(keys=["image", "label"], prob=0.5, max_k=3),
        ToTensord(keys=["image", "label"]),
    ])
    val_tf = Compose([
        LoadImaged(keys=["image", "label"]),
        EnsureChannelFirstd(keys=["image", "label"]),
        ScaleIntensityd(keys="image", channel_wise=True),
        *channel_select,
        SpatialPadd(keys=["image", "label"], spatial_size=roi),
        ToTensord(keys=["image", "label"]),
    ])

    train_loader = DataLoader(
        Dataset(train_pairs, train_tf), batch_size=args.batch_size,
        shuffle=True, num_workers=0, pin_memory=torch.cuda.is_available(),
    )
    val_loader = DataLoader(
        Dataset(val_pairs, val_tf), batch_size=1,
        shuffle=False, num_workers=0, pin_memory=torch.cuda.is_available(),
    )

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(
        f"{args.task}: {len(train_pairs)} training and {len(val_pairs)} held-out patients; "
        f"device={device}, input_channels={profile.in_channels}, ROI={roi}",
        flush=True,
    )
    model = build_unet(profile.out_channels, profile.in_channels).to(device)
    loss_fn = DiceCELoss(to_onehot_y=True, softmax=True)
    optimizer = AdamW(model.parameters(), lr=args.lr, weight_decay=1e-5)
    scaler = torch.amp.GradScaler("cuda", enabled=device.type == "cuda")

    args.out.mkdir(parents=True, exist_ok=True)
    ckpt_path = args.out / profile.checkpoint_name
    best_candidate_path = args.out / f".{ckpt_path.stem}.training_candidate.pt"
    best_dice = -1.0
    history: list[dict] = []
    for epoch in range(1, args.epochs + 1):
        model.train()
        losses: list[float] = []
        for batch in train_loader:
            x = batch["image"].to(device, non_blocking=True)
            y = batch["label"].long().to(device, non_blocking=True)
            optimizer.zero_grad(set_to_none=True)
            with torch.autocast(device_type=device.type, enabled=device.type == "cuda"):
                loss = loss_fn(model(x), y)
            scaler.scale(loss).backward()
            scaler.step(optimizer)
            scaler.update()
            losses.append(float(loss.detach().item()))

        model.eval()
        region_dices: list[float] = []
        with torch.inference_mode():
            for batch in val_loader:
                x = batch["image"]
                y = batch["label"][0, 0].cpu().numpy()
                pred = _predict(model, x, roi)
                for label in profile.region_names:
                    value = dice_score(pred, y, label)
                    if value is not None:
                        region_dices.append(value)
        mean_dice = float(np.mean(region_dices)) if region_dices else 0.0
        mean_loss = float(np.mean(losses)) if losses else 0.0
        history.append({"epoch": epoch, "train_loss": mean_loss, "held_out_mean_dice": mean_dice})
        print(
            f"{args.task} epoch {epoch}/{args.epochs} "
            f"loss={mean_loss:.4f} held_out_dice={mean_dice:.4f}",
            flush=True,
        )
        if mean_dice > best_dice:
            best_dice = mean_dice
            torch.save({
                "model_state": model.state_dict(),
                "meta": {
                    "model_id": profile.model_id,
                    "msd_task_id": spec.task_id,
                    "training_modality": spec.modality,
                    "out_channels": profile.out_channels,
                    "mean_dice": mean_dice,
                    "requested_mean_dice_target": 0.90,
                    "target_reached": mean_dice >= 0.90,
                    "epochs": epoch,
                    "clinical_grade": False,
                    "data_source": "msd_public",
                    "dataset_license": "CC-BY-SA 4.0",
                    "input_channels": profile.in_channels,
                    "input_channel_selection": "first" if args.single_channel else "all",
                    "validation_patients": len(val_pairs),
                    "roi_size": list(roi),
                },
            }, best_candidate_path)

    per_region: list[dict] = []
    model.load_state_dict(torch.load(best_candidate_path, map_location=device, weights_only=False)["model_state"])
    model.eval()
    with torch.inference_mode():
        for batch in val_loader:
            x = batch["image"]
            y = batch["label"][0, 0].cpu().numpy()
            pred = _predict(model, x, roi)
            for label, name in profile.region_names.items():
                per_region.append({
                    "region": name,
                    "dice": dice_score(pred, y, label),
                    "iou": iou_score(pred, y, label),
                    "volume_voxels": int((pred == label).sum()),
                })

    os.replace(best_candidate_path, ckpt_path)

    meta = {
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "model_id": profile.model_id,
        "msd_task_id": spec.task_id,
        "training_modality": spec.modality,
        "out_channels": profile.out_channels,
        "epochs": args.epochs,
        "mean_dice": best_dice,
        "requested_mean_dice_target": 0.90,
        "target_reached": best_dice >= 0.90,
        "per_region": per_region,
        "clinical_grade": False,
        "data_source": "msd_public",
        "dataset_license": "CC-BY-SA 4.0",
        "input_channels": profile.in_channels,
        "input_channel_selection": "first" if args.single_channel else "all",
        "training_patients": len(train_pairs),
        "validation_patients": len(val_pairs),
        "validation_fraction": args.val_fraction,
        "seed": args.seed,
        "roi_size": list(roi),
        "notes": "Research assistive model; held-out validation is not clinical validation.",
    }
    (args.out / f"checkpoint_meta_{profile.model_id}.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    (args.out / f"training_history_{profile.model_id}.json").write_text(json.dumps(history, indent=2), encoding="utf-8")
    print(f"Saved {ckpt_path}; best held-out Dice={best_dice:.4f}", flush=True)

    if not args.single_channel and profile.in_channels > 1:
        print(f"\n=== Training single-sequence companion for {args.task} ===", flush=True)
        subprocess.run([
            sys.executable, "ml/train_msd.py",
            "--task", args.task,
            "--data", str(args.data),
            "--out", str(args.out),
            "--epochs", str(args.epochs),
            "--batch-size", str(args.batch_size),
            "--lr", str(args.lr),
            "--roi-size", str(args.roi_size),
            "--val-fraction", str(args.val_fraction),
            "--seed", str(args.seed),
            "--single-channel",
        ], check=True)


if __name__ == "__main__":
    main()
