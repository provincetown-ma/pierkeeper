package alerts

import (
	"fmt"
	"time"
)

// maxEvents bounds the memory of one Spike in an error storm. The count then reads
// "at least maxEvents".
const maxEvents = 5000

// recentShown is how many recent events an alert email lists.
const recentShown = 5

// Spike counts events in a sliding window and fires its alert when the count reaches
// the threshold. It resolves (one recovery email) when the count drops below it again.
type Spike struct {
	a         *Alerter
	key       string
	what      string // "server error", "browser error"
	threshold int
	window    time.Duration

	events []spikeEvent // guarded by a.mu
}

type spikeEvent struct {
	at    time.Time
	label string
}

// NewSpike registers a counter on the Alerter. `what` is the singular noun the email
// uses ("server error").
func (a *Alerter) NewSpike(key, what string, threshold int, window time.Duration) *Spike {
	s := &Spike{a: a, key: key, what: what, threshold: threshold, window: window}
	a.mu.Lock()
	a.spikes = append(a.spikes, s)
	a.mu.Unlock()
	return s
}

// ServerErrors is the 5xx counter: 10 or more in 5 minutes.
func (a *Alerter) ServerErrors() *Spike {
	return a.NewSpike(KeyServerErrors, "server error", 10, 5*time.Minute)
}

// ClientErrors is the browser-error counter: 20 or more in 10 minutes.
func (a *Alerter) ClientErrors() *Spike {
	return a.NewSpike(KeyClientErrors, "browser error", 20, 10*time.Minute)
}

// Record counts one event. `label` identifies it in the email (a request id and path, or
// a message and page).
func (s *Spike) Record(label string) {
	s.a.mu.Lock()
	now := s.a.now()
	s.events = append(s.events, spikeEvent{at: now, label: label})
	if len(s.events) > maxEvents {
		s.events = s.events[len(s.events)-maxEvents:]
	}
	s.pruneLocked(now)
	n := len(s.events)
	if n < s.threshold {
		s.a.mu.Unlock()
		return
	}
	body := s.bodyLocked(n)
	s.a.mu.Unlock()
	s.a.Fire(s.key, s.a.Subject(fmt.Sprintf("%s in %s", plural(n, s.what), minutes(s.window))), body)
}

// Count returns the number of events in the window now.
func (s *Spike) Count() int {
	s.a.mu.Lock()
	defer s.a.mu.Unlock()
	s.pruneLocked(s.a.now())
	return len(s.events)
}

func (s *Spike) check() {
	s.a.mu.Lock()
	s.pruneLocked(s.a.now())
	n := len(s.events)
	s.a.mu.Unlock()
	if n < s.threshold {
		s.a.Resolve(s.key, s.a.Subject(fmt.Sprintf("%ss are back to normal", s.what)), []string{
			fmt.Sprintf("Harbor Master recorded %d %ss in the last %s. The alert threshold is %d.", n, s.what, minutes(s.window), s.threshold),
		})
	}
}

func (s *Spike) pruneLocked(now time.Time) {
	cut := 0
	for cut < len(s.events) && now.Sub(s.events[cut].at) > s.window {
		cut++
	}
	if cut > 0 {
		s.events = append(s.events[:0], s.events[cut:]...)
	}
}

func (s *Spike) bodyLocked(n int) []string {
	count := fmt.Sprintf("%d", n)
	if n >= maxEvents {
		count = fmt.Sprintf("at least %d", n)
	}
	body := []string{
		fmt.Sprintf("Harbor Master recorded %s %ss in the last %s. The alert threshold is %d.", count, s.what, minutes(s.window), s.threshold),
		"The most recent:",
	}
	for i := len(s.events) - 1; i >= 0 && i >= len(s.events)-recentShown; i-- {
		e := s.events[i]
		body = append(body, e.at.UTC().Format("15:04:05 UTC")+" — "+e.label)
	}
	body = append(body, "Search the deploy logs for each req= id to find the cause.")
	return body
}

func minutes(d time.Duration) string {
	m := int(d / time.Minute)
	if m == 1 {
		return "1 minute"
	}
	return fmt.Sprintf("%d minutes", m)
}
