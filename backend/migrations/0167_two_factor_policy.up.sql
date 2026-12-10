-- Two-factor policy of each town (issue #634). A town can require two-factor sign-in for its
-- employees (people with an admin grant), its customers (every other signed-in person), or both.
-- The server reads these columns on each request, so a change applies at the next request.
ALTER TABLE tenants
  ADD COLUMN two_factor_employees boolean NOT NULL DEFAULT false,
  ADD COLUMN two_factor_customers boolean NOT NULL DEFAULT false;
