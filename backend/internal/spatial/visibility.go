package spatial

// ownerProps decides what a mooring feature exposes about ownership, enforced
// server-side. Admins always see full owner info; otherwise the tenant's
// ownership_visibility policy governs what boaters/visitors see.
func ownerProps(asAdmin bool, policy, status string, ownerName, ownerID *string) map[string]any {
	p := map[string]any{}
	if asAdmin {
		p["status"] = status
		if ownerID != nil {
			p["ownerUserId"] = *ownerID
		}
		if ownerName != nil {
			p["ownerName"] = *ownerName
		}
		return p
	}
	switch policy {
	case "fully_hidden":
		// expose nothing about status or identity
	case "owner_names_public":
		p["status"] = status
		if status == "assigned" && ownerName != nil {
			p["ownerName"] = *ownerName
		}
	default: // occupancy_only
		p["status"] = status
		p["occupied"] = status == "assigned"
	}
	return p
}
