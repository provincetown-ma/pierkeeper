package workloadid

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"math/big"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type fakeStore struct {
	mu      sync.Mutex
	keys    map[string][]byte
	expires map[string]time.Time
	now     func() time.Time
}

func newFakeStore(now func() time.Time) *fakeStore {
	return &fakeStore{keys: map[string][]byte{}, expires: map[string]time.Time{}, now: now}
}

func (f *fakeStore) Publish(_ context.Context, kid string, jwk []byte, exp time.Time) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.keys[kid], f.expires[kid] = jwk, exp
	return nil
}

func (f *fakeStore) Live(context.Context) ([][]byte, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out [][]byte
	for kid, k := range f.keys {
		if f.expires[kid].After(f.now()) {
			out = append(out, k)
		}
	}
	return out, nil
}

func (f *fakeStore) Prune(context.Context) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	for kid, exp := range f.expires {
		if !exp.After(f.now()) {
			delete(f.keys, kid)
			delete(f.expires, kid)
		}
	}
	return nil
}

type clock struct{ t time.Time }

func (c *clock) now() time.Time          { return c.t }
func (c *clock) advance(d time.Duration) { c.t = c.t.Add(d) }
func newIssuer(c *clock) (*Issuer, *fakeStore) {
	s := newFakeStore(c.now)
	i := New(s, "https://harbor.example/oidc")
	i.SetClock(c.now)
	return i, s
}

// verify checks a token's ES256 signature against the issuer's JWKS, as Anthropic does, and
// returns its header and claims.
func verify(t *testing.T, i *Issuer, token string) (map[string]any, map[string]any) {
	t.Helper()
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		t.Fatalf("not a compact JWS: %q", token)
	}
	var header, claims map[string]any
	decodeJSON(t, parts[0], &header)
	decodeJSON(t, parts[1], &claims)
	set, err := i.JWKS(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	keys := set["keys"].([]json.RawMessage)
	for _, raw := range keys {
		var jwk map[string]string
		if err := json.Unmarshal(raw, &jwk); err != nil {
			t.Fatal(err)
		}
		if jwk["kid"] != header["kid"] {
			continue
		}
		if jwk["kty"] != "EC" || jwk["crv"] != "P-256" || jwk["alg"] != "ES256" {
			t.Fatalf("unexpected JWK %v", jwk)
		}
		x, y := decodeB64(t, jwk["x"]), decodeB64(t, jwk["y"])
		pub, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), append(append([]byte{4}, x...), y...))
		if err != nil {
			t.Fatal(err)
		}
		sig := decodeB64(t, parts[2])
		digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
		if !ecdsa.Verify(pub, digest[:], new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:])) {
			t.Fatal("signature does not verify against the published key")
		}
		return header, claims
	}
	t.Fatalf("kid %v is not in the JWKS (%d keys)", header["kid"], len(keys))
	return nil, nil
}

func decodeB64(t *testing.T, s string) []byte {
	t.Helper()
	b, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func decodeJSON(t *testing.T, s string, v any) {
	t.Helper()
	if err := json.Unmarshal(decodeB64(t, s), v); err != nil {
		t.Fatal(err)
	}
}

func TestIssuerSignsTokensThatVerifyAgainstItsJWKS(t *testing.T) {
	c := &clock{t: time.Date(2026, 10, 25, 12, 0, 0, 0, time.UTC)}
	i, _ := newIssuer(c)
	if err := i.Rotate(context.Background()); err != nil {
		t.Fatal(err)
	}
	c.advance(Warmup)
	tok, err := i.IdentityToken(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	header, claims := verify(t, i, tok)
	if header["alg"] != "ES256" || header["typ"] != "JWT" {
		t.Fatalf("header %v", header)
	}
	if claims["iss"] != "https://harbor.example/oidc" || claims["sub"] != Subject || claims["aud"] != Audience {
		t.Fatalf("claims %v", claims)
	}
	if got := claims["exp"].(float64) - claims["iat"].(float64); got != TokenLifetime.Seconds() {
		t.Fatalf("lifetime %v, want %v", got, TokenLifetime.Seconds())
	}
	if claims["iat"].(float64) != float64(c.t.Unix()) || claims["nbf"] != claims["iat"] {
		t.Fatalf("iat/nbf %v", claims)
	}
	tok2, _ := i.IdentityToken(context.Background())
	_, claims2 := verify(t, i, tok2)
	if claims["jti"] == "" || claims["jti"] == claims2["jti"] {
		t.Fatalf("each token needs its own jti: %v %v", claims["jti"], claims2["jti"])
	}
}

func TestIssuerWaitsForItsFirstKeyToWarmUp(t *testing.T) {
	c := &clock{t: time.Date(2026, 10, 25, 12, 0, 0, 0, time.UTC)}
	i, _ := newIssuer(c)
	if _, err := i.IdentityToken(context.Background()); !errors.Is(err, ErrWarmingUp) {
		t.Fatalf("before any key: %v", err)
	}
	if err := i.Rotate(context.Background()); err != nil {
		t.Fatal(err)
	}
	if _, err := i.IdentityToken(context.Background()); !errors.Is(err, ErrWarmingUp) {
		t.Fatalf("a key published just now must not sign yet: %v", err)
	}
	c.advance(Warmup - time.Second)
	if got := i.ReadyIn(); got != time.Second {
		t.Fatalf("ReadyIn %v, want 1s", got)
	}
	c.advance(time.Second)
	if _, err := i.IdentityToken(context.Background()); err != nil {
		t.Fatalf("after the warm-up: %v", err)
	}
	if i.ReadyIn() != 0 {
		t.Fatal("ReadyIn should be 0 once the key signs")
	}
}

func TestIssuerKeepsSigningWithTheOldKeyWhileTheNewOneWarmsUp(t *testing.T) {
	c := &clock{t: time.Date(2026, 10, 25, 12, 0, 0, 0, time.UTC)}
	i, store := newIssuer(c)
	ctx := context.Background()
	if err := i.Rotate(ctx); err != nil {
		t.Fatal(err)
	}
	c.advance(RotateEvery)
	tokOld, _ := i.IdentityToken(ctx)
	hOld, _ := verify(t, i, tokOld)
	if err := i.Rotate(ctx); err != nil {
		t.Fatal(err)
	}
	if len(store.keys) != 2 {
		t.Fatalf("both keys must be published, have %d", len(store.keys))
	}
	tokDuring, err := i.IdentityToken(ctx)
	if err != nil {
		t.Fatalf("during the new key's warm-up the old key must sign: %v", err)
	}
	if hDuring, _ := verify(t, i, tokDuring); hDuring["kid"] != hOld["kid"] {
		t.Fatalf("signed with %v during warm-up, want the old key %v", hDuring["kid"], hOld["kid"])
	}
	c.advance(Warmup)
	tokNew, _ := i.IdentityToken(ctx)
	if hNew, _ := verify(t, i, tokNew); hNew["kid"] == hOld["kid"] {
		t.Fatal("after the warm-up the new key must sign")
	}
}

func TestIssuerDropsExpiredKeysFromTheJWKS(t *testing.T) {
	c := &clock{t: time.Date(2026, 10, 25, 12, 0, 0, 0, time.UTC)}
	i, store := newIssuer(c)
	ctx := context.Background()
	if err := i.Rotate(ctx); err != nil {
		t.Fatal(err)
	}
	c.advance(KeyLifetime + time.Minute)
	if err := i.Rotate(ctx); err != nil { // prunes the first key
		t.Fatal(err)
	}
	if len(store.keys) != 1 {
		t.Fatalf("expired key not pruned: %d keys", len(store.keys))
	}
	set, _ := i.JWKS(ctx)
	if n := len(set["keys"].([]json.RawMessage)); n != 1 {
		t.Fatalf("JWKS has %d keys, want 1", n)
	}
}

func TestIssuerDiscoveryDocument(t *testing.T) {
	i, _ := newIssuer(&clock{t: time.Now()})
	d := i.Discovery()
	if d["issuer"] != "https://harbor.example/oidc" || d["jwks_uri"] != "https://harbor.example/oidc/jwks.json" {
		t.Fatalf("discovery %v", d)
	}
}

// errStore fails the step named in failOn.
type errStore struct {
	*fakeStore
	failOn string
}

func (e *errStore) Publish(ctx context.Context, kid string, jwk []byte, exp time.Time) error {
	if e.failOn == "publish" {
		return errors.New("publish failed")
	}
	return e.fakeStore.Publish(ctx, kid, jwk, exp)
}
func (e *errStore) Live(ctx context.Context) ([][]byte, error) {
	if e.failOn == "live" {
		return nil, errors.New("live failed")
	}
	return e.fakeStore.Live(ctx)
}
func (e *errStore) Prune(ctx context.Context) error {
	if e.failOn == "prune" {
		return errors.New("prune failed")
	}
	return e.fakeStore.Prune(ctx)
}

func TestIssuerReportsStoreFailures(t *testing.T) {
	c := &clock{t: time.Date(2026, 10, 25, 12, 0, 0, 0, time.UTC)}
	ctx := context.Background()

	pub := New(&errStore{fakeStore: newFakeStore(c.now), failOn: "publish"}, "https://harbor.example/oidc")
	if err := pub.Rotate(ctx); err == nil {
		t.Fatal("a key that cannot be published must not be used")
	}
	if err := pub.Start(ctx); err == nil {
		t.Fatal("Start must fail when the first key cannot be published")
	}
	if _, err := pub.IdentityToken(ctx); !errors.Is(err, ErrWarmingUp) {
		t.Fatalf("no key may sign after a failed publish: %v", err)
	}

	prune := New(&errStore{fakeStore: newFakeStore(c.now), failOn: "prune"}, "https://harbor.example/oidc")
	if err := prune.Rotate(ctx); err != nil {
		t.Fatalf("a failed prune must not stop the rotation: %v", err)
	}

	live := New(&errStore{fakeStore: newFakeStore(c.now), failOn: "live"}, "https://harbor.example/oidc")
	if _, err := live.JWKS(ctx); err == nil {
		t.Fatal("JWKS must report a store failure")
	}
	if live.URL() != "https://harbor.example/oidc" {
		t.Fatalf("URL %q", live.URL())
	}
}

func TestIssuerStartRotatesUntilTheContextEnds(t *testing.T) {
	store := newFakeStore(time.Now)
	i := New(store, "https://harbor.example/oidc")
	i.every = 10 * time.Millisecond
	var rotated atomic.Int32
	i.SetOnRotate(func() { rotated.Add(1) })
	ctx, cancel := context.WithCancel(context.Background())
	if err := i.Start(ctx); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for {
		set, _ := i.JWKS(context.Background())
		if len(set["keys"].([]json.RawMessage)) >= 3 && rotated.Load() >= 2 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("Start did not rotate the key on its schedule")
		}
		time.Sleep(5 * time.Millisecond)
	}
	cancel()
}

// failingPublish publishes the first key, then refuses every later one.
type failingPublish struct {
	*fakeStore
	calls atomic.Int32
}

func (f *failingPublish) Publish(ctx context.Context, kid string, jwk []byte, exp time.Time) error {
	if f.calls.Add(1) > 1 {
		return errors.New("database down")
	}
	return f.fakeStore.Publish(ctx, kid, jwk, exp)
}

// A failed scheduled rotation keeps the current key and does not call the rotation hook,
// because no new key was published.
func TestIssuerFailedRotationSkipsTheHook(t *testing.T) {
	store := &failingPublish{fakeStore: newFakeStore(time.Now)}
	i := New(store, "https://harbor.example/oidc")
	i.every = 5 * time.Millisecond
	var rotated atomic.Int32
	i.SetOnRotate(func() { rotated.Add(1) })
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := i.Start(ctx); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for store.calls.Load() < 3 {
		if time.Now().After(deadline) {
			t.Fatal("Start did not try to rotate")
		}
		time.Sleep(5 * time.Millisecond)
	}
	if rotated.Load() != 0 {
		t.Fatalf("the hook ran %d times after failed rotations", rotated.Load())
	}
}
