`StateGlyph` renders one of the six Tideline state marks beside its visible state word.

Use `StateGlyph` on pages and panels that use the Tideline visual language (`web/src/tideline/StateGlyph.tsx`). Legacy pages keep `StatusBadge` until each page moves to Tideline.

## The six states

Each state uses a distinct SVG shape so color is never the only signal (`docs/designs/tideline/screens/language-desktop.png`). Chart magenta (`#C8197C`) appears only on states that need a person to act.

| `state` | Default word | `data-shape` | Needs action | Visual mark |
| --- | --- | --- | --- | --- |
| `held` | `Held` | `dot` | No | Solid Abyss (`#0D1B1E`) circle. |
| `open` | `Open` | `open-ring` | No | Paper (`#FBFCFB`) circle with an Abyss (`#0D1B1E`) ring. |
| `asked_for` | `Asked for` | `halo-dot` | Yes | Chart magenta (`#C8197C`) circle inside a translucent magenta halo. |
| `offered` | `Offered` | `thick-ring` | Yes | Paper (`#FBFCFB`) circle with a thick Chart magenta (`#C8197C`) ring. |
| `in_grace` | `In grace` | `half-dot` | No | Half Abyss (`#0D1B1E`) and half Paper (`#FBFCFB`) circle with an Abyss ring. |
| `lapses_soon` | `Lapses soon` | `ringed-dot` | Yes | Abyss (`#0D1B1E`) circle inside a Fog (`#EDF0EF`) gap and a Chart magenta (`#C8197C`) ring. |

## Props

- `state`: one of `held`, `open`, `asked_for`, `offered`, `in_grace`, or `lapses_soon`.
- `label` (optional): custom text that replaces the default state word. If `label` is empty or whitespace, the component renders the default state word.
- `size` (optional): `"sm"` renders a 14 px glyph, and `"md"` (default) renders a 20 px glyph.
- `className` (optional): extra CSS classes on the outer `<span>`.

## Accessibility

- The `<svg>` carries `aria-hidden="true"`, `focusable="false"`, `data-state`, and `data-shape`.
- Screen readers announce the visible text word once without duplicate SVG labels.
- Action-needed states use `text-tideline-magenta` (`#C8197C`), and non-action states use `text-tideline-slate` (`#3F5157`). Both meet WCAG 2.2 AA contrast on Paper (`#FBFCFB`).

## Mapping domain statuses with `stateForDomainStatus`

`stateForDomainStatus(status: string): TidelineState | null` converts a domain status string into a `TidelineState`. It trims whitespace, converts characters to lowercase, and replaces spaces or hyphens with underscores before it checks the lookup table. It returns `null` when no state matches.

| Domain statuses | `TidelineState` |
| --- | --- |
| `held`, `assigned`, `granted`, `active`, `placed`, `accepted` | `held` |
| `open`, `available`, `waitlisted` | `open` |
| `asked_for`, `submitted`, `pending`, `under_review`, `requested`, `awaiting_applicant` | `asked_for` |
| `offered`, `proposed` | `offered` |
| `in_grace`, `grace`, `lapsing` | `in_grace` |
| `lapses_soon`, `expiring`, `due` | `lapses_soon` |
