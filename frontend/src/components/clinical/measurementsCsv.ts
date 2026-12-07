import type { SegmentationResponse } from "@/lib/api";

function csvCell(value: string | number | null | undefined) {
  const text = value == null ? "" : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

export function downloadMeasurementsCsv(analysis: SegmentationResponse) {
  const rows = [
    ["study_id", "job_id", "label_id", "region", "volume_voxels", "volume_cm3", "dice_vs_ground_truth", "iou_vs_ground_truth"],
    ...analysis.regions
      .filter((region) => (region.label_id ?? 0) > 0)
      .map((region) => [
        analysis.scan_id,
        analysis.job_id,
        region.label_id ?? "",
        region.region,
        region.volume_voxels,
        region.volume_cm3 ?? "",
        region.dice ?? "",
        region.iou ?? "",
      ]),
  ];
  const content = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  const blob = new Blob([`\uFEFF${content}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `neuroscan-${analysis.scan_id}-measurements.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}
