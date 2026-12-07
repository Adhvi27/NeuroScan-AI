import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { clinical } from "@/components/clinical/clinicalStyles";
import { useSession } from "@/context/SessionContext";
import { apiErrorMessage, fetchApplications, type MriApplicationOption } from "@/lib/api";

export function ClinicalApplications() {
  const { applicationType, setApplicationType } = useSession();
  const [apps, setApps] = useState<MriApplicationOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();

  useEffect(() => {
    fetchApplications()
      .then(setApps)
      .catch((err) => setError(apiErrorMessage(err, "Applications could not be loaded.")))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-3 p-3 md:p-4">
      <div>
        <p className={clinical.label}>Protocols</p>
        <h1 className="text-lg font-semibold tracking-tight">Analysis applications</h1>
        <p className="mt-1 max-w-2xl text-xs text-[#94A3B8]">
          Choose the model context used by the existing segmentation API. This list comes from the server catalog.
        </p>
      </div>
      {error && (
        <p className="border border-red-400/30 bg-red-950/40 px-3 py-2 text-xs text-red-100" role="alert">
          {error}
        </p>
      )}
      {loading ? (
        <p className="text-xs text-[#94A3B8]" role="status">
          Loading applications…
        </p>
      ) : apps.length === 0 ? (
        <p className={`${clinical.panel} px-3 py-8 text-center text-xs text-[#94A3B8]`}>No applications returned.</p>
      ) : (
        <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
          {apps.map((app) => {
            const selected = app.id === applicationType;
            return (
              <button
                key={app.id}
                type="button"
                onClick={() => setApplicationType(app.id)}
                className={`border px-3 py-2 text-left ${
                  selected ? "border-[#22C7A9]/60 bg-[#22C7A9]/10" : "border-white/10 bg-[#1D2B38] hover:border-[#55A6D9]/40"
                }`}
              >
                <span className="block text-xs font-semibold text-[#F1F5F9]">{app.title}</span>
                <span className="mt-1 block text-[11px] leading-relaxed text-[#94A3B8]">{app.description}</span>
                <span className="mt-2 block font-mono text-[10px] text-[#55A6D9]">{app.id}</span>
              </button>
            );
          })}
        </div>
      )}
      <Link to="/analyze" className={clinical.btn}>
        Continue to patient studies
      </Link>
    </div>
  );
}

export function ClinicalLearnNotice() {
  const { setPlatformMode } = useSession();
  return (
    <div className="p-4">
      <div className={`${clinical.panel} max-w-xl p-4`}>
        <p className={clinical.label}>Curriculum</p>
        <h1 className="mt-1 text-base font-semibold">Learning modules stay in standard mode</h1>
        <p className="mt-2 text-xs leading-relaxed text-[#94A3B8]">
          The teaching hub, explainer charts, and demo curriculum are unchanged. Open standard mode to use them.
        </p>
        <button type="button" className={`${clinical.btn} mt-3`} onClick={() => setPlatformMode("education")}>
          Open standard mode
        </button>
      </div>
    </div>
  );
}
