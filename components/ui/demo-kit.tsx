"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { X } from "lucide-react";
import { Localize } from "@/lib/i18n";
import { Button } from "./button";

export function DemoBadge({
  kind,
}: {
  kind: "demo" | "preview" | "soon";
}) {
  const label =
    kind === "demo"
      ? "Demo Mode"
      : kind === "preview"
        ? "Preview Only"
        : "Coming Soon";
  return (
    <Localize>
      <span className={`badge demo-badge demo-badge-${kind}`}>{label}</span>
    </Localize>
  );
}

export interface TabItem {
  id: string;
  label: string;
}

export function Tabs({
  items,
  value,
  onChange,
  children,
  ariaLabel,
}: {
  items: TabItem[];
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
  ariaLabel?: string;
}) {
  const baseId = useId().replaceAll(":", "");
  const selectedIndex = Math.max(
    0,
    items.findIndex((item) => item.id === value),
  );
  const selected = items[selectedIndex];
  const tabId = (id: string) => `${baseId}-tab-${id}`;
  const panelId = (id: string) => `${baseId}-panel-${id}`;

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex = index;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (index + 1) % items.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (index - 1 + items.length) % items.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = items.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    const target = items[nextIndex];
    onChange(target.id);
    document.getElementById(tabId(target.id))?.focus();
  }

  return (
    <Localize>
      <div className="demo-tabs">
        <div className="demo-tab-list" role="tablist" aria-label={ariaLabel}>
          {items.map((item, index) => (
            <button
              key={item.id}
              id={tabId(item.id)}
              type="button"
              role="tab"
              aria-selected={item.id === selected?.id}
              aria-controls={panelId(item.id)}
              tabIndex={item.id === selected?.id ? 0 : -1}
              className="demo-tab"
              onClick={() => onChange(item.id)}
              onKeyDown={(event) => onKeyDown(event, index)}
            >
              {item.label}
            </button>
          ))}
        </div>
        {selected && (
          <div
            id={panelId(selected.id)}
            role="tabpanel"
            aria-labelledby={tabId(selected.id)}
            tabIndex={0}
            className="demo-tab-panel"
          >
            {children}
          </div>
        )}
      </div>
    </Localize>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  className = "",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  className?: string;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      returnFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
      returnFocusRef.current?.focus();
      returnFocusRef.current = null;
    }
  }, [open]);

  return (
    <Localize>
      <dialog
        ref={dialogRef}
        className={`demo-modal ${className}`}
        aria-labelledby={titleId}
        onCancel={(event) => {
          event.preventDefault();
          onClose();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div className="demo-modal-header">
          <h2 id={titleId}>{title}</h2>
          <button
            type="button"
            className="demo-icon-button"
            aria-label="Close dialog"
            onClick={onClose}
          >
            <X size={19} />
          </button>
        </div>
        <div className="demo-modal-body">{children}</div>
      </dialog>
    </Localize>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal open={open} onClose={onCancel} title={title} className="demo-confirm">
      <p>{description}</p>
      <div className="demo-actions">
        <Button variant="outline" onClick={onCancel}>
          {cancelLabel}
        </Button>
        <Button onClick={onConfirm}>{confirmLabel}</Button>
      </div>
    </Modal>
  );
}

interface ToastItem {
  id: number;
  message: string;
}

export function useToast() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const sequence = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const remove = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    timers.current.delete(id);
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);
  const pushToast = useCallback(
    (message: string) => {
      const id = ++sequence.current;
      setItems((current) => [...current, { id, message }]);
      timers.current.set(id, setTimeout(() => remove(id), 4000));
    },
    [remove],
  );

  useEffect(
    () => () => {
      for (const timer of timers.current.values()) clearTimeout(timer);
      timers.current.clear();
    },
    [],
  );

  const toastRegion = (
    <div className="demo-toast-region" aria-live="polite" aria-atomic="false">
      {items.map((item) => (
        <div className="demo-toast" role="status" key={item.id}>
          <span>{item.message}</span>
          <button
            type="button"
            className="demo-icon-button"
            aria-label="Dismiss message"
            onClick={() => remove(item.id)}
          >
            <X size={16} />
          </button>
        </div>
      ))}
    </div>
  );

  return { pushToast, toastRegion };
}

export function StatusBadge({ status }: { status: string }) {
  const normalized = status.toLocaleLowerCase();
  const variant =
    ["taken", "completed", "accepted", "ready for pickup", "active"].includes(
      normalized,
    )
      ? "good"
      : ["missed", "cancelled", "out", "skipped"].includes(normalized)
        ? "bad"
        : ["pending", "requested", "preparing", "low", "rescheduled"].includes(
              normalized,
            )
          ? "warn"
          : normalized === "confirmed"
            ? "info"
            : "neutral";
  return (
    <Localize>
      <span className={`badge ${variant}`}>{status}</span>
    </Localize>
  );
}

export function StatCard({
  label,
  value,
  detail,
  icon,
}: {
  label: string;
  value: string | number;
  detail?: string;
  icon?: ReactNode;
}) {
  return (
    <Localize>
      <article className="stat-card demo-stat-card">
        {icon && <span className="round-icon">{icon}</span>}
        <div>
          <span className="demo-stat-label">{label}</span>
          <strong className="stat-number">{value}</strong>
          {detail && <small>{detail}</small>}
        </div>
      </article>
    </Localize>
  );
}

export function EmptyState({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <Localize>
      <div className="empty-state demo-empty-state">
        <h3>{title}</h3>
        <p>{description}</p>
        {children}
      </div>
    </Localize>
  );
}

export function Stepper({
  steps,
  currentStep,
}: {
  steps: string[];
  currentStep: number;
}) {
  return (
    <Localize>
      <ol className="demo-stepper" aria-label="Progress">
        {steps.map((step, index) => (
          <li
            key={step}
            aria-current={index === currentStep ? "step" : undefined}
            className={
              index < currentStep
                ? "is-complete"
                : index === currentStep
                  ? "is-current"
                  : ""
            }
          >
            <span className="demo-step-number">{index + 1}</span>
            <span>{step}</span>
          </li>
        ))}
      </ol>
    </Localize>
  );
}
