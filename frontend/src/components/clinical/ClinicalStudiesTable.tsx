import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { deleteScan, type ScanSummary } from "@/lib/api";
import { clinical } from "@/components/clinical/clinicalStyles";
import { useClinicalUi } from "@/components/clinical/clinicalUi";
import { deleteRadiologistNotes } from "@/components/clinical/clinicalNotes";

type SortKey = "patient" | "study" | "type" | "date" | "status";
type StatusFilter = "all" | "not_analyzed" | "pending_review";

function scanType(scan: ScanSummary) {
  const format = scan.format === "dicom" ? "DICOM" : scan.format === "nifti" ? "NIfTI" : "MRI";
  return scan.application_type ? `${format} · ${scan.application_type}` : format;
}

function statusOf(scan: ScanSummary) {
  return scan.last_job_id ? "Pending review" : "Not analyzed";
}

function scanDate(scan: ScanSummary) {
  const raw = scan.study_date;
  if (raw && /^\d{8}$/.test(raw)) {
    const parsed = new Date(`${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}T00:00:00`);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date(scan.uploaded_at);
}

export function ClinicalStudiesTable({
  scans,
  limit,
  showControls = true,
}: {
  scans: ScanSummary[];
  limit?: number;
  showControls?: boolean;
}) {
  const navigate = useNavigate();
  const { confirm, notify } = useClinicalUi();
  const [deleting, setDeleting] = useState<string>();
  const [deletedIds, setDeletedIds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [format, setFormat] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("date");
  const [sortAsc, setSortAsc] = useState(false);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = scans.filter((scan) => {
      if (deletedIds.includes(scan.scan_id)) return false;
      if (status === "not_analyzed" && scan.last_job_id) return false;
      if (status === "pending_review" && !scan.last_job_id) return false;
      if (format !== "all" && (scan.format ?? "") !== format) return false;
      const date = scanDate(scan);
      if (dateFrom && date < new Date(`${dateFrom}T00:00:00`)) return false;
      if (dateTo && date > new Date(`${dateTo}T23:59:59`)) return false;
      if (!q) return true;
      return [scan.scan_id, scan.filename, scan.patient_id, scan.application_type]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(q));
    });
    const sorted = [...filtered].sort((a, b) => {
      const dir = sortAsc ? 1 : -1;
      if (sortKey === "date") {
        return (scanDate(a).getTime() - scanDate(b).getTime()) * dir;
      }
      const left =
        sortKey === "patient"
          ? a.patient_id ?? ""
          : sortKey === "study"
            ? a.scan_id
            : sortKey === "type"
              ? scanType(a)
              : statusOf(a);
      const right =
        sortKey === "patient"
          ? b.patient_id ?? ""
          : sortKey === "study"
            ? b.scan_id
            : sortKey === "type"
              ? scanType(b)
              : statusOf(b);
      return left.localeCompare(right) * dir;
    });
    return limit ? sorted.slice(0, limit) : sorted;
  }, [scans, query, status, format, dateFrom, dateTo, sortKey, sortAsc, limit, deletedIds]);

  const removeStudy = async (scan: ScanSummary) => {
    const accepted = await confirm({
      title: "Delete stored study?",
      body: `This permanently deletes study ${scan.scan_id}, its analysis outputs, and generated reports from local storage.`,
      confirmLabel: "Delete study",
      tone: "danger",
    });
    if (!accepted) return;
    setDeleting(scan.scan_id);
    try {
      const result = await deleteScan(scan.scan_id);
      deleteRadiologistNotes(result.deleted_job_ids);
      setDeletedIds((current) => [...current, scan.scan_id]);
      notify("Study and associated analysis files deleted.");
    } catch {
      notify("Study deletion failed. Refresh the archive and try again.", "error");
    } finally {
      setDeleting(undefined);
    }
  };

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((value) => !value);
    else {
      setSortKey(key);
      setSortAsc(key !== "date");
    }
  };

  const header = (key: SortKey, label: string) => (
    <th scope="col" className="px-2 py-2 text-left font-medium">
      <button
        type="button"
        className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#94A3B8] hover:text-[#F1F5F9]"
        onClick={() => toggleSort(key)}
      >
        {label}
        {sortKey === key ? (sortAsc ? " ↑" : " ↓") : ""}
      </button>
    </th>
  );

  return (
    <div className={`${clinical.panel} min-w-0`}>
      {showControls && (
        <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-3 py-2">
          <label className="sr-only" htmlFor="study-search">
            Search studies
          </label>
          <input
            id="study-search"
            className={`${clinical.input} w-full sm:w-64`}
            placeholder="Search study ID, file, or patient ID"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <select
            aria-label="Filter by analysis status"
            className={clinical.input}
            value={status}
            onChange={(event) => setStatus(event.target.value as StatusFilter)}
          >
            <option value="all">All statuses</option>
            <option value="not_analyzed">Not analyzed</option>
            <option value="pending_review">Pending review</option>
          </select>
          <label className="flex items-center gap-1 text-[10px] text-[#94A3B8]">
            From <input aria-label="Study date from" type="date" className={clinical.input} value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} />
          </label>
          <label className="flex items-center gap-1 text-[10px] text-[#94A3B8]">
            To <input aria-label="Study date to" type="date" className={clinical.input} value={dateTo} onChange={(event) => setDateTo(event.target.value)} />
          </label>
          <select
            aria-label="Filter by scan format"
            className={clinical.input}
            value={format}
            onChange={(event) => setFormat(event.target.value)}
          >
            <option value="all">All formats</option>
            <option value="nifti">NIfTI</option>
            <option value="dicom">DICOM</option>
          </select>
          <span className="ml-auto text-[11px] text-[#94A3B8]">
            {rows.length} shown
          </span>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] border-collapse text-xs">
          <caption className="sr-only">MRI studies stored by the local NeuroScan service</caption>
          <thead className="bg-[#17232F]">
            <tr>
              {header("patient", "Patient ID")}
              {header("study", "Study ID")}
              {header("type", "Scan type")}
              {header("date", "Scan date")}
              {header("status", "Analysis status")}
              <th scope="col" className="px-2 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.12em] text-[#94A3B8]">
                Priority
              </th>
          <th scope="col" className="px-2 py-2 text-right text-[10px] font-semibold uppercase tracking-[0.12em] text-[#94A3B8]">
                Action
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-[#94A3B8]">
                  {scans.length === 0
                    ? "No studies are stored on the server."
                    : "No studies match the current search or filters."}
                </td>
              </tr>
            )}
            {rows.map((scan) => {
              const completed = Boolean(scan.last_job_id);
              const studyDate = scanDate(scan);
              const when = Number.isNaN(studyDate.getTime())
                ? "—"
                : studyDate.toLocaleString();
              return (
                <tr key={scan.scan_id} className="border-t border-white/5 hover:bg-white/[0.03]">
                  <td className="px-2 py-2 font-mono text-[#94A3B8]">{scan.patient_id || "—"}</td>
                  <td className="px-2 py-2 font-mono text-[#F1F5F9]">{scan.scan_id}</td>
                  <td className="px-2 py-2 text-[#F1F5F9]">{scan.modality ? `${scan.modality} · ` : ""}{scanType(scan)}</td>
                  <td className="px-2 py-2 text-[#94A3B8]">{when}</td>
                  <td className="px-2 py-2">
                    <span
                      className={`inline-flex rounded-sm border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                        completed
                          ? "border-amber-400/40 bg-amber-500/10 text-amber-200"
                          : "border-[#55A6D9]/40 bg-[#55A6D9]/10 text-[#55A6D9]"
                      }`}
                    >
                      {statusOf(scan)}
                    </span>
                  </td>
                  <td className="px-2 py-2 text-[#64748B]">Unassigned</td>
                  <td className="px-2 py-2 text-right">
                    <div className="flex justify-end gap-1">
                    <button
                      type="button"
                      className={clinical.btn}
                      onClick={() => navigate(`/results?scan=${encodeURIComponent(scan.scan_id)}`)}
                    >
                      View study
                    </button>
                    <button
                      type="button"
                      className={clinical.btnDanger}
                      disabled={deleting === scan.scan_id}
                      onClick={() => void removeStudy(scan)}
                      aria-label={`Delete study ${scan.scan_id}`}
                    >
                      {deleting === scan.scan_id ? "Deleting…" : "Delete"}
                    </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="border-t border-white/10 px-3 py-2 text-[10px] leading-relaxed text-[#64748B]">
        Patient ID and priority are shown only when the archive records them. The archive does not currently provide a priority field, so priority remains unassigned.
      </p>
    </div>
  );
}
