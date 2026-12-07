import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { clinical } from "@/components/clinical/clinicalStyles";

type Toast = { id: number; message: string; tone: "info" | "error" };

type ConfirmRequest = {
  title: string;
  body: string;
  confirmLabel?: string;
  tone?: "default" | "danger";
};

type ClinicalUiState = {
  notify: (message: string, tone?: Toast["tone"]) => void;
  confirm: (request: ConfirmRequest) => Promise<boolean>;
};

const ClinicalUiContext = createContext<ClinicalUiState | null>(null);

export function ClinicalUiProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [pending, setPending] = useState<(ConfirmRequest & { resolve: (ok: boolean) => void }) | null>(null);

  const notify = useCallback((message: string, tone: Toast["tone"] = "info") => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current, { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, 4200);
  }, []);

  const confirm = useCallback((request: ConfirmRequest) => {
    return new Promise<boolean>((resolve) => {
      setPending({ ...request, resolve });
    });
  }, []);

  const closeConfirm = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
  };

  const value = useMemo(() => ({ notify, confirm }), [notify, confirm]);

  return (
    <ClinicalUiContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[min(100%-2rem,22rem)] flex-col gap-2" aria-live="polite">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`pointer-events-auto border px-3 py-2 text-xs shadow-lg ${
              toast.tone === "error"
                ? "border-red-400/40 bg-[#3A1D24] text-red-100"
                : "border-[#22C7A9]/40 bg-[#17232F] text-[#F1F5F9]"
            }`}
            role="status"
          >
            {toast.message}
          </div>
        ))}
      </div>
      {pending && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="clinical-confirm-title"
            className={`w-full max-w-md ${clinical.panel} p-4 shadow-2xl`}
          >
            <h2 id="clinical-confirm-title" className="text-sm font-semibold text-[#F1F5F9]">
              {pending.title}
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[#94A3B8]">{pending.body}</p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className={clinical.btnQuiet} onClick={() => closeConfirm(false)}>
                Cancel
              </button>
              <button
                type="button"
                className={pending.tone === "danger" ? clinical.btnDanger : clinical.btn}
                onClick={() => closeConfirm(true)}
              >
                {pending.confirmLabel ?? "Confirm"}
              </button>
            </div>
          </div>
        </div>
      )}
    </ClinicalUiContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useClinicalUi() {
  const ctx = useContext(ClinicalUiContext);
  if (!ctx) throw new Error("useClinicalUi must be used within ClinicalUiProvider");
  return ctx;
}
