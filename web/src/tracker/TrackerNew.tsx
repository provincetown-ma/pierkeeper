import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { useFormErrors } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { FilePicker, uploadFiles } from "./Attachments";
import { ItemFields, draftBody, draftErrors, emptyDraft, useMunicipalities, type ItemDraft } from "./ItemFields";
import { tidelineCardClass, tidelinePrimaryButtonClass, tidelineSecondaryButtonClass, tidelineSurfaceClass } from "./shared";

// File a new tracker item (#301, #314), with its files (#304). After the save, the page sends the
// files and opens the new item.
export default function TrackerNew() {
  usePageTitle("New tracker item");
  const navigate = useNavigate();
  const flash = useFlash();
  const fe = useFormErrors();
  const municipalities = useMunicipalities();
  const [draft, setDraft] = useState<ItemDraft>(() => emptyDraft());
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    fe.clearAll();
    const errs = draftErrors(draft);
    if (Object.keys(errs).length > 0) {
      fe.setErrors(errs);
      return;
    }
    setBusy(true);
    const res = await apiCall(() => api.POST("/admin/tracker/items", { body: draftBody(draft) }), {
      flash,
      onError: (_status, err) => {
        const field = serverField(err);
        if (field) fe.setFieldError(field, serverMessage(err) ?? "Check this field.");
        return false;
      },
    });
    const item = res.data;
    if (res.response.ok && item) {
      // The item exists: send its files, then open it. A refused file does not undo the item.
      const { errors } = await uploadFiles(item.number, files);
      if (errors.length) flash.error(`Item ${item.number} filed, but a file was not attached. ${errors.join(" ")}`);
      else flash.success(`Item ${item.number} filed.`);
      navigate(`/console/tracker/${item.number}`);
    }
    setBusy(false);
  }

  return (
    <PageShell title="New tracker item" subtitle="A bug or a feature request about PierKeeper." backLink={{ to: "/console/tracker", label: "Tracker" }} maxWidth="max-w-none">
      <div className={tidelineSurfaceClass}>
        <form onSubmit={submit} aria-label="New tracker item" className={`${tidelineCardClass} p-5`}>
          <ItemFields draft={draft} errors={fe.errors} municipalities={municipalities}
            onChange={(next, field) => { fe.clearField(field); setDraft(next); }} />
          <FilePicker files={files} onChange={setFiles} />
          <div className="flex flex-wrap gap-2">
            <Button className={tidelinePrimaryButtonClass} disabled={busy}>{busy ? "Filing…" : "File the item"}</Button>
            <Button type="button" variant="secondary" className={tidelineSecondaryButtonClass} onClick={() => navigate("/console/tracker")}>Cancel</Button>
          </div>
        </form>
      </div>
    </PageShell>
  );
}
