ALTER TABLE tenants
  DROP COLUMN IF EXISTS two_factor_customers,
  DROP COLUMN IF EXISTS two_factor_employees;
