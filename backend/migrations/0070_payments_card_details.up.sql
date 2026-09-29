-- The card that paid, as the payer and the harbormaster recognize it: its brand ("visa")
-- and last four digits. Stripe returns them only when asked, so settlement fetches them once
-- and stores them here. Both stay NULL for an offline payment, and for a card payment whose
-- details could not be read yet (the server fills those on its next start).
ALTER TABLE payments
    ADD COLUMN card_brand text,
    ADD COLUMN card_last4 text CHECK (card_last4 IS NULL OR card_last4 ~ '^[0-9]{4}$');
