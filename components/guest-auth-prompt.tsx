"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { LockKeyhole, X } from "lucide-react";
import { Button } from "./ui/button";

export function GuestAuthPrompt({
  open,
  onClose,
  role,
}: {
  open: boolean;
  onClose: () => void;
  role: "patient" | "doctor" | "pharmacy";
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  if (!open) return null;

  const registerPath =
    role === "doctor"
      ? "/register/doctor"
      : role === "pharmacy"
        ? "/register/pharmacy"
        : "/register";
  const close = () => dialog.current?.close();

  return (
    <dialog
      ref={dialog}
      className="guest-auth-dialog"
      aria-labelledby="guest-auth-title"
      aria-describedby="guest-auth-description"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === dialog.current) close();
      }}
    >
      <button
        className="guest-dialog-close"
        type="button"
        aria-label="Close dialog"
        onClick={close}
      >
        <X size={20} />
      </button>
      <div className="guest-dialog-lock" aria-hidden="true">
        <LockKeyhole size={28} />
      </div>
      <h2 id="guest-auth-title">Login or Create Your Account</h2>
      <p id="guest-auth-description">
        Create your ShebaMed account or sign in to access this feature.
      </p>
      <div className="guest-dialog-actions">
        <Button asChild size="small">
          <Link href="/login" onClick={close}>Sign In</Link>
        </Button>
        <Button asChild size="small">
          <Link href={registerPath} onClick={close}>Create Account</Link>
        </Button>
      </div>
      <Button
        type="button"
        variant="outline"
        size="small"
        onClick={close}
      >
        Continue Exploring
      </Button>
    </dialog>
  );
}
