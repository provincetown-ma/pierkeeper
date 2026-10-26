// Package workloadid makes the server its own OIDC identity provider, so it can call the
// Claude API through workload identity federation with no long-lived API key.
//
// Railway issues no workload identity token, so the server issues its own:
//
//   - Each running server makes an ECDSA P-256 signing key in memory. The private half is
//     never written anywhere: not to the environment, not to the database, not to a file.
//   - The public half goes into the oidc_signing_keys table, and the issuer serves every live
//     public key at {issuer}/jwks.json, next to its discovery document at
//     {issuer}/.well-known/openid-configuration.
//   - IdentityToken signs a short-lived JWT (ES256, 5 minutes). The Claude SDK exchanges it
//     at POST /v1/oauth/token for a short-lived access token and renews it by itself.
//   - The key is replaced every 12 hours. A new key is published before it signs anything,
//     because Anthropic caches the JWKS for up to a minute.
//
// So nothing expires that a person must renew, and a leaked environment variable or a copy
// of the database gives no way to call Claude: only code running in the server can sign.
package workloadid

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"
)

const (
	// Subject is the `sub` of every identity token. The federation rule matches it exactly.
	Subject = "harbor-master-web"
	// Audience is the `aud` of every identity token. The federation rule may match it.
	Audience = "https://api.anthropic.com"

	// Warmup is how long a new public key is published before it signs: Anthropic caches
	// the JWKS for up to a minute, so a token signed with a newer key could fail.
	Warmup = 75 * time.Second
	// RotateEvery is how often the server replaces its signing key.
	RotateEvery = 12 * time.Hour
	// KeyLifetime is how long a public key stays in the JWKS. It outlives RotateEvery, so a
	// key stays published while a token it signed can still be presented.
	KeyLifetime = 48 * time.Hour
	// TokenLifetime is the lifetime of one identity token (the issuer's maximum is 1 hour).
	TokenLifetime = 5 * time.Minute
)

// ErrWarmingUp is returned for the first Warmup after the server starts: its only key is
// not yet safe to use. The Claude call fails, and the caller says to try again shortly.
var ErrWarmingUp = errors.New("workloadid: the signing key is still warming up")

// KeyStore publishes public keys. The database store is DBKeyStore; tests use a fake.
type KeyStore interface {
	Publish(ctx context.Context, kid string, publicJWK []byte, expires time.Time) error
	Live(ctx context.Context) ([][]byte, error)
	Prune(ctx context.Context) error
}

type signingKey struct {
	priv      *ecdsa.PrivateKey
	kid       string
	published time.Time
}

// Issuer signs the server's identity tokens and serves its public keys.
type Issuer struct {
	store    KeyStore
	url      string
	subject  string
	audience string
	now      func() time.Time
	every    time.Duration // how often Start rotates (RotateEvery; tests shorten it)

	mu        sync.Mutex
	cur, prev *signingKey
	onRotate  func()
}

// SetOnRotate sets a function that Start calls after each scheduled rotation publishes a new
// key. The server uses it to make one exchange with the new key after its warm-up, because
// Anthropic downloads the key list only when it sees a key id it does not know.
func (i *Issuer) SetOnRotate(fn func()) {
	i.mu.Lock()
	defer i.mu.Unlock()
	i.onRotate = fn
}

// New builds an issuer. url is the issuer URL, for example "https://harbormaster.boats/oidc":
// the `iss` of every token and the base of the discovery document. It must be public HTTPS.
func New(store KeyStore, url string) *Issuer {
	return &Issuer{store: store, url: url, subject: Subject, audience: Audience, now: time.Now, every: RotateEvery}
}

// URL is the issuer URL (the `iss` claim).
func (i *Issuer) URL() string { return i.url }

// SetClock replaces the clock (tests).
func (i *Issuer) SetClock(now func() time.Time) { i.now = now }

// Start publishes the first key and replaces it every RotateEvery until ctx ends.
func (i *Issuer) Start(ctx context.Context) error {
	if err := i.Rotate(ctx); err != nil {
		return err
	}
	go func() {
		t := time.NewTicker(i.every)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				if err := i.Rotate(ctx); err != nil {
					// The current key keeps signing; its public key is live for KeyLifetime.
					slog.Error("workloadid: key rotation failed", "err", err)
					continue
				}
				i.mu.Lock()
				fn := i.onRotate
				i.mu.Unlock()
				if fn != nil {
					fn()
				}
			}
		}
	}()
	return nil
}

// Rotate makes a new key and publishes its public half. The previous key keeps signing
// until the new one has been published for Warmup.
func (i *Issuer) Rotate(ctx context.Context) error {
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return fmt.Errorf("workloadid: generate key: %w", err)
	}
	kid := randomHex(16)
	jwk, err := publicJWK(&priv.PublicKey, kid)
	if err != nil {
		return err
	}
	now := i.now()
	if err := i.store.Publish(ctx, kid, jwk, now.Add(KeyLifetime)); err != nil {
		return fmt.Errorf("workloadid: publish key: %w", err)
	}
	i.mu.Lock()
	i.prev, i.cur = i.cur, &signingKey{priv: priv, kid: kid, published: now}
	i.mu.Unlock()
	if err := i.store.Prune(ctx); err != nil {
		slog.Warn("workloadid: prune expired keys", "err", err)
	}
	return nil
}

// signer is the key to sign with now: the newest one that has been published for Warmup.
func (i *Issuer) signer() (*signingKey, error) {
	i.mu.Lock()
	defer i.mu.Unlock()
	now := i.now()
	if i.cur != nil && now.Sub(i.cur.published) >= Warmup {
		return i.cur, nil
	}
	if i.prev != nil {
		return i.prev, nil
	}
	return nil, ErrWarmingUp
}

// ReadyIn is how long until the issuer can sign (0 when it can sign now).
func (i *Issuer) ReadyIn() time.Duration {
	if _, err := i.signer(); err == nil {
		return 0
	}
	i.mu.Lock()
	defer i.mu.Unlock()
	if i.cur == nil {
		return Warmup
	}
	return Warmup - i.now().Sub(i.cur.published)
}

// IdentityToken signs a fresh identity token. It has the shape of the SDK's
// option.IdentityTokenFunc, which the SDK calls on each token exchange.
func (i *Issuer) IdentityToken(ctx context.Context) (string, error) {
	k, err := i.signer()
	if err != nil {
		return "", err
	}
	now := i.now()
	header := map[string]string{"alg": "ES256", "typ": "JWT", "kid": k.kid}
	claims := map[string]any{
		"iss": i.url,
		"sub": i.subject,
		"aud": i.audience,
		"iat": now.Unix(),
		"nbf": now.Unix(),
		"exp": now.Add(TokenLifetime).Unix(),
		"jti": randomHex(16), // single use: Anthropic refuses a replayed jti
	}
	return sign(k.priv, header, claims)
}

// Discovery is the issuer's OpenID discovery document.
func (i *Issuer) Discovery() map[string]any {
	return map[string]any{
		"issuer":                                i.url,
		"jwks_uri":                              i.url + "/jwks.json",
		"id_token_signing_alg_values_supported": []string{"ES256"},
		"response_types_supported":              []string{"id_token"},
		"subject_types_supported":               []string{"public"},
	}
}

// JWKS is the issuer's key set: every live public key in the store, including the keys of
// other running servers and of servers that stopped less than KeyLifetime ago.
func (i *Issuer) JWKS(ctx context.Context) (map[string]any, error) {
	raw, err := i.store.Live(ctx)
	if err != nil {
		return nil, err
	}
	keys := make([]json.RawMessage, 0, len(raw))
	for _, k := range raw {
		keys = append(keys, json.RawMessage(k))
	}
	return map[string]any{"keys": keys}, nil
}

// publicJWK encodes a P-256 public key as a JWK (RFC 7517/7518).
func publicJWK(pub *ecdsa.PublicKey, kid string) ([]byte, error) {
	point, err := pub.Bytes() // 0x04 || X || Y
	if err != nil || len(point) != 65 {
		return nil, fmt.Errorf("workloadid: encode public key: %v", err)
	}
	return json.Marshal(map[string]string{
		"kty": "EC",
		"crv": "P-256",
		"x":   b64(point[1:33]),
		"y":   b64(point[33:65]),
		"kid": kid,
		"use": "sig",
		"alg": "ES256",
	})
}

// sign makes a compact JWS with ES256: the signature is r || s, 32 bytes each (RFC 7518 3.4).
func sign(priv *ecdsa.PrivateKey, header map[string]string, claims map[string]any) (string, error) {
	h, err := json.Marshal(header)
	if err != nil {
		return "", err
	}
	c, err := json.Marshal(claims)
	if err != nil {
		return "", err
	}
	input := b64(h) + "." + b64(c)
	digest := sha256.Sum256([]byte(input))
	r, s, err := ecdsa.Sign(rand.Reader, priv, digest[:])
	if err != nil {
		return "", fmt.Errorf("workloadid: sign: %w", err)
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	s.FillBytes(sig[32:])
	return input + "." + b64(sig), nil
}

func b64(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

func randomHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err) // crypto/rand does not fail on a supported platform
	}
	return hex.EncodeToString(b)
}
