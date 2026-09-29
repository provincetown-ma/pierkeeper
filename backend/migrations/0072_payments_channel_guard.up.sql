-- Railway runs /migrate while the OLD server still serves traffic. The old binary
-- inserts an online card attempt with method = 'card' and no channel. The column
-- default then makes it channel = 'offline'. The one-pending-attempt index, the charge
-- guard and the pending lookups do not see an offline row, and a later refund of it is
-- recorded offline only: the ledger says refunded, but Stripe never returns the money.
-- This trigger derives the channel from the method on every write, so an old binary
-- cannot write a wrong channel. Today every card or bank payment is an online attempt.
CREATE FUNCTION payments_channel_from_method() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    NEW.channel := CASE WHEN NEW.method IN ('card','us_bank_account') THEN 'online' ELSE 'offline' END;
    RETURN NEW;
END;
$$;

CREATE TRIGGER payments_channel_from_method
BEFORE INSERT OR UPDATE OF method, channel ON payments
FOR EACH ROW EXECUTE FUNCTION payments_channel_from_method();

-- Correct the rows that the old binary wrote between 0071 and 0072. Safe to run again.
UPDATE payments SET channel = 'online'
WHERE method IN ('card','us_bank_account') AND channel <> 'online';
