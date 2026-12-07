import { useCallback, useEffect, useState } from "react";
import { apiErrorMessage, fetchScans, type ScanSummary } from "@/lib/api";

export function useClinicalScans() {
  const [scans, setScans] = useState<ScanSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();

  const reload = useCallback(() => {
    setLoading(true);
    setError(undefined);
    fetchScans()
      .then(setScans)
      .catch((err) => setError(apiErrorMessage(err, "Could not load studies from the server.")))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch archive data after mount.
    reload();
  }, [reload]);

  const withPatientId = new Set(scans.map((scan) => scan.patient_id).filter(Boolean)).size;
  const completed = scans.filter((scan) => scan.last_job_id).length;
  const reports = scans.filter((scan) => scan.report_generated).length;

  return {
    scans,
    loading,
    error,
    reload,
    metrics: {
      patientsWithId: withPatientId,
      studies: scans.length,
      pending: completed,
      completed,
      reports,
    },
  };
}
