import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { useToast } from "../hooks/useToast";

export function ToastContainer() {
  const { toasts, dismissToast } = useToast();
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 w-full max-w-sm pointer-events-none"
      aria-live="polite"
    >
      {toasts.map((toast) => {
        const Icon =
          toast.tone === "success"
            ? CheckCircle2
            : toast.tone === "error"
            ? AlertCircle
            : Info;
        const iconColor =
          toast.tone === "success"
            ? "text-[#146C43]"
            : toast.tone === "error"
            ? "text-[#B42318]"
            : "text-[#0B5D8C]";

        return (
          <div
            key={toast.id}
            className="pointer-events-auto bg-white border border-[#E2E6E1] rounded-xl px-4 py-3 shadow-lg flex items-start gap-3 mint-enter"
          >
            <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${iconColor}`} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-[#15241F]">{toast.title}</p>
              {toast.message && (
                <p className="text-xs text-[#5F6D67] mt-0.5 leading-relaxed">
                  {toast.message}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
              className="text-[#5F6D67] hover:text-[#15241F] p-0.5 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
