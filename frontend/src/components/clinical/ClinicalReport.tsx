import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ClinicalWorkstationPanel } from "@/components/clinical/ClinicalWorkstationPanel";
import { loadRadiologistNotes, saveRadiologistNotes } from "@/components/clinical/clinicalNotes";
import { clinical } from "@/components/clinical/clinicalStyles";
import { downloadMeasurementsCsv } from "@/components/clinical/measurementsCsv";
import { useClinicalUi } from "@/components/clinical/clinicalUi";
import { useSession } from "@/context/SessionContext";
import { absoluteApiUrl, apiErrorMessage, fetchJob, fetchScan, type ScanDetail, type SegmentationResponse } from "@/lib/api";

export function ClinicalReport() {
  const { segmentation, upload, setSegmentation } = useSession();
  const { notify } = useClinicalUi();
  const [params] = useSearchParams();
  const scanId = params.get("scan") || segmentation?.scan_id || upload?.scan_id;
  const [storedReport, setStoredReport] = useState<SegmentationResponse>();
  const [study, setStudy] = useState<ScanDetail>();
  const [loadError, setLoadError] = useState<string>();
  const [observations, setObservations] = useState("");
  const [impression, setImpression] = useState("");
  const [savedAt, setSavedAt] = useState<string>();

  const report = segmentation?.scan_id === scanId ? segmentation : storedReport;

  useEffect(() => {
    if (!scanId) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- clear stale request errors before loading this study.
    setLoadError(undefined);
    fetchScan(scanId)
      .then(async (detail) => {
        if (cancelled) return;
        setStudy(detail);
        const jobId = detail.last_job_id;
        if (!jobId || segmentation?.scan_id === scanId) return;
        const result = await fetchJob(jobId);
        if (!cancelled && result.scan_id === scanId) {
          setStoredReport(result);
          setSegmentation(result);
        }
      })
      .catch((err) => {
        if (!cancelled) setLoadError(apiErrorMessage(err, "Report study could not be loaded."));
      });
    return () => { cancelled = true; };
  }, [scanId, segmentation?.scan_id, setSegmentation]);

  useEffect(() => {
    if (!report?.job_id) return;
    const notes = loadRadiologistNotes(report.job_id);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate the editor from workstation-local notes.
    setObservations(notes.observations);
    setImpression(notes.impression);
    setSavedAt(notes.updatedAt);
  }, [report?.job_id]);

  if (!report) {
    return (
      <div className="p-4">
        <div className={`${clinical.panel} px-4 py-10 text-center`}>
          <p className="text-sm text-[#F1F5F9]">{loadError || "No analysis is available to report."}</p>
          <p className="mt-1 text-xs text-[#94A3B8]">Open a study and run analysis before drafting a report.</p>
          <Link to="/results" className={`${clinical.btn} mt-3`}>
            Open AI analysis
          </Link>
        </div>
      </div>
    );
  }

  const spatial = report.spatial;
  const detected = report.regions.filter((region) => (region.label_id ?? 0) !== 0 && region.volume_voxels > 0);
  const modelConfidence =
    spatial?.confidence_source === "model_softmax_mean" && typeof spatial.confidence === "number"
      ? spatial.confidence
      : undefined;
  const reportDate = savedAt ? new Date(savedAt) : new Date();

  const save = () => {
    const notes = saveRadiologistNotes(report.job_id, { observations, impression });
    setSavedAt(notes.updatedAt);
    notify("Radiologist notes saved on this workstation.");
  };

  return (
    <div className="space-y-3 p-3 md:p-4 print:bg-white print:p-0 print:text-black">
      <div className="flex flex-wrap items-end justify-between gap-2 print:hidden">
        <div>
          <p className={clinical.label}>Reporting</p>
          <h1 className="text-lg font-semibold tracking-tight">Clinical report</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={clinical.btnQuiet} onClick={save}>
            Save notes
          </button>
          <button type="button" className={clinical.btn} onClick={() => window.print()}>
            Export PDF
          </button>
          <button type="button" className={clinical.btnQuiet} onClick={() => downloadMeasurementsCsv(report)}>
            Export CSV
          </button>
          {report.report_pdf_url && (
            <a className={clinical.btnQuiet} href={absoluteApiUrl(report.report_pdf_url)} download>
              Download model PDF
            </a>
          )}
        </div>
      </div>

      <article className={`${clinical.panel} p-4 print:border-0 print:bg-white`}>
        <header className="border-b border-white/10 pb-3 print:border-slate-300">
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#55A6D9] print:text-slate-600">
            NeuroScan-AI · Assistive MRI report
          </p>
          <h2 className="mt-1 text-base font-semibold">Study report</h2>
          <p className="mt-1 text-[11px] text-[#94A3B8] print:text-slate-600">
            AI output is listed separately from radiologist observations and is not a confirmed diagnosis.
          </p>
        </header>

        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <section>
            <h3 className={clinical.label}>Patient information</h3>
            <dl className="mt-2 space-y-1 text-xs">
              <Line label="Patient ID" value={study?.patient_id || "Not recorded"} />
              <Line label="Source file" value={upload?.filename || "—"} />
            </dl>
          </section>
          <section>
            <h3 className={clinical.label}>Study information</h3>
            <dl className="mt-2 space-y-1 text-xs">
              <Line label="Study ID" value={report.scan_id} />
              <Line label="Job ID" value={report.job_id} />
              <Line label="Application" value={report.application_type || "—"} />
              <Line label="Scan date" value={study?.study_date || (study?.uploaded_at ? new Date(study.uploaded_at).toLocaleString() : "—")} />
              <Line label="Report date" value={reportDate.toLocaleString()} />
            </dl>
          </section>
        </div>

        <section className="mt-4">
          <h3 className={clinical.label}>AI analysis findings</h3>
          <p className="mt-1 text-[11px] text-[#94A3B8] print:text-slate-600">
            Generated by the segmentation model. Not a signed diagnostic impression.
          </p>
          {report.clinical_workstation ? (
            <div className="mt-2">
              <ClinicalWorkstationPanel data={report.clinical_workstation} />
            </div>
          ) : (
            <p className="mt-2 text-xs text-[#94A3B8]">No workstation summary was returned for this job.</p>
          )}
          <dl className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
            <Line label="Model" value={report.model_name || report.model_id || "—"} />
            <Line
              label="Model confidence"
              value={modelConfidence != null ? `${(modelConfidence * 100).toFixed(1)}% mean softmax` : "Not returned"}
            />
            <Line label="Affected region estimate" value={spatial?.affected_region || "—"} />
            <Line
              label="Segmented volume"
              value={spatial?.tumor_volume_cm3 != null ? `${spatial.tumor_volume_cm3} cm³` : "—"}
            />
          </dl>
        </section>

        <section className="mt-4">
          <h3 className={clinical.label}>Segmentation summary</h3>
          {detected.length === 0 ? (
            <p className="mt-2 text-xs text-[#94A3B8]">No non-zero labeled regions were returned.</p>
          ) : (
            <table className="mt-2 w-full border-collapse text-xs">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-[0.12em] text-[#94A3B8]">
                  <th className="py-1">Region</th>
                  <th className="py-1">Voxels</th>
                  <th className="py-1">Volume</th>
                </tr>
              </thead>
              <tbody>
                {detected.map((region) => (
                  <tr key={`${region.label_id ?? region.region}`} className="border-t border-white/10 print:border-slate-200">
                    <td className="py-1">{region.region}</td>
                    <td className="py-1 font-mono">{region.volume_voxels.toLocaleString()}</td>
                    <td className="py-1 font-mono">{region.volume_cm3 != null ? `${region.volume_cm3} cm³` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="mt-4">
          <h3 className={clinical.label}>Radiologist observations</h3>
          <p className="mt-1 text-[11px] text-[#94A3B8] print:hidden">Entered locally. Not generated by the model.</p>
          <textarea
            className={`${clinical.input} mt-2 h-28 w-full resize-y py-2 print:hidden`}
            value={observations}
            onChange={(event) => setObservations(event.target.value)}
            placeholder="Document reviewed observations. Leave blank if not yet reviewed."
          />
          <p className="mt-2 hidden whitespace-pre-wrap text-sm print:block">
            {observations.trim() || "No radiologist observations recorded."}
          </p>
        </section>

        <section className="mt-4">
          <h3 className={clinical.label}>Impression</h3>
          <textarea
            className={`${clinical.input} mt-2 h-24 w-full resize-y py-2 print:hidden`}
            value={impression}
            onChange={(event) => setImpression(event.target.value)}
            placeholder="Radiologist impression. Do not copy AI output here unless you have reviewed it."
          />
          <p className="mt-2 hidden whitespace-pre-wrap text-sm print:block">
            {impression.trim() || "No radiologist impression recorded."}
          </p>
        </section>
      </article>
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-[#64748B] print:text-slate-500">{label}</dt>
      <dd className="text-right text-[#F1F5F9] print:text-black">{value}</dd>
    </div>
  );
}
