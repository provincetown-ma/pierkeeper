-- Down drops what 0088 added. Refuse while an online purchase exists: its settlement has no
-- value before 0088.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM sales WHERE settlement = 'online') THEN
        RAISE EXCEPTION '0088 down: online purchases exist; their settlement has no value before 0088';
    END IF;
END $$;

DROP TABLE IF EXISTS purchase_tokens;

ALTER TABLE sales DROP CONSTRAINT sales_settlement_check;
ALTER TABLE sales ADD CONSTRAINT sales_settlement_check
    CHECK (settlement IN ('account','paid','pay_on_phone'));

ALTER TABLE products DROP COLUMN IF EXISTS online_sale;
