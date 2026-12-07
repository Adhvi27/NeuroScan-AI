import { useEffect, useState } from "react";
import { clinical } from "@/components/clinical/clinicalStyles";
import { useClinicalUi } from "@/components/clinical/clinicalUi";
import { useSession } from "@/context/SessionContext";
import { api, apiErrorMessage, fetchApplications, fetchModels, type ModelInfo, type MriApplicationOption } from "@/lib/api";

export function ClinicalSettings() {
  const { platformMode, setPlatformMode, applicationType, setApplicationType } = useSession();
  const { notify, confirm } = useClinicalUi();
  const [applications, setApplications] = useState<MriApplicationOption[]>([]);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [health, setHealth] = useState<string>("Checking…");
  const [error, setError] = useState<string>();

  useEffect(() => {
    fetchApplications()
      .then(setApplications)
      .catch((err) => setError(apiErrorMessage(err, "Applications could not be loaded.")));
    fetchModels()
      .then(setModels)
      .catch((err) => setError(apiErrorMessage(err, "Model registry could not be loaded.")));
    api
      .get<{ status?: string }>("/api/health")
      .then((response) => setHealth(response.data.status === "ok" ? "API reachable" : "Unexpected health response"))
      .catch(() => setHealth("API unreachable"));
  }, []);

  const leave = async () => {
    const accepted = await confirm({
      title: "Leave clinical workspace",
      body: "Standard mode uses the existing learning interface. Studies already stored on the server stay available.",
      confirmLabel: "Switch to standard mode",
    });
    if (!accepted) return;
    setPlatformMode("education");
    notify("Standard mode restored.");
  };

  return (
    <div className="space-y-3 p-3 md:p-4">
      <div>
        <p className={clinical.label}>Workstation</p>
        <h1 className="text-lg font-semibold tracking-tight">Settings</h1>
      </div>
      {error && (
        <p className="border border-red-400/30 bg-red-950/40 px-3 py-2 text-xs text-red-100" role="alert">
          {error}
        </p>
      )}
      <section className={`${clinical.panel} grid gap-3 p-3 md:grid-cols-2`}>
        <div>
          <h2 className="text-xs font-semibold">Session</h2>
          <dl className="mt-2 space-y-1 text-xs">
            <div className="flex justify-between gap-3 text-[#94A3B8]">
              <dt>Mode</dt>
              <dd className="text-[#F1F5F9]">{platformMode}</dd>
            </div>
            <div className="flex justify-between gap-3 text-[#94A3B8]">
              <dt>Signed-in user</dt>
              <dd className="text-[#F1F5F9]">None — local session</dd>
            </div>
            <div className="flex justify-between gap-3 text-[#94A3B8]">
              <dt>Service</dt>
              <dd className="text-[#F1F5F9]">{health}</dd>
            </div>
          </dl>
          <button type="button" className={`${clinical.btnQuiet} mt-3`} onClick={leave}>
            Return to standard mode
          </button>
        </div>
        <div>
          <label className="text-xs font-semibold" htmlFor="settings-application">
            Default analysis application
          </label>
          <select
            id="settings-application"
            className={`${clinical.input} mt-2 w-full`}
            value={applicationType}
            onChange={(event) => {
              setApplicationType(event.target.value);
              notify("Analysis application updated for the next run.");
            }}
          >
            {applications.length === 0 && <option value={applicationType}>{applicationType}</option>}
            {applications.map((app) => (
              <option key={app.id} value={app.id}>
                {app.title}
              </option>
            ))}
          </select>
          <p className="mt-2 text-[11px] leading-relaxed text-[#94A3B8]">
            This selection is sent with the existing segmentation request. It does not create a patient record.
          </p>
        </div>
      </section>
      <section className={`${clinical.panel} p-3`}>
        <h2 className="text-xs font-semibold">Model registry</h2>
        {models.length === 0 ? (
          <p className="mt-2 text-xs text-[#94A3B8]">No models returned.</p>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[640px] text-xs">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-[0.12em] text-[#94A3B8]">
                  <th className="py-1">Model</th>
                  <th className="py-1">Checkpoint</th>
                  <th className="py-1">On disk</th>
                  <th className="py-1">Applications</th>
                </tr>
              </thead>
              <tbody>
                {models.map((model) => (
                  <tr key={model.model_id} className="border-t border-white/10">
                    <td className="py-1.5">{model.display_name}</td>
                    <td className="py-1.5 font-mono text-[11px] text-[#94A3B8]">{model.checkpoint}</td>
                    <td className="py-1.5">{model.checkpoint_present ? "Yes" : "No"}</td>
                    <td className="py-1.5 text-[#94A3B8]">{model.application_types.join(", ") || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className={`${clinical.inset} p-3 text-xs leading-relaxed text-[#94A3B8]`}>
        NeuroScan-AI remains a research prototype. Clinical workspace output is assistive segmentation, not a cleared
        diagnostic device. Standard mode keeps the original learning interface.
      </section>
    </div>
  );
}
