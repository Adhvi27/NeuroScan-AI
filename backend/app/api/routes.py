import json
from pathlib import Path

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import FileResponse

from app.core.config import MAX_UPLOAD_BYTES, RESULTS_DIR, SAMPLE_DIR, UPLOAD_DIR
from app.models.schemas import (
    DicomFinalizeRequest,
    DicomStagingResponse,
    GroundTruthUploadResponse,
    ModelInfo,
    ModelPerformance,
    ScanSummary,
    SegmentationRequest,
    SegmentationResponse,
    UploadResponse,
)
from app.services import dicom_service, nifti_service, segmentation_service
from app.services.metrics_service import get_model_performance, list_all_model_performance
from app.services.application_catalog import list_applications
from app.services.model_router import (
    ClinicalModelUnavailableError,
    SegmentationModelNotReadyError,
    list_models_for_api,
    model_id_for_application,
)
from app.services.storage import list_scans, load_scan_meta, new_id, remove_tree, result_dir, save_scan_meta, scan_dir
from app.core.config import CHECKPOINT_DIR

router = APIRouter(prefix="/api")


@router.get("/health")
def health():
    return {"status": "ok", "service": "NeuroScan AI"}


@router.post("/upload/nifti", response_model=UploadResponse)
async def upload_nifti(file: UploadFile = File(...)):
    name = file.filename or "volume.nii.gz"
    lower = name.lower()
    if not (lower.endswith(".nii") or lower.endswith(".nii.gz")):
        raise HTTPException(400, "Only .nii or .nii.gz files are supported")

    data = await file.read()
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, f"File exceeds {MAX_UPLOAD_BYTES // (1024*1024)} MB limit")

    scan_id = new_id("scan_")
    dest = scan_dir(scan_id)
    dest.mkdir(parents=True, exist_ok=True)
    out_name = "volume.nii.gz" if lower.endswith(".gz") else "volume.nii"
    nifti_path = dest / out_name
    nifti_path.write_bytes(data)

    try:
        _, meta = nifti_service.load_nifti(nifti_path)
    except Exception as exc:
        raise HTTPException(400, f"Invalid NIfTI file: {exc}") from exc

    preview_dir = dest / "previews"
    vol, _ = nifti_service.load_nifti(nifti_path)
    previews = nifti_service.volume_to_png_slices(vol, preview_dir, max_slices=9)

    meta.update(
        {
            "scan_id": scan_id,
            "format": "nifti",
            "filename": name,
            "size_bytes": len(data),
            "nifti_path": str(nifti_path),
        }
    )
    save_scan_meta(scan_id, meta)

    return UploadResponse(
        scan_id=scan_id,
        format="nifti",
        filename=name,
        size_bytes=len(data),
        metadata=meta,
        preview_slices=[f"/api/scans/{scan_id}/preview/{p}" for p in previews],
    )


@router.post("/upload/dicom/stage", response_model=DicomStagingResponse)
async def stage_dicom(files: list[UploadFile] = File(...)):
    if not files:
        raise HTTPException(400, "Upload at least one DICOM file")
    staging_id = new_id("stg_")
    payload: list[tuple[str, bytes]] = []
    total = 0
    for f in files:
        blob = await f.read()
        total += len(blob)
        if total > MAX_UPLOAD_BYTES:
            raise HTTPException(413, "DICOM series exceeds size limit")
        payload.append((f.filename or "slice.dcm", blob))

    staging_dir = dicom_service.stage_dicom_files(staging_id, payload)
    series = dicom_service.list_dicom_series(staging_dir)
    if not series:
        raise HTTPException(
            400,
            "No valid DICOM series found. Upload a full series (minimum 4 slices), not a single slice.",
        )
    return DicomStagingResponse(staging_id=staging_id, series=series)


@router.post("/upload/dicom/finalize", response_model=UploadResponse)
async def finalize_dicom(body: DicomFinalizeRequest):
    try:
        scan_id, meta = dicom_service.finalize_dicom_series(body.staging_id, body.series_uid)
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc

    nifti_path = meta["nifti_path"]
    vol, _ = nifti_service.load_nifti(nifti_path)
    preview_dir = scan_dir(scan_id) / "previews"
    previews = nifti_service.volume_to_png_slices(vol, preview_dir, max_slices=9)

    return UploadResponse(
        scan_id=scan_id,
        format="dicom",
        filename=meta["filename"],
        size_bytes=0,
        metadata=meta,
        preview_slices=[f"/api/scans/{scan_id}/preview/{p}" for p in previews],
        message="DICOM series converted to NIfTI",
    )


@router.post("/sample/load", response_model=UploadResponse)
async def load_sample():
    sample_path = SAMPLE_DIR / "images" / "case_00.nii.gz"
    if not sample_path.exists():
        raise HTTPException(
            404,
            "Sample data not found. Run: python ml/generate_sample_data.py",
        )
    scan_id = new_id("scan_")
    dest = scan_dir(scan_id)
    dest.mkdir(parents=True, exist_ok=True)
    nifti_path = dest / "volume.nii.gz"
    nifti_path.write_bytes(sample_path.read_bytes())
    _, meta = nifti_service.load_nifti(nifti_path)
    vol, _ = nifti_service.load_nifti(nifti_path)
    previews = nifti_service.volume_to_png_slices(vol, dest / "previews", max_slices=9)

    gt_source = SAMPLE_DIR / "labels" / "case_00.nii.gz"
    ground_truth_path: str | None = None
    if gt_source.exists():
        gt_dest = dest / "ground_truth.nii.gz"
        gt_dest.write_bytes(gt_source.read_bytes())
        ground_truth_path = str(gt_dest)

    meta.update(
        {
            "scan_id": scan_id,
            "format": "nifti",
            "filename": "sample_case_00.nii.gz",
            "size_bytes": sample_path.stat().st_size,
            "nifti_path": str(nifti_path),
            "sample": True,
        }
    )
    if ground_truth_path:
        meta["ground_truth_path"] = ground_truth_path
    save_scan_meta(scan_id, meta)
    return UploadResponse(
        scan_id=scan_id,
        format="nifti",
        filename="sample_case_00.nii.gz",
        size_bytes=meta["size_bytes"],
        metadata=meta,
        preview_slices=[f"/api/scans/{scan_id}/preview/{p}" for p in previews],
        message="Loaded local sample MRI",
    )


@router.get("/scans", response_model=list[ScanSummary])
def get_scans():
    from datetime import datetime, timezone

    items: list[ScanSummary] = []
    for meta in list_scans():
        raw_ts = meta.get("uploaded_at")
        uploaded = datetime.fromisoformat(raw_ts) if isinstance(raw_ts, str) else raw_ts
        job_id = meta.get("last_job_id")
        result_path = RESULTS_DIR / str(job_id) / "result.json" if job_id else None
        report_generated = False
        completed_at = None
        if result_path and result_path.is_file():
            try:
                result = json.loads(result_path.read_text(encoding="utf-8"))
                report_dir = result_path.parent
                report_generated = any((report_dir / name).is_file() for name in ("report.pdf", "report.txt"))
                created = result.get("created_at")
                completed_at = datetime.fromisoformat(created) if isinstance(created, str) else datetime.fromtimestamp(result_path.stat().st_mtime, timezone.utc)
            except (OSError, ValueError):
                completed_at = datetime.fromtimestamp(result_path.stat().st_mtime, timezone.utc)
        items.append(
            ScanSummary(
                scan_id=meta["scan_id"],
                filename=meta.get("filename", "unknown"),
                uploaded_at=uploaded,
                shape=meta.get("shape"),
                voxel_size=meta.get("voxel_size_mm"),
                format=meta.get("format"),
                application_type=meta.get("application_type"),
                last_job_id=meta.get("last_job_id"),
                platform_mode=meta.get("platform_mode"),
                patient_id=meta.get("patient_id") or meta.get("PatientID"),
                modality=meta.get("modality"),
                report_generated=report_generated,
                study_date=meta.get("study_date"),
                orientation=meta.get("orientation"),
                analysis_completed_at=completed_at,
            )
        )
    return items


@router.get("/scans/{scan_id}")
def get_scan(scan_id: str):
    try:
        meta = load_scan_meta(scan_id)
    except FileNotFoundError as exc:
        raise HTTPException(404, "Scan not found") from exc
    summary = next((row for row in get_scans() if row.scan_id == scan_id), None)
    if summary:
        meta["report_generated"] = summary.report_generated
        meta["analysis_completed_at"] = summary.analysis_completed_at.isoformat() if summary.analysis_completed_at else None
    preview_dir = scan_dir(scan_id) / "previews"
    meta["preview_slices"] = [
        f"/api/scans/{scan_id}/preview/{path.name}"
        for path in sorted(preview_dir.glob("slice_*.png"))
    ] if preview_dir.is_dir() else []
    return meta


@router.delete("/scans/{scan_id}")
def delete_scan(scan_id: str):
    import re

    if not re.fullmatch(r"scan_[A-Za-z0-9]+", scan_id):
        raise HTTPException(400, "Invalid study identifier")
    try:
        load_scan_meta(scan_id)
    except FileNotFoundError as exc:
        raise HTTPException(404, "Scan not found") from exc

    # Remove only direct children of the configured results directory that
    # explicitly reference this study; never trust paths from client input.
    deleted_job_ids: list[str] = []
    if RESULTS_DIR.exists():
        for job_dir in RESULTS_DIR.iterdir():
            result_file = job_dir / "result.json"
            if not job_dir.is_dir() or not result_file.is_file():
                continue
            try:
                result = json.loads(result_file.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if result.get("scan_id") == scan_id:
                deleted_job_ids.append(job_dir.name)
                remove_tree(job_dir)
    remove_tree(scan_dir(scan_id))
    return {"scan_id": scan_id, "deleted": True, "deleted_job_ids": deleted_job_ids}


@router.post("/scans/{scan_id}/ground-truth", response_model=GroundTruthUploadResponse)
async def upload_ground_truth(scan_id: str, file: UploadFile = File(...)):
    try:
        meta = load_scan_meta(scan_id)
    except FileNotFoundError as exc:
        raise HTTPException(404, "Scan not found") from exc

    name = file.filename or "labels.nii.gz"
    lower = name.lower()
    if not (lower.endswith(".nii") or lower.endswith(".nii.gz")):
        raise HTTPException(400, "Only .nii or .nii.gz label volumes are supported")

    data = await file.read()
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, f"File exceeds {MAX_UPLOAD_BYTES // (1024 * 1024)} MB limit")

    dest = scan_dir(scan_id)
    out_name = "ground_truth.nii.gz" if lower.endswith(".gz") else "ground_truth.nii"
    gt_path = dest / out_name
    gt_path.write_bytes(data)

    try:
        gt_vol, _ = nifti_service.load_nifti(gt_path)
        scan_vol, _ = nifti_service.load_nifti(Path(meta["nifti_path"]))
        if gt_vol.shape[:3] != scan_vol.shape[:3]:
            gt_path.unlink(missing_ok=True)
            raise HTTPException(
                400,
                f"Label shape {gt_vol.shape[:3]} does not match scan shape {scan_vol.shape[:3]}",
            )
    except HTTPException:
        raise
    except Exception as exc:
        gt_path.unlink(missing_ok=True)
        raise HTTPException(400, f"Invalid label NIfTI: {exc}") from exc

    meta["ground_truth_path"] = str(gt_path)
    save_scan_meta(scan_id, meta)
    return GroundTruthUploadResponse(scan_id=scan_id, ground_truth_path=str(gt_path))


@router.get("/scans/{scan_id}/preview/{filename}")
def get_preview(scan_id: str, filename: str):
    path = scan_dir(scan_id) / "previews" / filename
    if not path.exists():
        raise HTTPException(404, "Preview not found")
    return FileResponse(path, media_type="image/png")


@router.get("/applications")
def get_applications():
    apps = []
    for row in list_applications():
        apps.append({**row, "model_id": model_id_for_application(row["id"])})
    return {"applications": apps, "count": len(apps)}


@router.get("/applications/{app_id}")
def get_application_detail(app_id: str):
    from app.services.application_catalog import get_application

    app = get_application(app_id)
    if not app:
        raise HTTPException(404, "Application not found")
    return app


@router.post("/segment", response_model=SegmentationResponse)
def segment(body: SegmentationRequest):
    try:
        load_scan_meta(body.scan_id)
    except FileNotFoundError as exc:
        raise HTTPException(404, "Scan not found") from exc
    try:
        result = segmentation_service.run_segmentation(
            body.scan_id,
            body.application_type,
            body.platform_mode,
        )
    except ClinicalModelUnavailableError as exc:
        raise HTTPException(503, str(exc)) from exc
    except SegmentationModelNotReadyError as exc:
        raise HTTPException(503, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(500, f"Segmentation failed: {exc}") from exc

    job_id = result["job_id"]
    return SegmentationResponse(
        job_id=job_id,
        scan_id=result["scan_id"],
        status=result["status"],
        created_at=result.get("created_at"),
        inference_ms=result["inference_ms"],
        device=result["device"],
        regions=result["regions"],
        region_legend=result.get("region_legend", []),
        spatial=result.get("spatial"),
        class_probabilities=result.get("class_probabilities", []),
        clinical_education=result.get("clinical_education"),
        application_type=result.get("application_type"),
        model_id=result.get("model_id"),
        model_name=result.get("model_name"),
        requested_model_id=result.get("requested_model_id"),
        model_fallback=bool(result.get("model_fallback")),
        model_fallback_reason=result.get("model_fallback_reason"),
        checkpoint=result.get("checkpoint"),
        model_validation_dice=result.get("model_validation_dice"),
        platform_mode=result.get("platform_mode"),
        data_source=result.get("data_source"),
        clinical_workstation=result.get("clinical_workstation"),
        overlay_slices=[f"/api/results/{job_id}/preview/{n}" for n in result["overlay_slices"]],
        mask_url=f"/api/results/{job_id}/mask",
        volume_url=f"/api/scans/{result['scan_id']}/volume",
        report_url=f"/api/results/{job_id}/report",
        report_pdf_url=(
            f"/api/results/{job_id}/report.pdf"
            if result.get("report_pdf_path")
            else None
        ),
    )


@router.get("/results/{job_id}")
def get_result(job_id: str):
    try:
        return segmentation_service.load_job_result(job_id)
    except FileNotFoundError as exc:
        raise HTTPException(404, "Job not found") from exc


@router.get("/scans/{scan_id}/volume")
def get_scan_volume(scan_id: str):
    try:
        meta = load_scan_meta(scan_id)
    except FileNotFoundError as exc:
        raise HTTPException(404, "Scan not found") from exc
    path = Path(meta["nifti_path"])
    if not path.exists():
        raise HTTPException(404, "Volume not found")
    return FileResponse(path, media_type="application/gzip", filename="volume.nii.gz")


@router.get("/results/{job_id}/preview/{filename}")
def get_result_preview(job_id: str, filename: str):
    path = RESULTS_DIR / job_id / "previews" / filename
    if not path.exists():
        raise HTTPException(404, "Preview not found")
    return FileResponse(path, media_type="image/png")


@router.get("/results/{job_id}/mask")
def download_mask(job_id: str):
    path = RESULTS_DIR / job_id / "segmentation.nii.gz"
    if not path.exists():
        raise HTTPException(404, "Mask not found")
    return FileResponse(path, media_type="application/gzip", filename="segmentation.nii.gz")


@router.get("/results/{job_id}/mesh/{label_id}")
def download_region_mesh(job_id: str, label_id: int):
    import struct

    import nibabel as nib
    import numpy as np
    from skimage.measure import marching_cubes

    import re

    if not re.fullmatch(r"job_[A-Za-z0-9]+", job_id):
        raise HTTPException(400, "Invalid analysis identifier")
    job_path = result_dir(job_id)
    result_path = job_path / "result.json"
    mask_path = job_path / "segmentation.nii.gz"
    if not result_path.is_file() or not mask_path.is_file():
        raise HTTPException(404, "Segmentation mask not found")
    try:
        result = json.loads(result_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise HTTPException(500, "Stored analysis metadata is invalid") from exc
    labels = {int(row.get("label_id", -1)) for row in result.get("regions", [])}
    if label_id <= 0 or label_id not in labels:
        raise HTTPException(404, "Segmentation region not found")

    mesh_path = job_path / f"region_{label_id}.stl"
    if not mesh_path.exists():
        image = nib.load(str(mask_path))
        mask = np.asanyarray(image.dataobj) == label_id
        if not np.any(mask):
            raise HTTPException(404, "This segmentation region has no voxels")
        step = 2 if mask.size > 32_000_000 else 1
        try:
            vertices, faces, _, _ = marching_cubes(mask.astype(np.uint8), level=0.5, step_size=step)
        except (ValueError, RuntimeError) as exc:
            raise HTTPException(422, "Could not extract a surface for this region") from exc
        affine = np.asarray(image.affine, dtype=np.float64)
        world = vertices @ affine[:3, :3].T + affine[:3, 3]
        triangles = world[faces]
        normals = np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0])
        lengths = np.linalg.norm(normals, axis=1)
        lengths[lengths == 0] = 1
        normals = (normals / lengths[:, None]).astype("<f4")
        records = np.zeros(len(faces), dtype=np.dtype([
            ("normal", "<f4", (3,)), ("vertices", "<f4", (3, 3)), ("attribute", "<u2")
        ]))
        records["normal"] = normals
        records["vertices"] = triangles.astype("<f4")
        with mesh_path.open("wb") as stream:
            stream.write(b"NeuroScan-AI segmentation surface".ljust(80, b"\0"))
            stream.write(struct.pack("<I", len(records)))
            stream.write(records.tobytes())
    return FileResponse(mesh_path, media_type="model/stl", filename=f"region_{label_id}.stl")


@router.get("/results/{job_id}/report")
def download_report(job_id: str):
    path = RESULTS_DIR / job_id / "report.txt"
    if not path.exists():
        raise HTTPException(404, "Report not found")
    return FileResponse(path, media_type="text/plain", filename="neuroscan_report.txt")


@router.get("/results/{job_id}/report.pdf")
def download_report_pdf(job_id: str):
    path = RESULTS_DIR / job_id / "report.pdf"
    if not path.exists():
        raise HTTPException(404, "PDF report not found")
    return FileResponse(path, media_type="application/pdf", filename="neuroscan_report.pdf")


@router.get("/models", response_model=list[ModelInfo])
def list_models():
    return list_models_for_api(CHECKPOINT_DIR)


@router.get("/model/performance", response_model=ModelPerformance)
def model_performance(model_id: str | None = None):
    return get_model_performance(model_id)


@router.get("/models/performance", response_model=list[ModelPerformance])
def all_model_performance():
    return list_all_model_performance()
