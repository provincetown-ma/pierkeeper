package auth

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"time"

	"github.com/alexedwards/scs/v2"
	"github.com/go-webauthn/webauthn/webauthn"
	"github.com/google/uuid"
)

// Session keys of two-factor sign-in (#632).
const (
	sessTFLevel         = "tf_level"          // strength of the check at sign-in, raised by later checks
	sessTFCheckAt       = "tf_check_at"       // Unix time of the last check (sign-in counts)
	sessTFCheckStrength = "tf_check_strength" // strength of that check
	sessTFPendingID     = "tf_pending_identity"
	sessTFPendingUntil  = "tf_pending_until"
	sessTFSetupSecret   = "tf_setup_secret" // a new authenticator secret, sealed, until it is proved
	sessTFSetupUntil    = "tf_setup_until"
	sessTFPasskey       = "tf_passkey" // the server data of one passkey ceremony (#633)
)

// SignInPendingTTL is how long a person has to pass the second step after the password.
const SignInPendingTTL = 5 * time.Minute

// RecentCheckTTL is how long a check lets a person change their factors.
const RecentCheckTTL = 10 * time.Minute

// totpSetupTTL is how long a new authenticator secret waits for its first code.
const totpSetupTTL = 10 * time.Minute

// PutSignInPending records that identityID passed the password and must pass a second factor.
// The session is not signed in: it also signs out any person who was signed in before, so a
// shared browser never stays signed in as an earlier person.
func PutSignInPending(ctx context.Context, m *scs.SessionManager, identityID uuid.UUID, now time.Time) {
	m.Remove(ctx, sessIdentity)
	m.Put(ctx, sessTFPendingID, identityID.String())
	m.Put(ctx, sessTFPendingUntil, now.Add(SignInPendingTTL).Unix())
}

// SignInPending returns the person who passed the password, while the pending step is valid.
func SignInPending(ctx context.Context, m *scs.SessionManager, now time.Time) (uuid.UUID, bool) {
	raw := m.GetString(ctx, sessTFPendingID)
	until := m.GetInt64(ctx, sessTFPendingUntil)
	if raw == "" || until == 0 || now.Unix() > until {
		return uuid.Nil, false
	}
	id, err := uuid.Parse(raw)
	if err != nil {
		return uuid.Nil, false
	}
	return id, true
}

// ClearTwoFactorSession removes every two-factor key. startSession calls it before it records
// a new sign-in.
func ClearTwoFactorSession(ctx context.Context, m *scs.SessionManager) {
	for _, k := range []string{sessTFLevel, sessTFCheckAt, sessTFCheckStrength, sessTFPendingID, sessTFPendingUntil, sessTFSetupSecret, sessTFSetupUntil, sessTFPasskey} {
		m.Remove(ctx, k)
	}
}

// PutSignInStrength records the strength of the sign-in. The sign-in also counts as a check.
func PutSignInStrength(ctx context.Context, m *scs.SessionManager, level Strength, now time.Time) {
	m.Put(ctx, sessTFLevel, int(level))
	PutCheck(ctx, m, level, now)
}

// PutCheck records a check in a signed-in session and raises the session strength to it.
// A weaker check never replaces a stronger check that is still recent.
func PutCheck(ctx context.Context, m *scs.SessionManager, level Strength, now time.Time) {
	if level > SessionStrength(ctx, m) {
		m.Put(ctx, sessTFLevel, int(level))
	}
	if level < Strength(m.GetInt(ctx, sessTFCheckStrength)) && RecentCheck(ctx, m, StrengthNone, now) {
		return
	}
	m.Put(ctx, sessTFCheckAt, now.Unix())
	m.Put(ctx, sessTFCheckStrength, int(level))
}

// SessionStrength is the strength of the session: none, weak, or strong.
func SessionStrength(ctx context.Context, m *scs.SessionManager) Strength {
	return Strength(m.GetInt(ctx, sessTFLevel))
}

// RecentCheck reports whether the session passed a check of at least need in the last
// RecentCheckTTL. need is the strength of the strongest factor of the person (none when the
// person has no factor: then the password or the sign-in itself is the check).
func RecentCheck(ctx context.Context, m *scs.SessionManager, need Strength, now time.Time) bool {
	at := m.GetInt64(ctx, sessTFCheckAt)
	if at == 0 || now.Sub(time.Unix(at, 0)) > RecentCheckTTL {
		return false
	}
	return Strength(m.GetInt(ctx, sessTFCheckStrength)) >= need
}

// PutTOTPSetup keeps a new authenticator secret in the session, sealed with the two-factor key,
// until the person proves it.
func (s *Service) PutTOTPSetup(ctx context.Context, m *scs.SessionManager, identityID uuid.UUID, secret string, now time.Time) error {
	sealed, err := sealSecret(s.twoFactorKey, identityID, []byte(secret))
	if err != nil {
		return err
	}
	m.Put(ctx, sessTFSetupSecret, base64.StdEncoding.EncodeToString(sealed))
	m.Put(ctx, sessTFSetupUntil, now.Add(totpSetupTTL).Unix())
	return nil
}

// TOTPSetupSecret returns the secret from PutTOTPSetup while it is valid.
func (s *Service) TOTPSetupSecret(ctx context.Context, m *scs.SessionManager, identityID uuid.UUID, now time.Time) (string, bool) {
	raw := m.GetString(ctx, sessTFSetupSecret)
	if raw == "" || now.Unix() > m.GetInt64(ctx, sessTFSetupUntil) {
		return "", false
	}
	sealed, err := base64.StdEncoding.DecodeString(raw)
	if err != nil {
		return "", false
	}
	secret, err := openSecret(s.twoFactorKey, identityID, sealed)
	if err != nil {
		return "", false
	}
	return string(secret), true
}

// ClearTOTPSetup removes the secret from PutTOTPSetup.
func ClearTOTPSetup(ctx context.Context, m *scs.SessionManager) {
	m.Remove(ctx, sessTFSetupSecret)
	m.Remove(ctx, sessTFSetupUntil)
}

// PasskeyPurpose names the use of a passkey ceremony. A ceremony of one purpose never
// finishes a ceremony of another purpose.
type PasskeyPurpose string

const (
	PasskeyRegister   PasskeyPurpose = "register"    // add a passkey in My profile
	PasskeySecondStep PasskeyPurpose = "second-step" // the second step after the password
	PasskeySignIn     PasskeyPurpose = "sign-in"     // a sign-in with only a passkey
	PasskeyCheck      PasskeyPurpose = "check"       // a recent check in a signed-in session
)

// passkeyCeremony is the server data of one passkey ceremony. It stays in the server session,
// never in the browser.
type passkeyCeremony struct {
	Purpose    PasskeyPurpose       `json:"purpose"`
	IdentityID string               `json:"identity"`
	Until      int64                `json:"until"`
	Data       webauthn.SessionData `json:"data"`
}

// PutPasskeyCeremony keeps the data of a new passkey ceremony in the session for
// PasskeyCeremonyTTL. identityID is the person that the ceremony is for (uuid.Nil for a
// sign-in with only a passkey). A new ceremony replaces an earlier one.
func PutPasskeyCeremony(ctx context.Context, m *scs.SessionManager, purpose PasskeyPurpose, identityID uuid.UUID, data *webauthn.SessionData, now time.Time) error {
	raw, err := json.Marshal(passkeyCeremony{Purpose: purpose, IdentityID: identityID.String(), Until: now.Add(PasskeyCeremonyTTL).Unix(), Data: *data})
	if err != nil {
		return err
	}
	m.Put(ctx, sessTFPasskey, string(raw))
	return nil
}

// TakePasskeyCeremony removes the ceremony data from the session and returns it when it has
// the purpose, is for identityID, and did not expire. The data is removed in every case, so
// one ceremony finishes at most one time.
func TakePasskeyCeremony(ctx context.Context, m *scs.SessionManager, purpose PasskeyPurpose, identityID uuid.UUID, now time.Time) (webauthn.SessionData, bool) {
	raw := m.PopString(ctx, sessTFPasskey)
	if raw == "" {
		return webauthn.SessionData{}, false
	}
	var c passkeyCeremony
	if err := json.Unmarshal([]byte(raw), &c); err != nil {
		return webauthn.SessionData{}, false
	}
	if c.Purpose != purpose || c.IdentityID != identityID.String() || now.Unix() > c.Until {
		return webauthn.SessionData{}, false
	}
	return c.Data, true
}
