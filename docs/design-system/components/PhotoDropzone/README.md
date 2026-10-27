# PhotoDropzone

Source: `web/src/ui/PhotoDropzone.tsx`.

A dashed, slate target says **Drop photos here** and **or choose photos**.
The entire inner button opens the native multiple-file picker. It supports Enter, Space and touch.
`compact` reduces padding for the Logbook composer. The modal keeps its existing full-size target.

File drags darken the border and background and show **Release to add photos**.
A nested drag counter keeps the highlight stable over child controls. Drop, leave, drag-end and window blur reset it.
File drops outside the target are prevented from navigating away while a zone is mounted.
`busy` or `disabled` prevents file selection and drops. Busy state says **Uploading photos…**.

JPEG, PNG and WebP files are accepted, up to 20 MiB each. Empty files are refused.
Validation applies equally to dropped and browsed files. One invalid file rejects the incoming selection and keeps the prior draft.
The server still validates the actual bytes, authorization and photo counts.

The caller owns files and errors through `onFiles` and `onError`; the target never uploads or sends.
The vessel modal replaces its selection and waits for Add photos. The composer appends up to ten attachments and waits for Send.
Keep these contexts separate. The composer uses `inputLabel="Add photos to the message"` for its file control.
