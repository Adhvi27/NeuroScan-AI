import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Download } from "lucide-react";
import { ClinicalMask3D } from "@/components/clinical/ClinicalMask3D";
import { clinical } from "@/components/clinical/clinicalStyles";
import { useSession } from "@/context/SessionContext";
import { absoluteApiUrl, apiErrorMessage, fetchJob, fetchScan, type SegmentationResponse } from "@/lib/api";

export function ClinicalThreeDWorkspace() {
  const [params] = useSearchParams();
  const { segmentation, setSegmentation } = useSession();
  const scanId = params.get("scan") || segmentation?.scan_id;
  const [stored, setStored] = useState<SegmentationResponse>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const analysis = segmentation?.scan_id === scanId ? segmentation : stored;

  useEffect(() => {
    if (!scanId || segmentation?.scan_id === scanId) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- show loading while fetching the linked analysis.
    setLoading(true);
    setError(undefined);
    fetchScan(scanId)
      .then(async (study) => {
        if (!study.last_job_id) throw new Error("This study has no saved segmentation analysis yet.");
        const result = await fetchJob(study.last_job_id);
        if (!cancelled) {
          setStored(result);
          setSegmentation(result);
        }
      })
      .catch((cause) => {
        if (!cancelled) setError(apiErrorMessage(cause, "Analysis could not be loaded."));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [scanId, segmentation?.scan_id, setSegmentation]);

  return (
    <div className="space-y-3 p-3 md:p-4">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className={clinical.label}>Segmentation geometry</p>
          <h1 className="text-lg font-semibold tracking-tight">3D mask reconstruction</h1>
          <p className="mt-1 text-xs text-[#94A3B8]">Surface meshes are extracted from the stored NIfTI label mask.</p>
        </div>
        {analysis?.mask_url && (
          <a className={clinical.btnQuiet} href={absoluteApiUrl(analysis.mask_url)} download>
            <Download className="h-3.5 w-3.5" aria-hidden /> Download NIfTI mask
          </a>
        )}
      </header>
      {loading && <p className={`${clinical.panel} px-3 py-8 text-center text-xs text-[#94A3B8]`} role="status">Loading stored analysis…</p>}
      {error && !loading && (
        <div className={`${clinical.panel} px-3 py-8 text-center`}>
          <p className="text-xs text-amber-100" role="status">{error}</p>
          {!analysis && <Link className={`${clinical.btn} mt-3`} to={scanId ? `/results?scan=${encodeURIComponent(scanId)}` : "/analyze"}>{scanId ? "Open study analysis" : "Select a study"}</Link>}
        </div>
      )}
      {analysis && <ClinicalMask3D analysis={analysis} />}
      {!scanId && <div className={`${clinical.panel} px-3 py-8 text-center text-xs text-[#94A3B8]`}>Select an analyzed study from the archive to inspect its mask in 3D.</div>}
    </div>
  );
}
