A row of tabs, each with an optional count; the active tab is underlined in `brand`.

- The component renders the tablist only; the caller keeps the selected key and renders the panel.
- Put the count in the tab when it helps the person decide where to look ("Pending 3").
- The admin console keeps the tab in the URL (`?tab=`).

Hand-written from `web/src/ui/Tabs.tsx`.
