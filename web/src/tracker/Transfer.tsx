import { useRef, useState, type ChangeEvent } from "react";
import type { components, paths } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverMessage } from "../lib/apiCall";
import { Button } from "../ui/Button";
import { tidelineSecondaryButtonClass } from "./shared";

type ExportQuery = NonNullable<paths["/admin/tracker/export"]["get"]["parameters"]["query"]>;
type ExportFile = components["schemas"]["TrackerExportFile"];
type ImportResult = components["schemas"]["TrackerImportResult"];

// Export and import of tracker items (#333, #314). Export downloads a file with the items that the
// list shows now. Import reads such a file from a different instance (for a release: from
// staging to production) and adds or updates its items. The result stays on the page.
export function TransferButtons({ query, onImported }: { query: ExportQuery; onImported: () => void }) {
  const flash = useFlash();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"export" | "import" | null>(null);
  const [result, setResult] = useState<{ ok: true; r: ImportResult } | { ok: false; message: string } | null>(null);

  async function exportItems() {
    setBusy("export");
    await apiCall(() => api.GET("/admin/tracker/export", { params: { query } }), {
      flash,
      onSuccess: (file) => {
        if (!file) return;
        const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `tracker-${file.instance.name}-${file.exportedAt.slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        flash.success(`Exported ${file.items.length} ${file.items.length === 1 ? "item" : "items"}.`);
      },
    });
    setBusy(null);
  }

  async function importFile(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setResult(null);
    let file: ExportFile;
    try {
      file = JSON.parse(await f.text()) as ExportFile;
    } catch {
      setResult({ ok: false, message: "The file is not a tracker export. Choose a file that the Export button made." });
      return;
    }
    setBusy("import");
    await apiCall(() => api.POST("/admin/tracker/import", { body: file }), {
      flash,
      onSuccess: (r) => {
        if (!r) return;
        setResult({ ok: true, r });
        onImported();
      },
      onError: (_status, err) => {
        setResult({ ok: false, message: serverMessage(err) ?? "The import did not work." });
        return true;
      },
    });
    setBusy(null);
  }

  return (
    <>
      <Button type="button" variant="secondary" className={tidelineSecondaryButtonClass} disabled={busy !== null} onClick={() => void exportItems()}>
        {busy === "export" ? "Exporting…" : "Export"}
      </Button>
      <Button type="button" variant="secondary" className={tidelineSecondaryButtonClass} disabled={busy !== null} onClick={() => input.current?.click()}>
        {busy === "import" ? "Importing…" : "Import"}
      </Button>
      <input ref={input} type="file" accept="application/json,.json" aria-label="Import file" className="hidden" onChange={(e) => void importFile(e)} />
      {result && (
        <p
          role={result.ok ? "status" : "alert"}
          className={`tideline-tabular basis-full rounded-lg border px-3 py-2 text-sm ${
            result.ok
              ? "border-tideline-line border-l-4 border-l-tideline-abyss bg-tideline-paper text-tideline-abyss"
              : "border-tideline-magenta/45 border-l-4 border-l-tideline-magenta bg-tideline-paper text-tideline-magenta"
          }`}
        >
          {result.ok
            ? `Import done: ${result.r.added.length} added, ${result.r.updated.length} updated, ${result.r.unchanged.length} with no change.`
            : `Nothing was imported. ${result.message}`}
        </p>
      )}
    </>
  );
}
