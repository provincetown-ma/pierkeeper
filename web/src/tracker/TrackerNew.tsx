import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { useFormErrors } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { ItemFields, draftBody, draftErrors, emptyDraft, useMunicipalities, type ItemDraft } from "./ItemFields";

// File a new tracker item (#301). After the save, the page opens the new item.
export default function TrackerNew() {
  usePageTitle("New tracker item");
  const navigate = useNavigate();
  const flash = useFlash();
  const fe = useFormErrors();
  const municipalities = useMunicipalities();
  const [draft, setDraft] = useState<ItemDraft>(() => emptyDraft());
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
    await apiCall(() => api.POST("/admin/tracker/items", { body: draftBody(draft) }), {
      flash,
      onSuccess: (item) => {
        if (!item) return;
        flash.success(`Item ${item.number} filed.`);
        navigate(`/admin/tracker/${item.number}`);
      },
      onError: (_status, err) => {
        const field = serverField(err);
        if (field) fe.setFieldError(field, serverMessage(err) ?? "Check this field.");
        return false;
      },
    });
    setBusy(false);
  }

  return (
    <PageShell title="New tracker item" subtitle="A bug or a feature request about PierKeeper." backLink={{ to: "/admin/tracker", label: "Tracker" }} maxWidth="max-w-3xl">
      <form onSubmit={submit} aria-label="New tracker item" className="rounded-xl border bg-white p-5">
        <ItemFields draft={draft} errors={fe.errors} municipalities={municipalities}
          onChange={(next, field) => { fe.clearField(field); setDraft(next); }} />
        <div className="flex gap-2">
          <Button disabled={busy}>{busy ? "Filing…" : "File the item"}</Button>
          <Button type="button" variant="secondary" onClick={() => navigate("/admin/tracker")}>Cancel</Button>
        </div>
      </form>
    </PageShell>
  );
}
