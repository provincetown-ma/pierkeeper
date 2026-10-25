The stack of transient messages at the top center of the screen (the `useFlash()` viewport), shown here in place.

- `success` and `info` disappear after about 4 seconds; `error` stays until the person dismisses it.
- Click the message or × to dismiss. An identical message in a row is shown once.
- Prefer the server's message to a generic one: "Line 2: 9500-OFF is not an active GL code. Choose another one."
- In the app, call `useFlash().success(text)`; do not render the viewport yourself.

Hand-written from `web/src/flash/FlashProvider.tsx`.
