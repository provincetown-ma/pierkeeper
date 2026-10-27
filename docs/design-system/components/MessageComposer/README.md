The shared composing UI lives in `web/src/messages/MessageComposer.tsx`.

It renders a group, never a form. Pages and API adapters own their drafts and send behavior.
Use it for vessel conversations, permit correspondence and the existing general-message page.

- Supply recipient/about context, a controlled body, send action and busy state.
- Optional slots supply photo controls, delivery choices, explanatory text and errors.
- Ask for a reply is optional. The permit adapter retains its request-info endpoint and status transition.
- A disabled reason replaces the composing controls.
- General messages use `showSend={false}` and retain their existing audience preview, subject and confirmation controls.
- Staff vessel attachments remain private until send. Failed sends retain the draft.
- In app stays on for vessel messages. Email appears only with supported server capability; SMS stays unavailable.
- A recorded provider acceptance can show Email sent. It does not establish delivery.

The component uses existing Button, border, spacing and text conventions. It introduces no design tokens.
