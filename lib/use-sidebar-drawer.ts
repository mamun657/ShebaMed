"use client";

import {
  useCallback,
  useEffect,
  useRef,
  type Dispatch,
  type SetStateAction,
} from "react";

export function useSidebarDrawer(
  open: boolean,
  setOpen: Dispatch<SetStateAction<boolean>>,
) {
  const sidebarRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    if (window.matchMedia("(max-width: 900px)").matches) {
      window.requestAnimationFrame(() =>
        toggleRef.current?.focus({ preventScroll: true }),
      );
    }
  }, [setOpen]);

  useEffect(() => {
    if (!open) return;

    const sidebar = sidebarRef.current;
    const focusableElements = () =>
      Array.from(
        sidebar?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((element) => element.getClientRects().length > 0);

    sidebar?.querySelector<HTMLElement>("nav a[href]")?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }

      if (event.key !== "Tab") return;
      const elements = focusableElements();
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (!first || !last) return;

      const activeIndex = elements.indexOf(
        document.activeElement as HTMLElement,
      );
      if (event.shiftKey && activeIndex <= 0) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && activeIndex === -1) {
        event.preventDefault();
        first.focus();
      } else if (!event.shiftKey && activeIndex === elements.length - 1) {
        event.preventDefault();
        first.focus();
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest(".sidebar-backdrop")) return;
      if (
        sidebar?.contains(event.target) ||
        toggleRef.current?.contains(event.target)
      ) {
        return;
      }
      close();
    };

    const closeOnDesktopResize = () => {
      if (window.innerWidth > 900) close();
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("resize", closeOnDesktopResize);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("resize", closeOnDesktopResize);
    };
  }, [close, open]);

  return { sidebarRef, toggleRef, close };
}
