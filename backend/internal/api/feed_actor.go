package api

import (
	"net/http"

	"github.com/arelenglish/harbor_master/backend/internal/auth"
	"github.com/arelenglish/harbor_master/backend/internal/feed"
)

// feedActor puts the signed-in person in the request context as the live feed's actor
// (feed.WithActor), so a service names who acted. An anonymous request has none: a write it
// makes is recorded as the system unless the site names the actor itself.
func feedActor(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if id, ok := auth.IdentityFrom(r.Context()); ok {
			kind, mid, name := feed.Actor(id.Role, id.MembershipID, id.DisplayName, id.Email)
			r = r.WithContext(feed.WithActor(r.Context(), kind, mid, name))
		}
		next.ServeHTTP(w, r)
	})
}

// platformFeedActor runs on the platform console's routes, after RequireSuperAdmin. Console
// work that a town's Logbook records (for example the start view of the harbor map) is the
// platform's work, so the actor is staff, not a resident. It names no town record: the super
// user may have none in that town. It gives no access: the route guards decide that.
func platformFeedActor(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if id, ok := auth.IdentityFrom(r.Context()); ok && id.IsPlatformAdmin {
			name := id.DisplayName
			if name == "" {
				name = id.Email
			}
			r = r.WithContext(feed.WithActor(r.Context(), feed.ActorStaff, nil, name))
		}
		next.ServeHTTP(w, r)
	})
}
