package config

import (
	"os"
	"strings"
)

type Config struct {
	Port           string
	AppDatabaseURL string
	PlatformHost   string
	AllowedOrigins []string
	Environment    string // "development" | "production"
	PostmarkToken  string
	EmailFrom      string
}

func Load() Config {
	return Config{
		Port:           env("PORT", "8080"),
		AppDatabaseURL: env("APP_DATABASE_URL", ""),
		PlatformHost:   env("PLATFORM_HOST", "harbor.app"),
		AllowedOrigins: splitCSV(env("ALLOWED_ORIGINS", "")),
		Environment:    env("ENVIRONMENT", "development"),
		PostmarkToken:  env("POSTMARK_SERVER_TOKEN", ""),
		EmailFrom:      env("EMAIL_FROM", "no-reply@harbor.app"),
	}
}

// IsProduction reports whether the cookie Secure flag and Postmark should be on.
func (c Config) IsProduction() bool { return c.Environment == "production" }

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func splitCSV(s string) []string {
	if s == "" {
		return nil
	}
	parts := strings.Split(s, ",")
	for i := range parts {
		parts[i] = strings.TrimSpace(parts[i])
	}
	return parts
}
