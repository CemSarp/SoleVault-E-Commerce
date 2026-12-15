import { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";

/**
 * Accessible native <dialog> primitive following Modern Web Guidance:
 * - Opens via showModal() for native focus containment, top layer, and Esc dismissal
 * - Light-dismiss support (closedby="any" + pointerdown/pointerup outside fallback)
 * - No redundant role="dialog" or aria-modal
 */
export function Dialog({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  className = "",
  maxWidth = "460px",
}) {
  const dialogRef = useRef(null);
  const titleId = useId();
  const pressedOutsideRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;

    const handleCancel = (event) => {
      event.preventDefault();
      onClose?.();
    };

    const isOutside = (event) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    const handlePointerDown = (event) => {
      pressedOutsideRef.current = isOutside(event);
    };

    const handlePointerUp = (event) => {
      if (pressedOutsideRef.current && isOutside(event)) {
        onClose?.();
      }
      pressedOutsideRef.current = false;
    };

    dialog.addEventListener("cancel", handleCancel);
    dialog.addEventListener("pointerdown", handlePointerDown);
    dialog.addEventListener("pointerup", handlePointerUp);
    return () => {
      dialog.removeEventListener("cancel", handleCancel);
      dialog.removeEventListener("pointerdown", handlePointerDown);
      dialog.removeEventListener("pointerup", handlePointerUp);
    };
  }, [onClose]);

  if (!open) {
    return null;
  }

  return (
    <dialog
      ref={dialogRef}
      className={`sv-dialog ${className}`.trim()}
      aria-labelledby={title ? titleId : undefined}
      style={{ maxWidth }}
    >
      <div className="sv-dialog-inner">
        {(title || subtitle) && (
          <div className="sv-dialog-header">
            <div>
              {title ? (
                <h2 id={titleId} className="sv-dialog-title">
                  {title}
                </h2>
              ) : null}
              {subtitle ? <p className="sv-dialog-subtitle">{subtitle}</p> : null}
            </div>
            <button
              type="button"
              className="sv-icon-btn"
              onClick={onClose}
              aria-label="Close dialog"
            >
              <X size={18} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        )}
        <div className="sv-dialog-body">{children}</div>
        {footer ? <div className="sv-dialog-footer">{footer}</div> : null}
      </div>
    </dialog>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
}) {
  return (
    <Dialog
      open={open}
      onClose={busy ? undefined : onCancel}
      title={title}
      maxWidth="420px"
      footer={
        <div className="sv-dialog-actions">
          <button
            type="button"
            className="sv-btn-secondary"
            onClick={onCancel}
            disabled={busy}
            autoFocus
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={destructive ? "sv-btn-danger" : "sv-btn-primary"}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? "Working..." : confirmLabel}
          </button>
        </div>
      }
    >
      <p className="sv-dialog-message">{message}</p>
    </Dialog>
  );
}

export default Dialog;
