-- Down drops what 0082 added: every product (an unsold one is lost; a sold one blocks the
-- down below), every sales row, and the account settings on the memberships (account_allowed,
-- account_limit_cents), plus the sales.record permission.
-- Refuse while a product line exists: dropping the columns would lose what was sold.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM charges WHERE kind = 'product') THEN
        RAISE EXCEPTION '0082 down: product charges exist; they cannot be removed without losing sales';
    END IF;
END $$;

UPDATE users SET permissions = array_remove(permissions, 'sales.record');
ALTER TABLE users DROP COLUMN IF EXISTS account_limit_cents;
ALTER TABLE users DROP COLUMN IF EXISTS account_allowed;

DROP INDEX IF EXISTS idx_charges_unbilled_account;
DROP INDEX IF EXISTS idx_charges_product;
ALTER TABLE charges DROP CONSTRAINT IF EXISTS charges_product_line_check;
ALTER TABLE charges DROP COLUMN IF EXISTS sold_by_user_id;
ALTER TABLE charges DROP COLUMN IF EXISTS on_account;
ALTER TABLE charges DROP COLUMN IF EXISTS sale_id;
ALTER TABLE charges DROP COLUMN IF EXISTS unit_price_cents;
ALTER TABLE charges DROP COLUMN IF EXISTS quantity;
ALTER TABLE charges DROP COLUMN IF EXISTS product_id;
ALTER TABLE charges DROP CONSTRAINT charges_kind_check;
ALTER TABLE charges ADD CONSTRAINT charges_kind_check
    CHECK (kind IN ('permit_fee','waitlist_fee','convenience_fee','manual'));

DROP TABLE IF EXISTS sales;
DROP TABLE IF EXISTS products;
