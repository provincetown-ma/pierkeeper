import { TIDELINE_COLORS } from "./tokens";

export interface ChartBackdropProps {
  className?: string;
}

/**
 * Render a static, full-bleed nautical chart backdrop with Tideline chart colors.
 */
export function ChartBackdrop({ className }: ChartBackdropProps) {
  return (
    <div
      aria-hidden="true"
      data-testid="tideline-chart-backdrop"
      className={`pointer-events-none absolute inset-0 -z-10 overflow-hidden select-none motion-reduce:transition-none motion-reduce:animate-none ${className ?? ""}`}
      style={{ backgroundColor: TIDELINE_COLORS.deep }}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        className="h-full w-full"
        focusable="false"
      >
        {/* Deep water field */}
        <rect width="1440" height="900" fill={TIDELINE_COLORS.deep} />

        {/* Shallow water contours and harbor shoals */}
        <path
          d="M-40 160 C210 120 390 210 560 155 C720 105 940 70 1180 145 C1320 190 1420 150 1490 130 L1490 -40 L-40 -40 Z"
          fill={TIDELINE_COLORS.shoal}
          opacity="0.72"
        />
        <path
          d="M-60 720 C160 660 310 590 500 650 C710 715 880 580 1120 620 C1280 648 1390 710 1490 680 L1490 940 L-60 940 Z"
          fill={TIDELINE_COLORS.shoal}
          opacity="0.78"
        />
        <ellipse
          cx="290"
          cy="430"
          rx="230"
          ry="120"
          fill={TIDELINE_COLORS.shoal}
          opacity="0.45"
        />
        <ellipse
          cx="1140"
          cy="360"
          rx="260"
          ry="145"
          fill={TIDELINE_COLORS.shoal}
          opacity="0.48"
        />

        {/* Bathymetric contour hairlines */}
        <g fill="none" stroke={TIDELINE_COLORS.line} strokeWidth="1.25">
          <path d="M-40 205 C230 165 405 245 585 190 C760 138 965 108 1210 185 C1330 222 1420 190 1490 175" />
          <path d="M-60 680 C175 615 325 550 520 612 C730 678 905 535 1145 580 C1295 608 1395 660 1490 638" />
          <ellipse cx="1140" cy="360" rx="205" ry="110" strokeDasharray="4 6" />
        </g>

        {/* Chart graticule grid */}
        <g stroke={TIDELINE_COLORS.line} strokeWidth="1" opacity="0.75">
          <line x1="240" y1="0" x2="240" y2="900" />
          <line x1="480" y1="0" x2="480" y2="900" />
          <line x1="720" y1="0" x2="720" y2="900" />
          <line x1="960" y1="0" x2="960" y2="900" />
          <line x1="1200" y1="0" x2="1200" y2="900" />
          <line x1="0" y1="180" x2="1440" y2="180" />
          <line x1="0" y1="360" x2="1440" y2="360" />
          <line x1="0" y1="540" x2="1440" y2="540" />
          <line x1="0" y1="720" x2="1440" y2="720" />
        </g>

        {/* Coastline, headland, and barrier island */}
        <path
          d="M-30 -20 L510 -20 C470 48 415 88 330 96 C260 102 225 148 165 170 C95 196 40 245 -30 265 Z"
          fill={TIDELINE_COLORS.land}
          stroke={TIDELINE_COLORS.line}
          strokeWidth="1.5"
        />
        <path
          d="M980 920 C1030 835 1110 780 1205 760 C1285 742 1345 690 1470 660 L1470 920 Z"
          fill={TIDELINE_COLORS.land}
          stroke={TIDELINE_COLORS.line}
          strokeWidth="1.5"
        />
        <path
          d="M175 735 C235 705 315 712 355 748 C392 782 370 838 300 848 C225 858 145 812 150 768 C152 752 162 742 175 735 Z"
          fill={TIDELINE_COLORS.land}
          stroke={TIDELINE_COLORS.line}
          strokeWidth="1.5"
        />

        {/* Subtle channel line and muted coastal marks */}
        <path
          d="M360 140 L635 390 L880 480 L1140 620"
          fill="none"
          stroke={TIDELINE_COLORS.muted}
          strokeWidth="1.25"
          strokeDasharray="6 6"
          opacity="0.45"
        />
        <g opacity="0.55">
          {/* Harbor marks */}
          <circle cx="360" cy="140" r="4" fill={TIDELINE_COLORS.slate} />
          <circle cx="360" cy="140" r="9" fill="none" stroke={TIDELINE_COLORS.slate} strokeWidth="1.25" />
          <circle cx="1140" cy="620" r="4.5" fill="none" stroke={TIDELINE_COLORS.slate} strokeWidth="1.5" />
          <circle cx="190" cy="430" r="3.5" fill="none" stroke={TIDELINE_COLORS.muted} strokeWidth="1.25" />
          <circle cx="1220" cy="270" r="3.5" fill="none" stroke={TIDELINE_COLORS.muted} strokeWidth="1.25" />
          {/* Channel beacon */}
          <circle cx="880" cy="480" r="4" fill={TIDELINE_COLORS.magenta} />
          <circle cx="880" cy="480" r="10" fill="none" stroke={TIDELINE_COLORS.magenta} strokeWidth="1.25" opacity="0.65" />
        </g>

        {/* Minimal compass rose mark */}
        <g transform="translate(1280 140)" stroke={TIDELINE_COLORS.muted} strokeWidth="1.2" opacity="0.45">
          <circle cx="0" cy="0" r="24" fill="none" />
          <line x1="0" y1="-32" x2="0" y2="32" />
          <line x1="-32" y1="0" x2="32" y2="0" />
          <polygon points="0,-24 4,-8 -4,-8" fill={TIDELINE_COLORS.slate} stroke="none" />
        </g>
      </svg>
    </div>
  );
}
