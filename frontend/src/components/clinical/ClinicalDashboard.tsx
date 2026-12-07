import { Link } from "react-router-dom";
import { ClinicalStudiesTable } from "@/components/clinical/ClinicalStudiesTable";
import { clinical } from "@/components/clinical/clinicalStyles";
import { useClinicalScans } from "@/components/clinical/useClinicalScans";

const cards = [
  {
    key: "studies",
    label: "Total studies",
    hint: "Studies stored in the backend archive",
  },
  {
    key: "completed",
    label: "Analyses completed",
    hint: "Studies with a saved segmentation job",
  },
  {
    key: "pending",
    label: "Pending reviews",
    hint: "Completed analyses awaiting human review",
  },
  {
    key: "reports",
    label: "Reports generated",
    hint: "Studies with a stored PDF report",
  },
] as const;

export function ClinicalDashboard() {
  const { scans, loading, error, reload, metrics } = useClinicalScans();
  const values: Record<(typeof cards)[number]["key"], number | string> = {
    studies: metrics.studies,
    pending: metrics.pending,
    completed: metrics.completed,
    reports: metrics.reports,
  };

  return (
    <div className="space-y-3 p-3 md:p-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className={clinical.label}>Overview</p>
          <h1 className="text-lg font-semibold tracking-tight">Clinical dashboard</h1>
        </div>
        <Link to="/analyze" className={clinical.btn}>
          Open patient studies
        </Link>
      </div>

      {error && (
        <div className="flex items-center justify-between gap-3 border border-red-400/30 bg-red-950/40 px-3 py-2 text-xs text-red-100" role="alert">
          <span>{error}</span>
          <button type="button" className={clinical.btnQuiet} onClick={reload}>
            Retry
          </button>
        </div>
      )}

      <section className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4" aria-label="Archive metrics">
        {cards.map((card) => (
          <article key={card.key} className={`${clinical.panel} px-3 py-2.5`}>
            <p className={clinical.label}>{card.label}</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-[#F1F5F9]">
              {loading || error ? "—" : values[card.key]}
            </p>
            <p className="mt-1 text-[11px] leading-snug text-[#94A3B8]">{card.hint}</p>
          </article>
        ))}
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Recent studies</h2>
          <Link to="/analyze" className="text-xs text-[#55A6D9] hover:underline">
            View all
          </Link>
        </div>
        {loading ? (
          <div className={`${clinical.panel} px-3 py-8 text-center text-xs text-[#94A3B8]`} role="status">
            Loading studies…
          </div>
        ) : (
          <ClinicalStudiesTable scans={scans} limit={8} showControls={false} />
        )}
      </section>

      <section className={`${clinical.panel} p-3`}>
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold">Recent activity</h2>
          <span className="text-[10px] text-[#64748B]">From stored study and job timestamps</span>
        </div>
        {loading ? (
          <p className="mt-2 text-xs text-[#94A3B8]" role="status">Loading activity…</p>
        ) : (
          <ul className="mt-2 divide-y divide-white/5">
            {scans
              .flatMap((scan) => [
                { id: `${scan.scan_id}-upload`, action: "Study uploaded", at: scan.uploaded_at, scanId: scan.scan_id },
                ...(scan.last_job_id && scan.analysis_completed_at
                  ? [{ id: `${scan.scan_id}-analysis`, action: "Analysis completed", at: scan.analysis_completed_at, scanId: scan.scan_id }]
                  : []),
              ])
              .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
              .slice(0, 5)
              .map((event) => (
                <li key={event.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                  <span className="text-[#F1F5F9]">{event.action}<span className="ml-2 font-mono text-[#94A3B8]">{event.scanId}</span></span>
                  <time className="text-[11px] text-[#94A3B8]" dateTime={event.at}>{new Date(event.at).toLocaleString()}</time>
                </li>
              ))}
            {scans.length === 0 && <li className="py-4 text-center text-xs text-[#94A3B8]">No stored activity.</li>}
          </ul>
        )}
      </section>
    </div>
  );
}
