import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Contrast,
  Crosshair,
  Hand,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { ClinicalWorkstationPanel } from "@/components/clinical/ClinicalWorkstationPanel";
import { clinical } from "@/components/clinical/clinicalStyles";
import { downloadMeasurementsCsv } from "@/components/clinical/measurementsCsv";
import { useClinicalUi } from "@/components/clinical/clinicalUi";
import { useSession } from "@/context/SessionContext";
import {
  absoluteApiUrl,
  apiErrorMessage,
  fetchJob,
  fetchScan,
  runSegmentation,
  type ScanDetail,
} from "@/lib/api";
import { defaultVisibleLabels, fallbackLegendFromRegions, rgbCss } from "@/lib/segmentationRegions";
import {
  NiiVueMprViewer,
  type MprInteraction,
  type MprLayout,
  type MprViewerHandle,
} from "@/components/visualization/NiiVueMprViewer";

const layouts: { id: MprLayout; label: string }[] = [
  { id: "multiplanar", label: "4-up" },
  { id: "axial", label: "Axial" },
  { id: "coronal", label: "Coronal" },
  { id: "sagittal", label: "Sagittal" },
];

export function ClinicalWorkspace() {
  const [params] = useSearchParams();
  const { upload, segmentation, setSegmentation, applicationType } = useSession();
  const { notify, confirm } = useClinicalUi();
  const scanId = params.get("scan") || upload?.scan_id;
  const viewerRef = useRef<MprViewerHandle>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [detail, setDetail] = useState<ScanDetail>();
  const [detailError, setDetailError] = useState<string>();
  const [detailLoading, setDetailLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string>();
  const [layout, setLayout] = useState<MprLayout>("multiplanar");
  const [interaction, setInteraction] = useState<MprInteraction>("crosshair");
  const [brightness, setBrightness] = useState(0);
  const [contrast, setContrast] = useState(1);
  const [showMri, setShowMri] = useState(true);
  const [analysisView, setAnalysisView] = useState<"original" | "mask" | "overlay">("overlay");
  const [overlayOpacity, setOverlayOpacity] = useState(0.65);
  const [sliceIndex, setSliceIndex] = useState(0);
  const [sliceTotal, setSliceTotal] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [visibleLabels, setVisibleLabels] = useState<Record<number, boolean>>({});
  const [redTumorHighlight, setRedTumorHighlight] = useState(false);
  const [voxel, setVoxel] = useState<string>("—");
  const [fullscreen, setFullscreen] = useState(false);

  const analysis = segmentation?.scan_id === scanId ? segmentation : undefined;

  useEffect(() => {
    if (!scanId) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- start the request's visible loading state.
    setDetailLoading(true);
    setDetailError(undefined);
    fetchScan(scanId)
      .then((data) => {
        if (!cancelled) setDetail(data);
      })
      .catch((err) => {
        if (!cancelled) setDetailError(apiErrorMessage(err, "Study metadata could not be loaded."));
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [scanId]);

  useEffect(() => {
    const jobId = detail?.last_job_id;
    if (!scanId || !jobId || segmentation?.scan_id === scanId) return;
    let cancelled = false;
    fetchJob(jobId)
      .then((result) => {
        if (!cancelled && result.scan_id === scanId) setSegmentation(result);
      })
      .catch(() => {
        if (!cancelled) notify("Stored analysis for this study could not be reloaded.", "error");
      });
    return () => {
      cancelled = true;
    };
  }, [detail?.last_job_id, notify, scanId, segmentation?.scan_id, setSegmentation]);

  const regionLegend = useMemo(() => {
    if (analysis?.region_legend?.length) return analysis.region_legend;
    if (analysis?.regions?.length) return fallbackLegendFromRegions(analysis.regions);
    return [];
  }, [analysis]);

  const tumorHighlightLabels = useMemo(
    () => regionLegend
      .filter((entry) => entry.label_id > 0 && (entry.kind === "tumor_subregion" || /tumou?r|edema|necrosis|lesion/i.test(`${entry.name} ${entry.short_name}`)))
      .map((entry) => entry.label_id),
    [regionLegend],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initialize overlay visibility when model output changes.
    if (analysis?.job_id && regionLegend.length) {
      setVisibleLabels(defaultVisibleLabels(regionLegend));
      setRedTumorHighlight(tumorHighlightLabels.length > 0);
      setAnalysisView("overlay");
    }
  }, [analysis?.job_id, regionLegend, tumorHighlightLabels]);

  const volumeUrl = scanId ? absoluteApiUrl(analysis?.volume_url || `/api/scans/${scanId}/volume`) : undefined;
  const maskUrl = analysis?.mask_url ? absoluteApiUrl(analysis.mask_url) : undefined;
  const spatial = analysis?.spatial;
  const modelConfidence =
    spatial?.confidence_source === "model_softmax_mean" && typeof spatial.confidence === "number"
      ? spatial.confidence
      : undefined;
  const detected =
    analysis?.regions.filter((region) => (region.label_id ?? 0) !== 0 && region.volume_voxels > 0) ?? [];

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      const current = viewerRef.current?.getSliceInfo();
      const index = current?.index ?? sliceIndex;
      const total = current?.total ?? sliceTotal;
      if (index >= total - 1) {
        setPlaying(false);
        return;
      }
      const next = index + 1;
      viewerRef.current?.setSlice(next);
      setSliceIndex(next);
    }, 180);
    return () => window.clearInterval(timer);
  }, [playing, sliceIndex, sliceTotal]);

  const applyWindow = (nextBrightness: number, nextContrast: number) => {
    setBrightness(nextBrightness);
    setContrast(nextContrast);
    viewerRef.current?.setWindow(nextBrightness, nextContrast);
  };

  const changeSlice = (index: number) => {
    const next = Math.max(0, Math.min(sliceTotal - 1, Math.round(index)));
    viewerRef.current?.setSlice(next);
    setSliceIndex(next);
    syncVoxel();
  };

  const syncVoxel = () => {
    const vox = viewerRef.current?.getVoxel();
    setVoxel(vox ? vox.map((value) => Math.round(value)).join(", ") : "—");
  };

  const run = async () => {
    if (!scanId) return;
    const accepted = await confirm({
      title: "Run AI analysis",
      body: "This starts assistive segmentation for the selected study. The result is not a diagnosis and requires radiologist review.",
      confirmLabel: "Run analysis",
    });
    if (!accepted) return;
    setRunning(true);
    setRunError(undefined);
    try {
      const result = await runSegmentation(scanId, detail?.application_type || applicationType, "clinical");
      setSegmentation(result);
      setDetail((current) => (current ? {
        ...current,
        last_job_id: result.job_id,
        analysis_completed_at: typeof result.created_at === "string" ? result.created_at : null,
        report_generated: Boolean(result.report_pdf_url || result.report_url),
      } : current));
      notify("Analysis finished. Review the overlay before reporting.");
    } catch (err) {
      const message = apiErrorMessage(err, "Segmentation failed");
      setRunError(message);
      notify(message, "error");
    } finally {
      setRunning(false);
    }
  };

  const toggleFullscreen = async () => {
    const node = stageRef.current;
    if (!node) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      setFullscreen(false);
      return;
    }
    await node.requestFullscreen();
    setFullscreen(true);
  };

  if (!scanId) {
    return (
      <div className="p-4">
        <div className={`${clinical.panel} px-4 py-10 text-center`}>
          <p className="text-sm text-[#F1F5F9]">No study is open.</p>
          <p className="mt-1 text-xs text-[#94A3B8]">Import or select a study from the archive to open the viewer.</p>
          <Link to="/analyze" className={`${clinical.btn} mt-3`}>
            Go to patient studies
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="grid min-h-0 flex-1 xl:grid-cols-[minmax(0,1fr)_248px]">
        <section ref={stageRef} className="flex min-h-[460px] min-w-0 flex-col bg-[#101820] xl:min-h-0">
          <div className="flex min-h-8 flex-wrap items-center gap-x-4 gap-y-1 border-b border-white/10 bg-[#101820] px-3 py-1.5 text-[10px]">
            <span className="text-[#94A3B8]">PATIENT <b className="ml-1 font-medium text-[#F1F5F9]">{detail?.patient_id || "—"}</b></span>
            <span className="text-[#94A3B8]">STUDY <b className="ml-1 font-mono font-medium text-[#F1F5F9]">{scanId}</b></span>
            <span className="text-[#94A3B8]">MODALITY <b className="ml-1 font-medium text-[#F1F5F9]">{detail?.modality || detail?.format?.toUpperCase() || "Not recorded"}</b></span>
            <span className="text-[#94A3B8]">DATE <b className="ml-1 font-medium text-[#F1F5F9]">{detail?.study_date && /^\d{8}$/.test(detail.study_date) ? `${detail.study_date.slice(0, 4)}-${detail.study_date.slice(4, 6)}-${detail.study_date.slice(6, 8)}` : detail?.uploaded_at ? new Date(detail.uploaded_at).toLocaleDateString() : "—"}</b></span>
            {detailLoading && <span className="text-[#55A6D9]" role="status">Loading study…</span>}
            {detailError && <span className="text-red-200" role="alert">{detailError}</span>}
            {detail?.clinical_history?.trim() && <span className="min-w-0 flex-1 truncate text-[#94A3B8]" title={detail.clinical_history}>HISTORY <b className="font-normal text-[#F1F5F9]">{detail.clinical_history}</b></span>}
          </div>
          <div className="flex flex-wrap items-center gap-1 border-b border-white/10 bg-[#17232F] px-2 py-1.5">
            {layouts.map((item) => (
              <button
                key={item.id}
                type="button"
                className={layout === item.id ? clinical.btn : clinical.btnQuiet}
                onClick={() => setLayout(item.id)}
              >
                {item.label}
              </button>
            ))}
            {analysis && (
              <select
                aria-label="MRI display mode"
                className={clinical.input}
                value={analysisView}
                onChange={(event) => setAnalysisView(event.target.value as typeof analysisView)}
              >
                <option value="original">Original MRI</option>
                <option value="mask">Segmentation mask</option>
                <option value="overlay">MRI + overlay</option>
              </select>
            )}
            <span className="mx-1 hidden h-4 w-px bg-white/10 sm:inline" />
            <IconButton label="Zoom out" onClick={() => viewerRef.current?.zoomBy(0.9)}>
              <ZoomOut className="h-3.5 w-3.5" />
            </IconButton>
            <IconButton label="Zoom in" onClick={() => viewerRef.current?.zoomBy(1.1)}>
              <ZoomIn className="h-3.5 w-3.5" />
            </IconButton>
            <IconButton
              label="Pan"
              pressed={interaction === "pan"}
              onClick={() => {
                setInteraction("pan");
                viewerRef.current?.setInteraction("pan");
              }}
            >
              <Hand className="h-3.5 w-3.5" />
            </IconButton>
            <IconButton
              label="Crosshair"
              pressed={interaction === "crosshair"}
              onClick={() => {
                setInteraction("crosshair");
                viewerRef.current?.setInteraction("crosshair");
              }}
            >
              <Crosshair className="h-3.5 w-3.5" />
            </IconButton>
            <IconButton
              label="Previous slice"
              onClick={() => {
                viewerRef.current?.nudgeSlice(-1);
                syncVoxel();
              }}
            >
              <span aria-hidden>−</span>
            </IconButton>
            <IconButton
              label="Next slice"
              onClick={() => {
                viewerRef.current?.nudgeSlice(1);
                syncVoxel();
              }}
            >
              <span aria-hidden>+</span>
            </IconButton>
            <span className="px-1 font-mono text-[10px] text-[#94A3B8]">Voxel {voxel}</span>
            <button
              type="button"
              className={`${clinical.btnQuiet} ml-auto`}
              onClick={() => {
                viewerRef.current?.resetView();
                setBrightness(0);
                setContrast(1);
                setInteraction("crosshair");
                setVoxel("—");
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset view
            </button>
            <IconButton label={fullscreen ? "Exit fullscreen" : "Fullscreen"} onClick={toggleFullscreen}>
              {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </IconButton>
          </div>
          <div className="flex flex-wrap items-center gap-3 border-b border-white/10 px-3 py-1.5 text-[11px] text-[#94A3B8]">
            <span className={clinical.label}>Window / level</span>
            {analysis && (
              <label className="flex items-center gap-2">
                Overlay opacity
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={overlayOpacity}
                  aria-label="Segmentation overlay opacity"
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    setOverlayOpacity(value);
                    viewerRef.current?.setOverlayOpacity(value);
                  }}
                  className="accent-[#22C7A9]"
                />
              </label>
            )}
            <label className="flex items-center gap-2">
              <Contrast className="h-3.5 w-3.5 text-[#55A6D9]" aria-hidden />
              Brightness
              <input
                type="range"
                min={-1}
                max={1}
                step={0.05}
                value={brightness}
                aria-valuetext={`${brightness}`}
                onChange={(event) => applyWindow(Number(event.target.value), contrast)}
              />
            </label>
            <label className="flex items-center gap-2">
              Contrast
              <input
                type="range"
                min={0.4}
                max={2.4}
                step={0.05}
                value={contrast}
                aria-valuetext={`${contrast}`}
                onChange={(event) => applyWindow(brightness, Number(event.target.value))}
              />
            </label>
          </div>
          <div className="min-h-0 flex-1">
            {volumeUrl ? (
              <NiiVueMprViewer
                ref={viewerRef}
                volumeUrl={volumeUrl}
                layout={layout}
                tone="clinical"
                hideCaption
                show3DRender
                height="100%"
                className="h-full"
                regionLegend={regionLegend}
                visibleLabels={visibleLabels}
                tumorHighlightLabels={tumorHighlightLabels}
                showTumorHighlight={redTumorHighlight}
                overlayOpacity={overlayOpacity}
                showMri={analysisView === "mask" ? false : showMri}
                maskUrl={analysisView === "original" ? undefined : maskUrl}
                onReady={() => {
                  viewerRef.current?.setOverlayOpacity(overlayOpacity);
                  viewerRef.current?.setTumorHighlight(redTumorHighlight);
                  const info = viewerRef.current?.getSliceInfo();
                  if (info) {
                    setSliceTotal(info.total);
                    // Niivue can report the volume's last voxel before its first
                    // location event fires. Starting there hides most lesions;
                    // open on the volume center so the initial study view shows
                    // representative anatomy and keeps the tumor overlay in view.
                    const initialSlice = Math.floor(Math.max(1, info.total) / 2);
                    viewerRef.current?.setSlice(initialSlice);
                    setSliceIndex(initialSlice);
                  }
                }}
                onLocationChange={(point) => {
                  const info = viewerRef.current?.getSliceInfo();
                  if (info) {
                    setSliceTotal(info.total);
                    setSliceIndex(Math.max(0, Math.min(info.total - 1, info.index)));
                  }
                  setVoxel(point.map((value) => Math.round(value)).join(", "));
                }}
              />
            ) : null}
          </div>
          <div className="border-t border-white/10 bg-[#17232F] px-2 py-1.5">
            <div className="flex items-center gap-2">
              <p className={`${clinical.label} shrink-0`}>Slice timeline</p>
              <button type="button" className={clinical.btnQuiet} aria-label="Previous slice" onClick={() => changeSlice(Math.max(0, sliceIndex - 1))}>‹</button>
              <button type="button" className={clinical.btnQuiet} aria-label={playing ? "Pause slice playback" : "Play slice playback"} onClick={() => setPlaying((value) => !value)}>
                {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              </button>
              <button type="button" className={clinical.btnQuiet} aria-label="Next slice" onClick={() => changeSlice(Math.min(sliceTotal - 1, sliceIndex + 1))}>›</button>
              <span className="ml-auto whitespace-nowrap font-mono text-[10px] text-[#94A3B8]">{sliceIndex + 1} / {sliceTotal}</span>
            </div>
            <div className="relative mt-1 h-8 border-x border-white/10 bg-[#101820]" style={{ backgroundImage: "repeating-linear-gradient(to right, transparent 0, transparent 19px, rgba(148,163,184,.16) 20px)" }}>
              <input
                type="range"
                min={0}
                max={Math.max(0, sliceTotal - 1)}
                value={Math.min(sliceIndex, Math.max(0, sliceTotal - 1))}
                aria-label="MRI slice timeline"
                aria-valuetext={`Slice ${sliceIndex + 1} of ${sliceTotal}`}
                onChange={(event) => changeSlice(Number(event.target.value))}
                className="relative z-10 h-full w-full cursor-pointer accent-[#22C7A9]"
              />
            </div>
          </div>
          {detail?.preview_slices && detail.preview_slices.length > 0 && (
            <div className="border-t border-white/10 bg-[#101820] px-2 py-1.5">
              <div className="mb-1 flex items-center justify-between">
                <p className={clinical.label}>MRI volume thumbnails</p>
                <span className="font-mono text-[10px] text-[#94A3B8]">{sliceIndex + 1} / {sliceTotal}</span>
              </div>
              <div className="flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="MRI slice thumbnails">
                {detail.preview_slices.map((path, index) => {
                  const slice = Number(path.match(/_z(\d+)\.png(?:\?|$)/)?.[1] ?? index);
                  const active = slice === sliceIndex;
                  return (
                    <button
                      key={path}
                      type="button"
                      aria-label={`Show axial slice ${slice + 1}`}
                      aria-pressed={active}
                      onClick={() => changeSlice(slice)}
                      className={`shrink-0 border p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#22C7A9] ${active ? "border-[#22C7A9]" : "border-white/10 hover:border-[#55A6D9]/70"}`}
                    >
                      <img src={absoluteApiUrl(path)} alt="" loading="lazy" className="h-12 w-16 object-contain bg-black" />
                      <span className="block text-center font-mono text-[9px] text-[#94A3B8]">{slice + 1}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        <aside className="min-h-0 overflow-auto border-t border-white/10 bg-[#101820] p-2.5 xl:border-l xl:border-t-0">
          <div className="flex items-center justify-between gap-2">
            <p className={clinical.label}>Annotations</p>
            <StatusBadge
              label={running ? "Processing" : analysis ? analysis.status || "Completed" : "Not run"}
              tone={running ? "active" : analysis ? "done" : "idle"}
            />
          </div>
          <button type="button" className={`${clinical.btn} mt-3 w-full`} disabled={running} onClick={run}>
            {running ? "Running analysis…" : analysis ? "Re-run analysis" : "Run analysis"}
          </button>
          <section className="mt-3 border border-white/10 bg-[#1D2B38] p-2.5">
            <p className={clinical.label}>Analysis status</p>
            <ol className="mt-2 space-y-2 text-[11px]">
              <li className="flex justify-between gap-2"><span className="text-[#94A3B8]">Study stored</span><time className="text-right text-[#F1F5F9]">{detail?.uploaded_at ? new Date(detail.uploaded_at).toLocaleString() : "Timestamp unavailable"}</time></li>
              <li className="flex justify-between gap-2"><span className="text-[#94A3B8]">Analysis</span><span className="text-right text-[#F1F5F9]">{running ? "Processing" : analysis ? `Completed${detail?.analysis_completed_at ? ` · ${new Date(detail.analysis_completed_at).toLocaleString()}` : ""}` : "Not run"}</span></li>
              <li className="flex justify-between gap-2"><span className="text-[#94A3B8]">PDF report</span><span className="text-right text-[#F1F5F9]">{detail?.report_generated ? "Available" : "Not available"}</span></li>
              <li className="flex justify-between gap-2"><span className="text-[#94A3B8]">Review status</span><span className="text-right text-amber-200">{analysis ? "Pending radiologist review" : "Awaiting analysis"}</span></li>
            </ol>
          </section>
          {runError && (
            <p className="mt-2 text-xs text-red-200" role="alert">
              {runError}
            </p>
          )}
          {!analysis && !running && (
            <p className="mt-3 text-xs leading-relaxed text-[#94A3B8]">
              No model output is stored for this study. The viewer shows the source MRI only.
            </p>
          )}
          {analysis && (
            <div className="mt-3 space-y-3">
              <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-[#55A6D9]">AI generated · review required</p>
              <dl className="space-y-1.5 text-xs">
                <Info label="Model" value={analysis.model_name || analysis.model_id || "—"} />
                <Info label="Checkpoint" value={analysis.checkpoint || "—"} />
                <Info
                  label="Processing"
                  value={
                    analysis.inference_ms != null
                      ? `${Math.round(analysis.inference_ms)} ms · ${analysis.device}`
                      : analysis.device || "—"
                  }
                />
                <Info
                  label="Confidence"
                  value={
                    modelConfidence != null
                      ? `${(modelConfidence * 100).toFixed(1)}% mean softmax`
                      : "Not returned by the model"
                  }
                />
              </dl>
              {analysis.model_fallback && analysis.model_fallback_reason && (
                <p className="border border-amber-400/30 bg-amber-950/30 px-2 py-1.5 text-[11px] text-amber-100">
                  {analysis.model_fallback_reason}
                </p>
              )}
              {analysis.clinical_workstation && <ClinicalWorkstationPanel data={analysis.clinical_workstation} />}
              <p className="border border-white/10 bg-[#1D2B38] px-2 py-1.5 text-[10px] leading-relaxed text-[#94A3B8]">
                Explainability maps are not produced by the configured inference pipeline.
              </p>
              <div>
                <p className={clinical.label}>Detected regions</p>
                {detected.length === 0 ? (
                  <p className="mt-1 text-xs text-[#94A3B8]">No labeled region with a non-zero volume was returned.</p>
                ) : (
                  <ul className="mt-1 space-y-1">
                    {detected.map((region) => (
                      <li
                        key={`${region.label_id ?? region.region}`}
                        className="flex items-center justify-between gap-2 border border-white/10 bg-[#1D2B38] px-2 py-1 text-[11px]"
                      >
                        <span>{region.region}</span>
                        <span className="font-mono text-[#94A3B8]">
                          {region.volume_voxels.toLocaleString()} vx
                          {region.volume_cm3 != null && region.volume_cm3 > 0 ? ` · ${region.volume_cm3} cm³` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {regionLegend.length > 0 && (
                <div>
                  <p className={clinical.label}>Segmentation overlay</p>
                  {tumorHighlightLabels.length > 0 && (
                    <label className="mt-1 flex items-center gap-2 text-xs text-[#F1F5F9]">
                      <input
                        type="checkbox"
                        checked={redTumorHighlight}
                        onChange={(event) => {
                          const enabled = event.target.checked;
                          setRedTumorHighlight(enabled);
                          if (enabled && analysisView === "original") setAnalysisView("overlay");
                          viewerRef.current?.setTumorHighlight(enabled);
                        }}
                      />
                      <span className="inline-block h-2.5 w-2.5 bg-red-500" aria-hidden="true" />
                      Tumor areas (red highlight)
                    </label>
                  )}
                  <label className="mt-1 flex items-center gap-2 text-xs text-[#F1F5F9]">
                    <input type="checkbox" checked={showMri} onChange={(event) => setShowMri(event.target.checked)} />
                    MRI underlay
                  </label>
                  <ul className="mt-1 space-y-1">
                    {regionLegend
                      .filter((entry) => entry.label_id !== 0)
                      .map((entry) => (
                        <li key={entry.label_id}>
                          <label className="flex items-center gap-2 text-xs text-[#F1F5F9]">
                            <input
                              type="checkbox"
                              checked={visibleLabels[entry.label_id] !== false}
                              onChange={(event) =>
                                setVisibleLabels((current) => ({
                                  ...current,
                                  [entry.label_id]: event.target.checked,
                                }))
                              }
                            />
                            <span
                              className="inline-block h-2.5 w-2.5"
                              style={{ background: rgbCss(entry.color_rgb) }}
                              aria-hidden
                            />
                            {entry.name}
                          </label>
                        </li>
                      ))}
                  </ul>
                </div>
              )}
              <Link to={`/report?scan=${encodeURIComponent(scanId)}`} className={`${clinical.btnQuiet} w-full`}>
                Open report
              </Link>
              <button type="button" className={`${clinical.btnQuiet} w-full`} onClick={() => downloadMeasurementsCsv(analysis)}>
                Export region measurements CSV
              </button>
            </div>
          )}
          <details className="mt-3 border border-white/10 bg-[#17232F] p-2">
            <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-[0.12em] text-[#94A3B8]">Study details</summary>
            <dl className="mt-2 space-y-2 text-xs">
              <Info label="File format" value={detail?.format?.toUpperCase() || "—"} />
              <Info label="Application" value={detail?.application_type || applicationType} />
              <Info label="Matrix" value={detail?.shape ? detail.shape.join(" × ") : "—"} />
              <Info label="Voxel spacing" value={detail?.voxel_size_mm ? detail.voxel_size_mm.map((n) => `${n} mm`).join(" × ") : "—"} />
              <Info label="Orientation" value={detail?.orientation?.join(" · ") || "Not recorded"} />
              {detail?.slice_count != null && <Info label="DICOM slices" value={String(detail.slice_count)} />}
              <div><dt className="text-[10px] uppercase tracking-[0.12em] text-[#64748B]">Clinical history</dt><dd className="mt-0.5 text-[#F1F5F9]">{detail?.clinical_history?.trim() || "Not recorded in study metadata."}</dd></div>
            </dl>
          </details>
        </aside>
      </div>
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[10px] uppercase tracking-[0.12em] text-[#64748B]">{label}</dt>
      <dd className="mt-0.5 break-all text-[#F1F5F9]">{value}</dd>
    </div>
  );
}

function StatusBadge({ label, tone }: { label: string; tone: "idle" | "active" | "done" }) {
  const color =
    tone === "done"
      ? "border-[#22C7A9]/40 text-[#22C7A9]"
      : tone === "active"
        ? "border-[#55A6D9]/40 text-[#55A6D9]"
        : "border-white/15 text-[#94A3B8]";
  return <span className={`rounded-sm border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${color}`}>{label}</span>;
}

function IconButton({
  label,
  pressed,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className={pressed ? clinical.btn : clinical.btnQuiet}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
