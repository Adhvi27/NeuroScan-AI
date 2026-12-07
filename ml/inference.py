from __future__ import annotations

from pathlib import Path

import numpy as np
import torch
from monai.inferers import sliding_window_inference
from monai.networks.nets import UNet

from ml.model_registry import NEURO_PROFILE, MODEL_PROFILES, ModelProfile

REGION_NAMES = dict(NEURO_PROFILE.region_names)

DEFAULT_ROI = (128, 128, 128)


def build_unet(out_channels: int = 4, in_channels: int = 1) -> UNet:
    return UNet(
        spatial_dims=3,
        in_channels=in_channels,
        out_channels=out_channels,
        channels=(16, 32, 64, 128),
        strides=(2, 2, 2),
        num_res_units=2,
        norm="INSTANCE",
    )


def load_model(
    checkpoint_path: Path,
    device: torch.device,
    profile: ModelProfile | None = None,
) -> tuple[UNet, dict]:
    profile = profile or NEURO_PROFILE
    meta: dict = {"source": "uninitialized", "model_id": profile.model_id}
    if checkpoint_path.exists():
        state = torch.load(checkpoint_path, map_location=device, weights_only=False)
        if isinstance(state, dict) and "model_state" in state:
            model_state = state["model_state"]
            checkpoint_meta = state.get("meta", {})
            final_conv = next(
                (value for key, value in reversed(list(model_state.items()))
                 if key.endswith("conv.weight") and value.ndim == 5),
                None,
            )
            output_channels = int(
                checkpoint_meta.get("out_channels")
                or (final_conv.shape[0] if final_conv is not None else profile.out_channels)
            )
            model = build_unet(output_channels, profile.in_channels)
            target_state = model.state_dict()
            adapted = False
            for key, target in target_state.items():
                source = model_state.get(key)
                if source is None or source.shape == target.shape:
                    continue
                if (
                    source.ndim == 5
                    and target.ndim == 5
                    and source.shape[0] == target.shape[0]
                    and source.shape[2:] == target.shape[2:]
                    and source.shape[1] == 1
                    and target.shape[1] == profile.in_channels
                    and target.shape[1] > 1
                ):
                    # Keep older single-sequence weights loadable if a task
                    # definition later adds distinct input modalities.
                    model_state = dict(model_state)
                    model_state[key] = source.repeat(1, target.shape[1], 1, 1, 1) / target.shape[1]
                    adapted = True
            model.load_state_dict(model_state)
            meta = {**checkpoint_meta, "model_id": profile.model_id, "source": "checkpoint"}
            if adapted:
                meta["input_weight_adapter"] = f"single_channel_replicated_to_{profile.in_channels}"
            if isinstance(meta.get("roi_size"), (list, tuple)) and len(meta["roi_size"]) == 3:
                model.inference_roi_size = tuple(int(value) for value in meta["roi_size"])
        else:
            final_conv = next(
                (value for key, value in reversed(list(state.items()))
                 if key.endswith("conv.weight") and value.ndim == 5),
                None,
            )
            output_channels = final_conv.shape[0] if final_conv is not None else profile.out_channels
            model = build_unet(int(output_channels), profile.in_channels)
            model.load_state_dict(state)
            meta = {"source": "legacy_state_dict", "model_id": profile.model_id}
    else:
        model = build_unet(profile.out_channels, profile.in_channels)
        meta = {
            "source": "random_init",
            "model_id": profile.model_id,
            "warning": "No checkpoint found; predictions are not clinically meaningful.",
        }
    model.to(device)
    model.eval()
    return model, meta


def scale_intensity_training_match(vol: np.ndarray) -> np.ndarray:
    """Match MONAI ScaleIntensityd default (per-volume min–max to [0, 1])."""
    v = vol.astype(np.float32)
    if v.ndim == 4:
        normalized = np.zeros_like(v, dtype=np.float32)
        for channel in range(v.shape[0]):
            lo, hi = float(v[channel].min()), float(v[channel].max())
            if hi > lo:
                normalized[channel] = (v[channel] - lo) / (hi - lo)
        return normalized
    lo, hi = float(v.min()), float(v.max())
    return np.zeros_like(v, dtype=np.float32) if hi <= lo else (v - lo) / (hi - lo)


def _roi_size_for_volume(
    shape: tuple[int, ...], target_roi: tuple[int, int, int] = DEFAULT_ROI
) -> tuple[int, int, int]:
    roi = []
    spatial_shape = shape[-3:]
    for dim, target in zip(spatial_shape, target_roi):
        roi.append(int(min(target, max(dim, 16))))
    return (roi[0], roi[1], roi[2])


def predict_volume(model: UNet, volume: np.ndarray, device: torch.device) -> np.ndarray:
    pred, _ = predict_volume_detailed(model, volume, device, {})
    return pred


def predict_volume_detailed(
    model: UNet,
    volume: np.ndarray,
    device: torch.device,
    region_names: dict[int, str],
) -> tuple[np.ndarray, dict]:
    """Sliding-window inference with softmax confidence summaries on predicted labels."""
    prepped = scale_intensity_training_match(volume)
    tensor = torch.from_numpy(prepped).float().unsqueeze(0).to(device)
    if volume.ndim == 3:
        tensor = tensor.unsqueeze(1)
    input_channels = model.model[0].conv.unit0.conv.in_channels
    target_roi = getattr(
        model,
        "inference_roi_size",
        (96, 96, 96) if input_channels > 1 else DEFAULT_ROI,
    )
    roi_size = _roi_size_for_volume(volume.shape, target_roi)

    def predictor(patch: torch.Tensor) -> torch.Tensor:
        return model(patch)

    with torch.no_grad():
        logits = sliding_window_inference(
            inputs=tensor,
            roi_size=roi_size,
            sw_batch_size=1,
            predictor=predictor,
            overlap=0.5,
            mode="gaussian",
        )
        probs = torch.softmax(logits, dim=1)
        pred = torch.argmax(probs, dim=1).squeeze(0).cpu().numpy().astype(np.uint8)

    spatial_shape = volume.shape[-3:]
    if pred.shape != spatial_shape:
        from scipy.ndimage import zoom

        factors = [o / p for o, p in zip(spatial_shape, pred.shape)]
        pred = zoom(pred.astype(np.float32), factors, order=0).astype(np.uint8)

    stats: dict = {
        "mean_foreground_confidence": 0.0,
        "median_foreground_confidence": 0.0,
        "per_class_confidence": {},
        "confidence_source": "model_softmax_mean",
    }
    if region_names and np.any(pred > 0):
        max_prob = probs.max(dim=1).values.squeeze(0).cpu().numpy()
        fg = pred > 0
        stats["mean_foreground_confidence"] = round(float(max_prob[fg].mean()), 4)
        stats["median_foreground_confidence"] = round(float(np.median(max_prob[fg])), 4)
        probs_np = probs.squeeze(0).cpu().numpy()
        for label_id in region_names:
            mask = pred == label_id
            if np.any(mask):
                stats["per_class_confidence"][label_id] = round(
                    float(probs_np[label_id][mask].mean()), 4
                )

    return pred, stats


def profile_by_id(model_id: str) -> ModelProfile:
    return MODEL_PROFILES.get(model_id, NEURO_PROFILE)
