# SortableTable

Source: `web/src/ui/SortableTable.tsx` (with `web/src/ui/SortableTableColumns.tsx`, `web/src/ui/tablePreferences.ts`, and `web/src/lib/useIsPhone.ts`).

Shared Tideline table control for long record lists (`#417`, `#177`, `#197`, `#198`).

- **Single-line cells:** Each cell holds one value on one line (`whitespace-nowrap`, `truncate`). Never stack lines inside a table cell.
- **Sorting:** Click a sortable column heading to sort ascending. Click it again to reverse the direction. Sorted headings set `aria-sort` and show an arrow glyph (`↑`, `↓`, `↕`). Pass `sort` and `onSortChange` for server-side sorting, or omit `sort` for client-side sorting.
- **Sticky header and first column:** The header row stays at the top during vertical scroll (`maxHeight` on the scroll frame). The first data column (and checkbox column when enabled) stays at the left during horizontal scroll.
- **Row density:** The toolbar offers `Comfortable` and `Compact` row heights and saves the choice in `localStorage` per `storageKey`.
- **Saved views, search, and filters:** Optional `views` render as tabs above the table. Search and `filters` sit in one toolbar row. Switching views clears selected rows.
- **Column chooser:** On desktop, `Columns` opens an inline chooser panel (`Choose columns`). The primary link column stays locked visible. Users can show, hide, and reorder other columns with pointer drag or `Up`/`Down` buttons, spoken `aria-live` updates, `Reset to default`, and `Done`. Save errors stay inline with `Retry` and keep the draft open. Closing the panel restores focus to `Columns`. Choices save in `localStorage` per `storageKey`.
- **Row selection:** Enable `selectable` to add `Select every row on this page` (with indeterminate state), `Select <name>` row checkboxes, and a desktop status bar (`role="status"`) with `N selected`, bulk actions, and `Clear`. Checkbox and interactive-control clicks never trigger row navigation.
- **Mobile (`390 px`):** Below `768 px`, `SortableTable` hides `Columns`, row checkboxes, and the bulk action bar, and renders stacked cards (`renderMobileCard` or the built-in card fallback).
