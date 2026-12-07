import { clinical } from "@/components/clinical/clinicalStyles";

type Props = {
  data: {
    primary_finding: string;
    location_summary: string;
    total_pathology_voxels: number;
    volume_cm3?: number | null;
    model_name: string;
    msd_task_id?: string | null;
    required_actions: string[];
    disclaimer: string;
  };
};

export function ClinicalWorkstationPanel({ data }: Props) {
  return (
    <section className={`${clinical.inset} p-2.5 text-left`}>
      <p className={clinical.label}>AI-assisted finding</p>
      <p className="mt-1 text-xs leading-relaxed text-[#F1F5F9]">{data.primary_finding}</p>
      <dl className="mt-2 space-y-1 text-[11px]">
        <div className="flex justify-between gap-3 text-[#94A3B8]">
          <dt>Location estimate</dt>
          <dd className="text-right text-[#F1F5F9]">{data.location_summary}</dd>
        </div>
        <div className="flex justify-between gap-3 text-[#94A3B8]">
          <dt>Pathology voxels</dt>
          <dd className="font-mono text-[#F1F5F9]">{data.total_pathology_voxels.toLocaleString()}</dd>
        </div>
        {data.volume_cm3 != null && (
          <div className="flex justify-between gap-3 text-[#94A3B8]">
            <dt>Volume</dt>
            <dd className="text-[#F1F5F9]">{data.volume_cm3} cm³</dd>
          </div>
        )}
        <div className="flex justify-between gap-3 text-[#94A3B8]">
          <dt>Model</dt>
          <dd className="text-right text-[#F1F5F9]">
            {data.model_name}
            {data.msd_task_id ? <span className="block text-[10px] text-[#64748B]">{data.msd_task_id}</span> : null}
          </dd>
        </div>
      </dl>
      {data.required_actions.length > 0 && (
        <ol className="mt-2 list-decimal space-y-0.5 pl-4 text-[11px] text-[#94A3B8]">
          {data.required_actions.map((action) => (
            <li key={action}>{action}</li>
          ))}
        </ol>
      )}
      <p className="mt-2 text-[10px] leading-relaxed text-[#64748B]">{data.disclaimer}</p>
    </section>
  );
}
