"use client";

import { useEffect, useRef } from "react";
import { translate, useI18n } from "@/lib/i18n";

export function WaveformPreview() {
  const pathRef = useRef<SVGPathElement>(null);
  const { locale } = useI18n();

  useEffect(() => {
    const path = pathRef.current;
    if (!path || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    let frame = 0;
    const animate = (time: number) => {
      path.setAttribute("transform", `translate(${Math.sin(time / 600) * 7} 0)`);
      frame = window.requestAnimationFrame(animate);
    };
    frame = window.requestAnimationFrame(animate);
    return () => window.cancelAnimationFrame(frame);
  }, []);

  return (
    <svg
      className="pulse-waveform"
      viewBox="0 0 420 112"
      role="img"
      aria-label={translate("Illustrative simulated pulse waveform", locale)}
      preserveAspectRatio="none"
    >
      <path
        d="M0 56h33l11-2 8 3 12-1 9-4 9 5 9-2 8-3 11 2 9-2 11-1 8 5 11-2 9-4 8-1 10 5 9-3 9-2 8 2 10-2 8-3 10 6 10-3 9-1 9 3 11-2 9-3 9 2 9-4 10 7 9-3 9-2 11 2 9-3 9-2 10 5 8-1 11-3 10 3 9-2 9-4 9 6 10-2 8-2 11 3 9-2 11-4"
        ref={pathRef}
        className="pulse-waveform-line"
        fill="none"
      />
    </svg>
  );
}
