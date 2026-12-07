import axios from "axios";
import { API_BASE } from "./utils";

export const api = axios.create({
  baseURL: API_BASE,
  timeout: 120000,
});

export type UploadResponse = {
  scan_id: string;
  format: string;
  filename: string;
  size_bytes: number;
  metadata: Record<string, unknown>;
  preview_slices: string[];
  message?: string;
};

export type DicomSeries = {
  series_uid: string;
  series_description: string;
  slice_count: number;
  modality?: string;
};

export type MriApplicationOption = {
  id: string;
  title: string;
  description: string;
  focus: string;
  category?: string;
  typical_sequences?: string[];
  learning_goals?: string[];
  model_id?: string;
};

export type ModelInfo = {
  model_id: string;
  display_name: string;
  checkpoint: string;
  checkpoint_present: boolean;
  out_channels: number;
  region_labels: string[];
  application_types: string[];
  anatomy_mode: string;
};

export type ClinicalEducation = {
  application_id: string;
  application_title: string;
  learning: {
    summary: string;
    key_findings: string[];
    concepts_to_study: string[];
  };
  risk: {
    level: string;
    label: string;
    score: number;
    drivers: string[];
    disclaimer: string;
  };
  treatment: {
    urgency_note: string;
    options: { name: string; notes: string }[];
    disclaimer: string;
  };
};

export type SegmentationResponse = {
  job_id: string;
  scan_id: string;
  status: string;
  created_at?: string;
  inference_ms?: number;
  device: string;
  regions: {
    label_id?: number;
    region: string;
    kind?: string;
    dice?: number | null;
    iou?: number | null;
    volume_voxels: number;
    volume_cm3?: number | null;
  }[];
  region_legend?: {
    label_id: number;
    name: string;
    short_name: string;
    kind: string;
    color_rgb: [number, number, number];
    description?: string;
  }[];
  spatial?: {
    tumor_detected?: boolean;
    confidence?: number;
    confidence_source?: string;
    median_model_confidence?: number | null;
    center_voxel?: number[];
    center_normalized?: number[];
    bounding_box_voxel?: number[][];
    tumor_volume_cm3?: number;
    surface_area_cm2?: number;
    affected_region?: string;
  };
  class_probabilities?: { label: string; probability: number }[];
  clinical_education?: ClinicalEducation;
  application_type?: string;
  model_id?: string;
  model_name?: string;
  requested_model_id?: string;
  model_fallback?: boolean;
  model_fallback_reason?: string | null;
  checkpoint?: string;
  model_validation_dice?: number | null;
  model_meta?: { source?: string; mean_dice?: number; warning?: string };
  overlay_slices: string[];
  mask_url?: string;
  volume_url?: string;
  report_url?: string;
  report_pdf_url?: string;
  platform_mode?: string;
  data_source?: string;
  clinical_workstation?: {
    mode: string;
    application_type: string;
    model_name: string;
    msd_task_id?: string | null;
    primary_finding: string;
    location_summary: string;
    total_pathology_voxels: number;
    volume_cm3?: number | null;
    confidence_note?: number | null;
    required_actions: string[];
    disclaimer: string;
  };
};

export type ModelPerformance = {
  model_id?: string | null;
  model_name?: string | null;
  checkpoint: string;
  checkpoint_present?: boolean;
  trained_at?: string | null;
  epochs?: number | null;
  mean_dice?: number | null;
  mean_iou?: number | null;
  per_region: SegmentationResponse["regions"];
  training_history: { epoch: number; train_loss: number; val_dice: number }[];
  notes: string;
};

export async function uploadNifti(file: File, onProgress?: (percentage: number) => void) {
  const form = new FormData();
  form.append("file", file);
  const { data } = await api.post<UploadResponse>("/api/upload/nifti", form, {
    onUploadProgress: (event) => {
      if (event.total) onProgress?.(Math.round((event.loaded / event.total) * 100));
    },
  });
  return data;
}

export async function uploadGroundTruth(scan_id: string, file: File) {
  const form = new FormData();
  form.append("file", file);
  const { data } = await api.post<{ scan_id: string; ground_truth_path: string; message: string }>(
    `/api/scans/${scan_id}/ground-truth`,
    form,
  );
  return data;
}

export async function stageDicom(files: File[], onProgress?: (percentage: number) => void) {
  const form = new FormData();
  files.forEach((f) => form.append("files", f));
  const { data } = await api.post<{ staging_id: string; series: DicomSeries[] }>(
    "/api/upload/dicom/stage",
    form,
    { onUploadProgress: (event) => {
      if (event.total) onProgress?.(Math.round((event.loaded / event.total) * 100));
    } },
  );
  return data;
}

export async function finalizeDicom(staging_id: string, series_uid: string) {
  const { data } = await api.post<UploadResponse>("/api/upload/dicom/finalize", {
    staging_id,
    series_uid,
  });
  return data;
}

export async function loadSampleScan() {
  const { data } = await api.post<UploadResponse>("/api/sample/load");
  return data;
}

export async function fetchApplications() {
  const { data } = await api.get<{ applications: MriApplicationOption[]; count?: number }>(
    "/api/applications",
  );
  return data.applications;
}

export async function runSegmentation(
  scan_id: string,
  application_type: string,
  platform_mode: "education" | "clinical" = "education",
) {
  const { data } = await api.post<SegmentationResponse>("/api/segment", {
    scan_id,
    application_type,
    platform_mode,
  });
  return data;
}

export async function fetchModels() {
  const { data } = await api.get<ModelInfo[]>("/api/models");
  return data;
}

export async function fetchAllModelPerformance() {
  const { data } = await api.get<ModelPerformance[]>("/api/models/performance");
  return data;
}

export async function fetchModelPerformance(modelId?: string) {
  const { data } = await api.get<ModelPerformance>("/api/model/performance", {
    params: modelId ? { model_id: modelId } : undefined,
  });
  return data;
}

export type ScanSummary = {
  scan_id: string;
  filename: string;
  uploaded_at: string;
  shape?: number[] | null;
  voxel_size?: number[] | null;
  format?: string | null;
  application_type?: string | null;
  last_job_id?: string | null;
  platform_mode?: string | null;
  patient_id?: string | null;
  modality?: string | null;
  report_generated?: boolean;
  analysis_completed_at?: string | null;
  study_date?: string | null;
  orientation?: string[] | null;
};

export type ScanDetail = ScanSummary & {
  voxel_size_mm?: number[] | null;
  preview_slices?: string[];
  series_uid?: string;
  slice_count?: number;
  size_bytes?: number;
  clinical_history?: string | null;
  modality?: string | null;
  nifti_path?: string;
};

export async function fetchScans() {
  const { data } = await api.get<ScanSummary[]>("/api/scans");
  return data;
}

export async function deleteScan(scan_id: string) {
  const { data } = await api.delete<{ scan_id: string; deleted: boolean; deleted_job_ids: string[] }>(`/api/scans/${scan_id}`);
  return data;
}

export function regionMeshUrl(job_id: string, label_id: number) {
  return absoluteApiUrl(`/api/results/${encodeURIComponent(job_id)}/mesh/${label_id}`);
}

export async function fetchScan(scan_id: string) {
  const { data } = await api.get<ScanDetail>(`/api/scans/${scan_id}`);
  return data;
}

export async function fetchJob(job_id: string) {
  const { data } = await api.get<Record<string, unknown>>(`/api/results/${job_id}`);
  return normalizeStoredJob(data);
}

function normalizeStoredJob(raw: Record<string, unknown>): SegmentationResponse {
  const job_id = String(raw.job_id ?? "");
  const scan_id = String(raw.scan_id ?? "");
  const overlays = Array.isArray(raw.overlay_slices) ? raw.overlay_slices.map(String) : [];
  return {
    ...(raw as unknown as SegmentationResponse),
    job_id,
    scan_id,
    status: String(raw.status ?? ""),
    device: String(raw.device ?? ""),
    regions: Array.isArray(raw.regions) ? (raw.regions as SegmentationResponse["regions"]) : [],
    overlay_slices: overlays.map((name) =>
      name.startsWith("/") ? name : `/api/results/${job_id}/preview/${name}`,
    ),
    mask_url: job_id ? `/api/results/${job_id}/mask` : undefined,
    volume_url: scan_id ? `/api/scans/${scan_id}/volume` : undefined,
    report_url: job_id ? `/api/results/${job_id}/report` : undefined,
    report_pdf_url: raw.report_pdf_path ? `/api/results/${job_id}/report.pdf` : undefined,
  };
}

export function apiErrorMessage(error: unknown, fallback: string) {
  if (
    error &&
    typeof error === "object" &&
    "response" in error &&
    error.response &&
    typeof error.response === "object" &&
    "data" in error.response
  ) {
    const detail = (error.response as { data?: { detail?: unknown } }).data?.detail;
    if (typeof detail === "string") return detail;
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

export function absoluteApiUrl(path: string) {
  if (path.startsWith("http")) return path;
  return `${API_BASE}${path}`;
}
