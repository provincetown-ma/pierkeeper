# Dialog

Source: `web/src/ui/Dialog.tsx`.

Vessel photo uploads and the photo viewer share this modal. Use one dialog at a time.
Provide `name`, `onClose` and the authorized content. `title` and `description` explain upload tasks.
The upload uses `max-w-lg`; `wide` gives the image viewer `max-w-4xl`.
White surface, slate border, rounded-xl corners and a dim slate backdrop follow the existing photo-viewer pattern.
Padding grows from 16px to 24px at the small breakpoint. Content scrolls within the viewport.

The dialog renders into the document body. Its Close button receives focus.
Tab and Shift+Tab stay inside. The page behind it is inert, hidden from assistive technology and scroll-locked.
Escape and Close call `onClose`. Unmount restores the page and the invoking control's focus when it still exists.
The photo manager supplies a fallback after deletion removes a thumbnail.

`busy` sets the busy state, disables Close and ignores Escape. Callers disable their form controls and Cancel too.
Use this during uploads that cannot be cancelled safely. Never imply that closing cancels a request already sent.
