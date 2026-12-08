package db_test

import (
	"flag"
	"os"
	"testing"
)

// TestMain limits the parallel tests of this package to 4. A migration test makes the database
// server work (it applies up to 124 migrations), and it does not only wait. With the default
// (one test for each processor of this machine) the server had no time left for the other
// packages, and a health check with a deadline failed there. A -parallel flag on the command
// line still wins: m.Run parses the flags after this.
func TestMain(m *testing.M) {
	_ = flag.Set("test.parallel", "4")
	os.Exit(m.Run())
}
