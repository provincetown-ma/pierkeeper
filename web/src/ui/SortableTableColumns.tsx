import { useEffect, useRef, useState } from "react";
import { moveColumnOrder, type TableColumnPreferences } from "./tablePreferences";

export interface ColumnChooserItem {
  key: string;
  label: string;
  locked: boolean;
}

export function SortableTableColumnsPanel({
  panelId,
  tableLabel,
  items,
  preferences,
  saveError,
  saving = false,
  onChange,
  onReset,
  onDone,
  onRetrySave,
  onCancelClose,
}: {
  panelId: string;
  tableLabel: string;
  items: readonly ColumnChooserItem[];
  preferences: TableColumnPreferences;
  saveError: string | null;
  saving?: boolean;
  onChange: (next: TableColumnPreferences) => void;
  onReset: () => void;
  onDone: () => void;
  onRetrySave: () => void;
  onCancelClose: () => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const [announcement, setAnnouncement] = useState("");
  const [draggedKey, setDraggedKey] = useState<string | null>(null);

  useEffect(() => {
    const firstControl = panelRef.current?.querySelector<HTMLElement>(
      "input:not(:disabled), button:not(:disabled)",
    );
    if (firstControl) {
      firstControl.focus();
    } else {
      panelRef.current?.focus();
    }
  }, []);

  const itemByKey = new Map(items.map((item) => [item.key, item]));
  const orderedItems = preferences.order
    .map((key) => itemByKey.get(key))
    .filter((item): item is ColumnChooserItem => Boolean(item));
  const hiddenSet = new Set(preferences.hidden);
  const lockedCount = orderedItems.filter((item) => item.locked).length;

  function toggleColumn(item: ColumnChooserItem) {
    if (item.locked) return;
    const isHidden = hiddenSet.has(item.key);
    const nextHidden = isHidden
      ? preferences.hidden.filter((key) => key !== item.key)
      : [...preferences.hidden, item.key];
    onChange({ order: preferences.order, hidden: nextHidden });
    setAnnouncement(isHidden ? `Showed ${item.label} column.` : `Hid ${item.label} column.`);
  }

  function moveColumn(fromIndex: number, toIndex: number) {
    const nextOrder = moveColumnOrder(preferences.order, lockedCount, fromIndex, toIndex);
    if (nextOrder === preferences.order || nextOrder.every((k, idx) => k === preferences.order[idx])) {
      return;
    }
    const movedKey = preferences.order[fromIndex];
    const movedItem = itemByKey.get(movedKey);
    onChange({ order: nextOrder, hidden: preferences.hidden });
    if (movedItem) {
      setAnnouncement(`Moved ${movedItem.label} to position ${toIndex + 1} of ${nextOrder.length}.`);
    }
  }

  return (
    <section
      id={panelId}
      ref={panelRef}
      tabIndex={-1}
      aria-label="Choose columns"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onCancelClose();
        }
      }}
      className="rounded-xl border border-tideline-line bg-tideline-paper p-4 shadow-xs outline-hidden"
    >
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>

      <p className="mb-3 text-sm text-tideline-slate">
        Show, hide, and reorder columns for {tableLabel}. Your choices save on this browser.
      </p>

      <ul className="space-y-2" aria-label="Table columns">
        {orderedItems.map((item, index) => {
          const visible = item.locked || !hiddenSet.has(item.key);
          const canMoveUp = !item.locked && index > lockedCount;
          const canMoveDown = !item.locked && index < orderedItems.length - 1;

          return (
            <li
              key={item.key}
              draggable={!item.locked}
              onDragStart={() => {
                if (!item.locked) setDraggedKey(item.key);
              }}
              onDragOver={(event) => {
                if (!item.locked && draggedKey && draggedKey !== item.key) {
                  event.preventDefault();
                }
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (!draggedKey || item.locked) return;
                const fromIndex = preferences.order.indexOf(draggedKey);
                setDraggedKey(null);
                if (fromIndex !== -1) {
                  moveColumn(fromIndex, index);
                }
              }}
              onDragEnd={() => setDraggedKey(null)}
              className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border border-tideline-line px-3 py-2 text-sm ${
                item.locked ? "bg-tideline-deep" : "bg-tideline-fog/60"
              }`}
            >
              <label className="inline-flex min-w-0 items-center gap-2 text-tideline-abyss">
                <input
                  type="checkbox"
                  checked={visible}
                  disabled={item.locked}
                  onChange={() => toggleColumn(item)}
                  className="h-4 w-4 rounded border-tideline-line accent-tideline-magenta"
                />
                <span className="font-medium">{item.label}</span>
                {item.locked && (
                  <span className="text-xs text-tideline-muted">Always visible</span>
                )}
              </label>

              {!item.locked && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label={`Move ${item.label} up`}
                    disabled={!canMoveUp}
                    onClick={() => moveColumn(index, index - 1)}
                    className="rounded-md border border-tideline-line bg-tideline-paper px-2 py-1 text-xs font-medium text-tideline-abyss hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Up
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${item.label} down`}
                    disabled={!canMoveDown}
                    onClick={() => moveColumn(index, index + 1)}
                    className="rounded-md border border-tideline-line bg-tideline-paper px-2 py-1 text-xs font-medium text-tideline-abyss hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Down
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {saveError && (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700"
        >
          <span>{saveError}</span>
          <button
            type="button"
            onClick={onRetrySave}
            disabled={saving}
            className="rounded-md border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:opacity-50"
          >
            Retry
          </button>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => {
            onReset();
            setAnnouncement("Columns reset to default.");
          }}
          disabled={saving}
          className="rounded-lg border border-tideline-line bg-tideline-paper px-3 py-1.5 text-sm font-medium text-tideline-abyss hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:opacity-50"
        >
          Reset to default
        </button>
        <button
          type="button"
          onClick={onDone}
          disabled={saving}
          className="rounded-lg bg-tideline-magenta px-3.5 py-1.5 text-sm font-medium text-white hover:bg-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:opacity-50"
        >
          {saving ? "Saving…" : "Done"}
        </button>
      </div>
    </section>
  );
}
