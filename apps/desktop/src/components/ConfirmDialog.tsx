import { useEffect, useRef } from "react";
import { useI18n } from "../i18n";

interface Props {
  busy?: boolean;
  open: boolean;
  idPrefix?: string;
  title: string;
  message: string;
  details?: { label: string; value: string }[];
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: "danger" | "default";
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmDialog({
  busy = false,
  open,
  idPrefix = "confirm",
  title,
  message,
  details,
  confirmLabel,
  cancelLabel,
  variant = "default",
  onConfirm,
  onCancel,
}: Props) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);

  const resolvedConfirm = confirmLabel ?? t("confirm.confirm");
  const resolvedCancel = cancelLabel ?? t("confirm.cancel");

  useEffect(() => {
    if (!open) return;

    previousFocus.current = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();

    function onKey(e: KeyboardEvent) {
      if (busy && e.key === "Escape") { e.preventDefault(); return; }
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previousFocus.current?.focus?.();
    };
  }, [open, onCancel, busy]);

  if (!open) return null;

  return (
    <div className="confirm-backdrop" role="presentation" onClick={busy ? undefined : onCancel}>
      <div
        ref={dialogRef}
        className="confirm-dialog card"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${idPrefix}-title`}
        aria-describedby={details?.some(item => item.value) ? `${idPrefix}-message ${idPrefix}-details` : `${idPrefix}-message`}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={`${idPrefix}-title`} className="confirm-title">
          {title}
        </h2>
        <p id={`${idPrefix}-message`} className="confirm-message">
          {message}
        </p>
        {details?.some(item => item.value) && <dl id={`${idPrefix}-details`} className="confirm-details">{details.filter(item => item.value).map((item, index) => <div key={index}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>}
        <div className="button-row confirm-actions">
          <button ref={cancelRef} type="button" className="secondary" disabled={busy} onClick={onCancel}>
            {resolvedCancel}
          </button>
          <button
            type="button"
            disabled={busy}
            className={variant === "danger" ? "danger" : "primary"}
            onClick={onConfirm}
          >
            {resolvedConfirm}
          </button>
        </div>
      </div>
    </div>
  );
}
