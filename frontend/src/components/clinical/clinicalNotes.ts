export type RadiologistNotes = {
  observations: string;
  impression: string;
  updatedAt?: string;
};

const KEY = "neuroscan_radiologist_notes";

function readAll(): Record<string, RadiologistNotes> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, RadiologistNotes>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function loadRadiologistNotes(jobId: string): RadiologistNotes {
  const notes = readAll()[jobId];
  return {
    observations: notes?.observations ?? "",
    impression: notes?.impression ?? "",
    updatedAt: notes?.updatedAt,
  };
}

export function saveRadiologistNotes(jobId: string, notes: RadiologistNotes) {
  const all = readAll();
  all[jobId] = { ...notes, updatedAt: new Date().toISOString() };
  localStorage.setItem(KEY, JSON.stringify(all));
  return all[jobId];
}

export function deleteRadiologistNotes(jobIds: string[]) {
  const all = readAll();
  for (const jobId of jobIds) delete all[jobId];
  localStorage.setItem(KEY, JSON.stringify(all));
}
