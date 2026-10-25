A labeled text input with an optional error message under it.

- The label sits above the input in `slate-700`. Write it as a noun ("Email", "Boat length (ft)").
- `error` turns the border `red-400` and shows the message in `red-600`. Put the server's message here when it names the field.
- On submit, scroll to the first field with an error and also flash a summary.
- The consumer provides `label`, `value`/`onChange` and any native input props.

Hand-written from `web/src/ui/TextField.tsx`.
