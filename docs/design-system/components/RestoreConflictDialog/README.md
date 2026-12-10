# RestoreConflictDialog

Source: `web/src/ui/RestoreConflictDialog.tsx`.

Use this dialog when restoring an archived item fails because its code, name, or slug conflicts with an active item.
It wraps `Dialog`, `TextField`, and `Button` with a portal-mounted form so it never nests inside another form.

Provide `itemType`, `fieldLabel`, `conflict` (`{ id, currentValue, message }`), `onRestore`, and `onClose`.
The server's conflict message explains what collided. Submitting sends the updated value and keeps the dialog open with an inline field error if validation or restore fails.
