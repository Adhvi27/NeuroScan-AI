import { useEffect, useState } from "react";
import { clinical } from "@/components/clinical/clinicalStyles";
import { apiErrorMessage, fetchAllModelPerformance, type ModelPerformance } from "@/lib/api";

export function ClinicalPerformance() {
  const [models, setModels] = useState<ModelPerformance[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  useEffect(() => {
    fetchAllModelPerformance()
      .then(setModels)
      .catch((cause) => setError(apiErrorMessage(cause, "Evaluation data could not be loaded.")))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-3 p-3 md:p-4">
      <header>
        <p className={clinical.label}>Model registry</p>
        <h1 className="text-lg font-semibold tracking-tight">Model performance</h1>
        <p className="mt-1 text-xs text-[#94A3B8]">Metrics are read from the existing checkpoint and evaluation metadata. Values are not inferred when unavailable.</p>
      </header>
      {error && <p className="border border-red-400/30 bg-red-950/40 px-3 py-2 text-xs text-red-100" role="alert">{error}</p>}
      {loading ? <p className={`${clinical.panel} p-5 text-xs text-[#94A3B8]`} role="status">Loading registered model metrics…</p> : models.length === 0 ? <p className={`${clinical.panel} p-5 text-xs text-[#94A3B8]`}>Evaluation data not available.</p> : (
        <div className="space-y-3">
          {models.map((model) => (
            <article key={model.model_id ?? model.checkpoint} className={`${clinical.panel} p-3`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div><h2 className="text-sm font-semibold">{model.model_name || model.model_id || "Registered model"}</h2><p className="mt-1 font-mono text-[11px] text-[#94A3B8]">{model.checkpoint}{model.checkpoint_present ? "" : " · weights unavailable"}</p></div>
                <p className="text-[11px] text-[#94A3B8]">{model.epochs != null ? `${model.epochs} epochs` : "Training epochs unavailable"}{model.trained_at ? ` · ${new Date(model.trained_at).toLocaleDateString()}` : ""}</p>
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <Metric label="Mean Dice" value={model.mean_dice} />
                <Metric label="Mean IoU" value={model.mean_iou} />
              </div>
              {model.per_region.length > 0 ? (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[420px] text-xs"><thead><tr className="border-b border-white/10 text-left text-[10px] uppercase tracking-wider text-[#94A3B8]"><th className="py-2">Region</th><th>Dice</th><th>IoU</th></tr></thead><tbody>{model.per_region.map((region) => <tr key={region.region} className="border-b border-white/5"><td className="py-2">{region.region}</td><td>{region.dice != null ? region.dice.toFixed(3) : "—"}</td><td>{region.iou != null ? region.iou.toFixed(3) : "—"}</td></tr>)}</tbody></table>
                </div>
              ) : <p className="mt-3 text-xs text-[#94A3B8]">Evaluation data not available for individual regions.</p>}
              {model.training_history.length > 0 && <section className="mt-3"><h3 className={clinical.label}>Observed training history</h3><div className="mt-2 max-h-40 overflow-auto border border-white/10"><table className="w-full text-xs"><thead className="sticky top-0 bg-[#17232F] text-left text-[10px] text-[#94A3B8]"><tr><th className="p-2">Epoch</th><th>Train loss</th><th>Validation Dice</th></tr></thead><tbody>{model.training_history.map((point) => <tr key={point.epoch} className="border-t border-white/5"><td className="p-2 font-mono">{point.epoch}</td><td>{Number.isFinite(point.train_loss) ? point.train_loss.toFixed(4) : "—"}</td><td>{Number.isFinite(point.val_dice) ? point.val_dice.toFixed(4) : "—"}</td></tr>)}</tbody></table></div></section>}
              <p className="mt-3 border-t border-white/10 pt-2 text-[11px] leading-relaxed text-[#94A3B8]">{model.notes}</p>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

function Metric({ label, value }: { label: string; value?: number | null }) {
  return <div className={clinical.inset + " px-3 py-2"}><p className={clinical.label}>{label}</p><p className="mt-1 font-mono text-lg">{value != null ? value.toFixed(3) : "Evaluation data not available"}</p></div>;
}
