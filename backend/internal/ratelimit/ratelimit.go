// Package ratelimit is an in-memory token bucket per key (a client address). It is for
// one server process: a restart clears it, and two instances do not share it. That is
// enough to stop one browser from flooding a public endpoint.
package ratelimit

import (
	"sync"
	"time"
)

// maxKeys bounds the memory. When the map is full, the full buckets (keys that are idle)
// are dropped first.
const maxKeys = 10000

// Limiter allows `burst` events at once per key and refills at `burst` per `per`.
type Limiter struct {
	mu      sync.Mutex
	burst   float64
	rate    float64 // tokens per second
	now     func() time.Time
	buckets map[string]*bucket
}

type bucket struct {
	tokens float64
	at     time.Time
}

// New returns a Limiter: `burst` events per `per` for each key (for example 30 per minute).
func New(burst int, per time.Duration) *Limiter {
	return &Limiter{
		burst:   float64(burst),
		rate:    float64(burst) / per.Seconds(),
		now:     time.Now,
		buckets: map[string]*bucket{},
	}
}

// SetClock replaces the clock (tests).
func (l *Limiter) SetClock(now func() time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.now = now
}

// Allow takes one token for key. False = the key is over its limit.
func (l *Limiter) Allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	b, ok := l.buckets[key]
	if !ok {
		if len(l.buckets) >= maxKeys {
			l.evictLocked(now)
		}
		b = &bucket{tokens: l.burst, at: now}
		l.buckets[key] = b
	}
	b.tokens += now.Sub(b.at).Seconds() * l.rate
	if b.tokens > l.burst {
		b.tokens = l.burst
	}
	b.at = now
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

// evictLocked drops the buckets that are full again (idle keys). If none is full, it
// clears the map, which only makes the limit more generous for a moment.
func (l *Limiter) evictLocked(now time.Time) {
	for k, b := range l.buckets {
		if b.tokens+now.Sub(b.at).Seconds()*l.rate >= l.burst {
			delete(l.buckets, k)
		}
	}
	if len(l.buckets) >= maxKeys {
		l.buckets = map[string]*bucket{}
	}
}
