// Package seed holds the demo seed SQL. `make seed` and `harbor start` run seed.sql with
// psql on a local database; a Railway PR environment loads the same file through
// internal/previewdb after its migrations.
package seed

import _ "embed"

// DemoSQL is seed.sql: the Provincetown, Gloucester, Truro and Wellfleet demo
// municipalities with their permit type, vessel types, profile fields and harbor geometry.
// It is idempotent and it must run as the database superuser (it writes every tenant's rows
// past RLS). With the setting seed.new_only = 'on' it writes only to the demo municipalities
// that the run adds (internal/previewdb uses this on a database that has municipalities).
//
//go:embed seed.sql
var DemoSQL string
