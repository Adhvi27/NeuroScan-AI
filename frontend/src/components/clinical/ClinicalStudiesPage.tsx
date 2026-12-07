import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ClinicalStudiesTable } from "@/components/clinical/ClinicalStudiesTable";
import { clinical } from "@/components/clinical/clinicalStyles";
import { useClinicalUi } from "@/components/clinical/clinicalUi";
import { useClinicalScans } from "@/components/clinical/useClinicalScans";
import { useSession } from "@/context/SessionContext";
import {
  absoluteApiUrl,
  apiErrorMessage,
  fetchApplications,
  finalizeDicom,
  loadSampleScan,
  stageDicom,
  uploadGroundTruth,
  uploadNifti,
  type DicomSeries,
  type MriApplicationOption,
} from "@/lib/api";

const MAX_MB = 512;

export function ClinicalStudiesPage() {
  const navigate = useNavigate();
  const { notify } = useClinicalUi();
  const { scans, loading, error, reload } = useClinicalScans();
  const { setUpload, applicationType, setApplicationType } = useSession();
  const [applications, setApplications] = useState<MriApplicationOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string>();
  const [scanId, setScanId] = useState<string>();
  const [meta, setMeta] = useState<Record<string, unknown>>();
  const [preview, setPreview] = useState<string[]>([]);
  const [dicomSeries, setDicomSeries] = useState<DicomSeries[]>();
  const [stagingId, setStagingId] = useState<string>();
  const [gtLinked, setGtLinked] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const gtInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetchApplications()
      .then(setApplications)
      .catch(() => setApplications([]));
  }, []);

  const acceptUpload = useCallback((data: Awaited<ReturnType<typeof uploadNifti>>) => {
    setUpload(data);
    setScanId(data.scan_id);
    setMeta(data.metadata);
    setGtLinked(Boolean(data.metadata?.ground_truth_path));
    setPreview(data.preview_slices.map(absoluteApiUrl));
    setDicomSeries(undefined);
    setStagingId(undefined);
    notify(`Study ${data.scan_id} is ready for review.`);
    reload();
  }, [notify, reload, setUpload]);

  const uploadFiles = useCallback(
    async (files: FileList | File[]) => {
      setUploadError(undefined);
      setBusy(true);
      setProgress(0);
      try {
        const list = Array.from(files);
        if (!list.length) return;
        const first = list[0];
        if (first.size > MAX_MB * 1024 * 1024) {
          throw new Error(`File must be under ${MAX_MB} MB`);
        }
        const allDicom = list.every((file) => {
          const name = file.name.toLowerCase();
          return name.endsWith(".dcm") || (!name.endsWith(".nii") && !name.endsWith(".gz"));
        });
        if (allDicom && list.length >= 4) {
          const staged = await stageDicom(list, setProgress);
          setStagingId(staged.staging_id);
          setDicomSeries(staged.series);
          notify("DICOM series staged. Select one series to convert.");
          return;
        }
        if (allDicom) {
          throw new Error("DICOM upload requires a full series (minimum 4 slices).");
        }
        const name = first.name.toLowerCase();
        if (!name.endsWith(".nii") && !name.endsWith(".nii.gz")) {
          throw new Error("Supported formats: .nii, .nii.gz, or a DICOM series.");
        }
        const data = await uploadNifti(first, setProgress);
        acceptUpload(data);
      } catch (err) {
        const message = apiErrorMessage(err, "Upload failed");
        setUploadError(message);
        notify(message, "error");
      } finally {
        setBusy(false);
      }
    },
    [acceptUpload, notify],
  );

  const finalizeSeries = async (seriesUid: string) => {
    if (!stagingId) return;
    setBusy(true);
    setUploadError(undefined);
    setProgress(0);
    try {
      const data = await finalizeDicom(stagingId, seriesUid);
      acceptUpload(data);
    } catch (err) {
      const message = apiErrorMessage(err, "DICOM conversion failed");
      setUploadError(message);
      notify(message, "error");
    } finally {
      setBusy(false);
    }
  };

  const onSample = async () => {
    setBusy(true);
    setUploadError(undefined);
    setProgress(0);
    try {
      const data = await loadSampleScan();
      acceptUpload(data);
    } catch (err) {
      const message = apiErrorMessage(err, "Sample data unavailable");
      setUploadError(message);
      notify(message, "error");
    } finally {
      setBusy(false);
    }
  };

  const onGroundTruth = async (file: File) => {
    if (!scanId) return;
    setBusy(true);
    setUploadError(undefined);
    try {
      await uploadGroundTruth(scanId, file);
      setGtLinked(true);
      notify("Ground-truth label volume linked to this study.");
    } catch (err) {
      const message = apiErrorMessage(err, "Ground-truth upload failed");
      setUploadError(message);
      notify(message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 p-3 md:p-4">
      <div>
        <p className={clinical.label}>Archive</p>
        <h1 className="text-lg font-semibold tracking-tight">Patient studies</h1>
      </div>

      <section className={`${clinical.panel} grid gap-3 p-3 lg:grid-cols-[minmax(0,1.4fr)_minmax(16rem,0.8fr)]`}>
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-[#94A3B8]">Import study</h2>
          <label className="mt-2 block text-[11px] text-[#94A3B8]" htmlFor="clinical-application">
            Analysis application
          </label>
          <select
            id="clinical-application"
            className={`${clinical.input} mt-1 w-full max-w-md`}
            value={applicationType}
            onChange={(event) => setApplicationType(event.target.value)}
          >
            {applications.length === 0 && <option value={applicationType}>{applicationType}</option>}
            {applications.map((app) => (
              <option key={app.id} value={app.id}>
                {app.title}
              </option>
            ))}
          </select>
          <div
            className="mt-3 flex flex-col items-start gap-2 border border-dashed border-white/15 bg-[#101820] px-3 py-4"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              if (event.dataTransfer.files?.length) uploadFiles(event.dataTransfer.files);
            }}
          >
            <p className="text-xs text-[#94A3B8]">Drop a NIfTI volume or a multi-slice DICOM series. Maximum {MAX_MB} MB.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={clinical.btn} disabled={busy} onClick={() => fileInputRef.current?.click()}>
                Browse files
              </button>
              <button type="button" className={clinical.btnQuiet} disabled={busy} onClick={onSample}>
                Load sample MRI
              </button>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              multiple
              accept=".nii,.nii.gz,.dcm,application/gzip,application/octet-stream"
              onChange={(event) => {
                if (event.target.files) uploadFiles(event.target.files);
                event.target.value = "";
              }}
            />
          </div>
          {busy && progress > 0 && (
            <div className="mt-2 h-1.5 overflow-hidden bg-[#101820]" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full bg-[#22C7A9] transition-all" style={{ width: `${progress}%` }} />
            </div>
          )}
          {uploadError && (
            <p className="mt-2 text-xs text-red-200" role="alert">
              {uploadError}
            </p>
          )}
        </div>
        <div className={`${clinical.inset} p-3 text-xs`}>
          <h2 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#94A3B8]">Active import</h2>
          {scanId ? (
            <dl className="mt-2 space-y-1.5">
              <Row label="Study ID" value={scanId} />
              <Row label="File" value={String(meta?.filename ?? "—")} />
              <Row label="File size" value={typeof meta?.size_bytes === "number" ? `${(meta.size_bytes / (1024 * 1024)).toFixed(1)} MB` : "—"} />
              <Row label="Modality" value={String(meta?.modality ?? "Not recorded")} />
              <Row label="Format" value={String(meta?.format ?? "—").toUpperCase()} />
              <Row label="Orientation" value={Array.isArray(meta?.orientation) ? meta.orientation.join(" · ") : "Not recorded"} />
              <Row label="Shape" value={JSON.stringify(meta?.shape ?? "—")} />
              <Row label="Voxel size (mm)" value={JSON.stringify(meta?.voxel_size_mm ?? "—")} />
              <div className="pt-2">
                <button type="button" className={clinical.btnQuiet} disabled={busy} onClick={() => gtInputRef.current?.click()}>
                  {gtLinked ? "Replace ground-truth labels" : "Attach ground-truth labels"}
                </button>
                <input
                  ref={gtInputRef}
                  type="file"
                  className="hidden"
                  accept=".nii,.nii.gz,application/gzip"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) onGroundTruth(file);
                    event.target.value = "";
                  }}
                />
              </div>
              <button type="button" className={`${clinical.btn} mt-2`} onClick={() => navigate(`/results?scan=${scanId}`)}>
                Open in workspace
              </button>
            </dl>
          ) : (
            <p className="mt-2 text-[#64748B]">No study imported in this session.</p>
          )}
        </div>
      </section>

      {dicomSeries && (
        <section className={`${clinical.panel} p-3`}>
          <h2 className="text-xs font-semibold">Select DICOM series</h2>
          <div className="mt-2 grid gap-2 md:grid-cols-2">
            {dicomSeries.map((series) => (
              <button
                key={series.series_uid}
                type="button"
                className={`${clinical.inset} px-3 py-2 text-left hover:border-[#22C7A9]/50`}
                onClick={() => finalizeSeries(series.series_uid)}
                disabled={busy}
              >
                <span className="block text-xs text-[#F1F5F9]">{series.series_description || "Unnamed series"}</span>
                <span className="text-[11px] text-[#94A3B8]">
                  {series.slice_count} slices · {series.modality || "MR"}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {preview.length > 0 && (
        <section className={`${clinical.panel} p-3`}>
          <h2 className="text-xs font-semibold">Slice previews</h2>
          <p className="mt-1 text-[11px] text-[#94A3B8]">Display-normalized PNGs for orientation check. Window and level are applied in the study workspace.</p>
          <div className="mt-2 grid grid-cols-3 gap-2 md:grid-cols-6">
            {preview.map((src) => (
              <img key={src} src={src} alt="MRI slice preview" className="border border-white/10 bg-black" />
            ))}
          </div>
        </section>
      )}

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Stored studies</h2>
          <button type="button" className={clinical.btnQuiet} onClick={reload}>
            Refresh
          </button>
        </div>
        {error && (
          <p className="border border-red-400/30 bg-red-950/40 px-3 py-2 text-xs text-red-100" role="alert">
            {error}
          </p>
        )}
        {loading ? (
          <div className={`${clinical.panel} px-3 py-8 text-center text-xs text-[#94A3B8]`} role="status">
            Loading studies…
          </div>
        ) : (
          <ClinicalStudiesTable scans={scans} />
        )}
      </section>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-[#64748B]">{label}</dt>
      <dd className="truncate text-right font-mono text-[#F1F5F9]">{value}</dd>
    </div>
  );
}
