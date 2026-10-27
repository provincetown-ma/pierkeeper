# PhotoUploadList

Source: `web/src/ui/PhotoUploadList.tsx`. Transport: `web/src/lib/uploadForm.ts`.

Use the same small local thumbnail, filename, status and progress bar wherever photos upload.
The bar has explicit CSS track/fill styling; it does not depend on a browser's native progress appearance.
Known byte totals supply an accessible percentage. Unknown totals show an indeterminate bar without an invented number.

Callers own publication and permissions. A selected file does not imply permission to publish it.
The Logbook stages private drafts and requires Send. The Add photos modal waits for Add photos.
Profile pickers preserve their existing file-picker confirmation before saving, with a busy progress dialog.

The list accepts selected, queued, uploading, processing, ready, saved, error and cancelled states.
Optional remove, cancel and retry actions reflect the caller's lifecycle. The Logbook offers all three;
committing photo/profile actions retain their existing busy guard. Close/cancel before confirmation publishes nothing.

A staff batch is one multipart request and one notification. Show an accurate aggregate Batch upload progress bar;
do not divide that percentage among files. Their individual bars stay indeterminate until the batch is processed.

Use `usePhotoPreviews` for selection-only flows; it revokes object URLs on removal, replacement and unmount.
The private-draft queue additionally handles cancellation races and protected explicit sends.
