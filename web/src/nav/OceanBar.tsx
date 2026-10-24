import type { ReactNode } from "react";
import "./AdminNav.css";

// Both areas share the ocean surface. Their links and labels identify the current area.
export function OceanBar({ children, className }: { children: ReactNode; className: string }) {
  return (
    <header className={`ocean-bar relative z-30 text-white ${className}`}>
      <svg className="ocean-bar__waves" viewBox="0 0 1440 80" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <path d="M0 50C180 82 330 12 540 40S850 84 1060 42S1300 12 1440 30V80H0Z" fill="currentColor" opacity=".05" />
        <path d="M0 68C210 22 350 84 570 58S920 20 1110 52S1320 76 1440 48V80H0Z" fill="currentColor" opacity=".04" />
        <path d="M0 50C180 82 330 12 540 40S850 84 1060 42S1300 12 1440 30" fill="none" stroke="currentColor" strokeWidth="1" opacity=".12" vectorEffect="non-scaling-stroke" />
      </svg>
      {children}
    </header>
  );
}
