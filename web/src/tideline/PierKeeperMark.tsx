import { useId } from "react";

export interface PierKeeperMarkProps {
  className?: string;
  markClassName?: string;
  label?: string;
  showLabel?: boolean;
}

/**
 * Render the PierKeeper pin-and-waves mark with an optional text label.
 */
export function PierKeeperMark({
  className,
  markClassName,
  label,
  showLabel = false,
}: PierKeeperMarkProps) {
  const gradientId = useId();
  const labelText = label ?? (showLabel ? "PierKeeper" : undefined);
  const svgClassName = markClassName ?? (!labelText && className ? className : "h-8 w-8 shrink-0");

  const svg = (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width="64"
      height="64"
      aria-hidden="true"
      focusable="false"
      className={svgClassName}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#38bdf8" />
          <stop offset="1" stopColor="#0284c7" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="14" fill={`url(#${gradientId})`} />
      {/* Location pin */}
      <path
        d="M32 13c-6.4 0-11.5 5.1-11.5 11.5 0 8 9.8 16.8 10.9 17.8a0.9 0.9 0 0 0 1.2 0c1.1-1 10.9-9.8 10.9-17.8C43.5 18.1 38.4 13 32 13z"
        fill="#ffffff"
      />
      <circle cx="32" cy="24.5" r="4.3" fill="#0284c7" />
      {/* Harbor water */}
      <g fill="none" stroke="#ffffff" strokeWidth="2.8" strokeLinecap="round">
        <path
          d="M13 49.5c3.2-2.5 6.3-2.5 9.5 0s6.3 2.5 9.5 0 6.3-2.5 9.5 0 6.3 2.5 9.5 0"
          opacity="0.95"
        />
        <path
          d="M13 56c3.2-2.5 6.3-2.5 9.5 0s6.3 2.5 9.5 0 6.3-2.5 9.5 0 6.3 2.5 9.5 0"
          opacity="0.7"
        />
      </g>
    </svg>
  );

  if (!labelText) return svg;

  return (
    <span className={`inline-flex items-center gap-2.5 ${className ?? ""}`}>
      {svg}
      <span className="text-sm font-semibold tracking-tight text-tideline-abyss">
        {labelText}
      </span>
    </span>
  );
}
