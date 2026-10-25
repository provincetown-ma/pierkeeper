The Save control for a form that stays on the page after saving: its state is the lasting proof that a change was kept.

- Disabled while the form matches what was last saved (`dirty` false); "Saving…" while `busy`; "Saved ✓" for 2.5 seconds after a save, then disabled again.
- The page keeps a snapshot of the last accepted values and passes `dirty`.
- Use it for edit-in-place panels only. A create form collapses and shows the new item; a single-form detail page returns to its list.

Hand-written from `web/src/ui/SaveButton.tsx`.
