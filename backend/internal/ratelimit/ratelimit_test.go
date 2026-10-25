package ratelimit

import (
	"strconv"
	"testing"
	"time"
)

func TestLimiterBurstThenRefill(t *testing.T) {
	now := time.Date(2026, 10, 25, 12, 0, 0, 0, time.UTC)
	l := New(30, time.Minute)
	l.SetClock(func() time.Time { return now })

	for i := 0; i < 30; i++ {
		if !l.Allow("1.2.3.4") {
			t.Fatalf("event %d refused inside the burst", i+1)
		}
	}
	if l.Allow("1.2.3.4") {
		t.Fatal("31st event in the same instant allowed")
	}
	// Another client is not affected.
	if !l.Allow("5.6.7.8") {
		t.Fatal("a second key was refused")
	}
	// 2 seconds refill 1 token (30 per minute).
	now = now.Add(2 * time.Second)
	if !l.Allow("1.2.3.4") {
		t.Fatal("no token after the refill")
	}
	if l.Allow("1.2.3.4") {
		t.Fatal("more than one token after 2 seconds")
	}
	// A long pause refills to the burst, never above it.
	now = now.Add(time.Hour)
	for i := 0; i < 30; i++ {
		if !l.Allow("1.2.3.4") {
			t.Fatalf("event %d refused after a long pause", i+1)
		}
	}
	if l.Allow("1.2.3.4") {
		t.Fatal("the bucket grew above the burst")
	}
}

func TestLimiterBoundsMemory(t *testing.T) {
	now := time.Date(2026, 10, 25, 12, 0, 0, 0, time.UTC)
	l := New(2, time.Minute)
	l.SetClock(func() time.Time { return now })
	for i := 0; i < maxKeys+10; i++ {
		l.Allow(strconv.Itoa(i))
	}
	if len(l.buckets) > maxKeys {
		t.Fatalf("buckets = %d, want at most %d", len(l.buckets), maxKeys)
	}
}
