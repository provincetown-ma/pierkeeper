The one push button: `primary` fills with the municipality's `brand`, `secondary` is an outlined `slate-500` button.

- Use **one primary** per form or panel, for the action that moves the person forward. Use secondary for Cancel and side actions.
- Label it with what happens, with the amount when money moves: "Issue permit · collect $40.00".
- `size="sm"` for dense panels (the admin side menu, card action rows).
- The consumer provides the label (children), `onClick` or `type="submit"`, and any native button props.
- A React `ref` reaches the native button for focus restoration, including the vessel photo viewer.
- White on the default sky brand is 2.8:1: a municipality's brand should be at least as dark as `#0369a1`.

Hand-written from `web/src/ui/Button.tsx`.
