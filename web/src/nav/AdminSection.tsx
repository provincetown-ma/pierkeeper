import type { AdminSection } from "./navLinks";

// Section colors identify intent. The neutral row highlight still identifies the current page.
const sectionColors: Record<AdminSection, string> = {
  "Helm Station": "text-blue-900",
  "Engine Room": "text-teal-700",
  "Manifest": "text-teal-700",
  Platform: "text-violet-700",
  Compliance: "text-violet-700",
  Tracker: "text-violet-700",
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
      {section === "Manifest" && <>
        <rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6M9 12h6M9 16h6" />
      </>}
      {section === "Platform" && <>
        <path d="m3 9 9-6 9 6H3Zm2 0v11m5-11v11m4-11v11m5-11v11M3 21h18" />
      </>}
      {section === "Compliance" && <>
        <path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6l-7-3Z" /><path d="m9 12 2 2 4-4" />
      </>}
      {section === "Tracker" && <>
        <rect x="4" y="3" width="16" height="18" rx="2" /><path d="m8 8 1.5 1.5L12 7M8 14l1.5 1.5L12 13M14 8h2M14 14h2" />
      </>}
    </svg>
  </span>;
}

export function AdminSectionHeading({ section }: { section: AdminSection }) {
  return <h2 className={`flex items-center gap-2 px-3 text-xs font-semibold uppercase tracking-wider ${sectionColors[section]}`}>
    <AdminSectionIcon section={section} />{section}
  </h2>;
}
