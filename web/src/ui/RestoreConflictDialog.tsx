import { useEffect, useState, type FormEvent } from "react";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { TextField } from "./TextField";

export type RestoreConflict = {
  id: string;
  currentValue: string;
  message: string;
};

/**
 * Shared modal dialog for resolving a code, name, or slug conflict when restoring a soft-deleted
 * item. Renders via Dialog (portal) so it never nests inside a page form.
 */
export function RestoreConflictDialog({
  itemType,
  fieldLabel,
  conflict,
  placeholder,
  maxLength,
  onRestore,
  onClose,
}: {
  itemType: string;
  fieldLabel: string;
  conflict: RestoreConflict;
  placeholder?: string;
  maxLength?: number;
  onRestore: (id: string, newValue: string) => Promise<{ ok: true } | { ok: false; message: string }>;
  onClose: () => void;
}) {
  const [value, setValue] = useState(conflict.currentValue);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setValue(conflict.currentValue);
    setError(undefined);
  }, [conflict.id, conflict.currentValue]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) {
      setError(`Enter a ${fieldLabel.toLowerCase()}.`);
      return;
    }
    setBusy(true);
    setError(undefined);
    const res = await onRestore(conflict.id, trimmed);
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    onClose();
  }

  return (
    <Dialog
      name={`Restore ${itemType}`}
      title={`Restore ${itemType}`}
      description={conflict.message}
      busy={busy}
      onClose={onClose}
    >
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <TextField
          label={`New ${fieldLabel.toLowerCase()}`}
          value={value}
          error={error}
          placeholder={placeholder}
          maxLength={maxLength}
          disabled={busy}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(undefined);
          }}
        />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Restoring…" : `Restore ${itemType}`}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
