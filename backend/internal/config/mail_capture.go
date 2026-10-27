package config

import (
	"errors"
	"net"
	"net/url"
	"strconv"
	"strings"
)

// ValidateMailCapture rejects unsafe opt-ins before a mailer or database connection is created.
func (c Config) ValidateMailCapture() error {
	if c.EmailCaptureEndpoint == "" {
		return nil
	}
	if c.Environment != "development" || c.RailwayDeployment {
		return errors.New("EMAIL_CAPTURE_ENDPOINT is permitted only in local development, outside Railway deployments")
	}
	if c.PostmarkToken != "" {
		return errors.New("EMAIL_CAPTURE_ENDPOINT cannot be combined with POSTMARK_API_TOKEN")
	}
	u, err := url.Parse(c.EmailCaptureEndpoint)
	if err != nil {
		return errors.New("EMAIL_CAPTURE_ENDPOINT must be a valid local capture URL")
	}
	if u.Scheme != "http" || u.User != nil || u.Opaque != "" || u.RawQuery != "" || u.ForceQuery || strings.Contains(c.EmailCaptureEndpoint, "#") {
		return errors.New("EMAIL_CAPTURE_ENDPOINT requires HTTP without credentials, query, or fragment")
	}
	// Literal addresses avoid DNS resolution and rebinding. Do not accept localhost aliases.
	if u.Hostname() != "127.0.0.1" && u.Hostname() != "::1" {
		return errors.New("EMAIL_CAPTURE_ENDPOINT requires the literal loopback address 127.0.0.1 or [::1]")
	}
	port, err := strconv.Atoi(u.Port())
	if err != nil || port < 1 || port > 65535 {
		return errors.New("EMAIL_CAPTURE_ENDPOINT requires an explicit port between 1 and 65535")
	}
	if u.Host != net.JoinHostPort(u.Hostname(), u.Port()) {
		return errors.New("EMAIL_CAPTURE_ENDPOINT requires a canonical loopback address and port")
	}
	if u.Path != "/email" || u.RawPath != "" {
		return errors.New("EMAIL_CAPTURE_ENDPOINT requires the path /email without escaped characters")
	}
	return nil
}
