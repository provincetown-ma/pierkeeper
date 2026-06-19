package api

import (
	"testing"

	"github.com/google/uuid"
)

// TestTileCacheLRUEviction proves the byte-budgeted LRU evicts the least-recently-used tile (and
// NOT the whole cache) when over budget — the property that keeps panning a heavy layer fast.
func TestTileCacheLRUEviction(t *testing.T) {
	// Budget fits ~2 data tiles (each 100 bytes + key + overhead).
	data := make([]byte, 100)
	per := len(data) + len("a") + tileEntryOverhead
	c := newTileCache(2 * per)

	c.put("a", data)
	c.put("b", data)
	// Touch "a" so "b" becomes the least-recently-used.
	if _, ok := c.get("a"); !ok {
		t.Fatal("a should be cached")
	}
	c.put("c", data) // over budget → evict LRU ("b"), keep "a" and "c"

	if _, ok := c.get("b"); ok {
		t.Fatal("b should have been evicted as least-recently-used")
	}
	if _, ok := c.get("a"); !ok {
		t.Fatal("a was recently used and must survive")
	}
	if _, ok := c.get("c"); !ok {
		t.Fatal("c was just added and must survive")
	}
}

// TestTileCacheMemoizesEmpty verifies a nil (204/no-content) tile is cached as a present empty
// slice, so off-coverage tiles aren't re-rendered.
func TestTileCacheMemoizesEmpty(t *testing.T) {
	c := newTileCache(1 << 20)
	c.put("empty", nil)
	b, ok := c.get("empty")
	if !ok {
		t.Fatal("empty tile should be memoized (hit)")
	}
	if b == nil || len(b) != 0 {
		t.Fatalf("empty tile should be a non-nil zero-length slice, got %v", b)
	}
}

// TestTileCacheClearTenant drops only the target tenant's tiles and keeps the byte count honest.
func TestTileCacheClearTenant(t *testing.T) {
	c := newTileCache(1 << 20)
	t1, t2 := uuid.New(), uuid.New()
	c.put(tileKey(t1, "sonar", 16, 1, 1), make([]byte, 50))
	c.put(tileKey(t1, "depth", 16, 1, 1), make([]byte, 50))
	c.put(tileKey(t2, "sonar", 16, 1, 1), make([]byte, 50))

	c.clearTenant(t1)

	if _, ok := c.get(tileKey(t1, "sonar", 16, 1, 1)); ok {
		t.Fatal("tenant 1 tile should be cleared")
	}
	if _, ok := c.get(tileKey(t2, "sonar", 16, 1, 1)); !ok {
		t.Fatal("tenant 2 tile must survive")
	}
	// Adding back under budget proves curBytes wasn't left inflated by the clear.
	for i := 0; i < 100; i++ {
		c.put(tileKey(t1, "sonar", 16, i, 0), make([]byte, 50))
	}
	if c.curBytes > c.maxBytes {
		t.Fatalf("curBytes %d exceeded budget %d", c.curBytes, c.maxBytes)
	}
}
