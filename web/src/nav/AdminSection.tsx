import type { AdminSection } from "./navLinks";

// Section colors identify intent. The neutral row highlight still identifies the current page.
const sectionColors: Record<AdminSection, string> = {
  "Helm Station": "text-blue-900",
  "Engine Room": "text-teal-700",
  "Cargo Hold": "text-teal-700",
  Platform: "text-violet-700",
};

export function adminSectionDescription(section: AdminSection) {
  return `admin-menu-section-${section.toLowerCase().replaceAll(" ", "-")}`;
}

export function AdminSectionIcon({ section }: { section: AdminSection }) {
  return <span title={section} aria-hidden="true" className={`inline-flex shrink-0 ${sectionColors[section]}`}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {section === "Helm Station" && <>
        <rect x="3" y="7" width="18" height="14" rx="2" />
        <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12a20 20 0 0 0 18 0M10 13h4" />
      </>}
      {section === "Engine Room" && <>
        <path d="M4 7h6m4 0h6M4 17h10m4 0h2" />
        <circle cx="12" cy="7" r="2" /><circle cx="16" cy="17" r="2" />
      </>}
      {section === "Cargo Hold" && <>
        <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M9 4v5M15 4v5" />
      </>}
      {section === "Platform" && <>
        <path d="m3 9 9-6 9 6H3Zm2 0v11m5-11v11m4-11v11m5-11v11M3 21h18" />
      </>}
    </svg>
  </span>;
}

export function AdminSectionHeading({ section }: { section: AdminSection }) {
  return <h2 className={`flex items-center gap-2 px-3 text-xs font-semibold uppercase tracking-wider ${sectionColors[section]}`}>
    <AdminSectionIcon section={section} />{section}
  </h2>;
}
