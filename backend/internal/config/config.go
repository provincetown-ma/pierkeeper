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

	// Object storage for staging large async uploads (the sonar mosaic). When S3Bucket is set,
	// the app uses the S3-compatible store; otherwise it falls back to a local filesystem dir
	// (StagingDir) — handy for dev/tests and single-instance deployments with a volume.
	S3Endpoint  string
	S3Bucket    string
	S3AccessKey string
	S3SecretKey string
	S3Region    string
	S3UseSSL    bool
	StagingDir  string // filesystem fallback staging dir
}

func Load() Config {
	return Config{
		Port:           env("PORT", "8080"),
		AppDatabaseURL: env("APP_DATABASE_URL", ""),
		PlatformHost:   env("PLATFORM_HOST", "harbor.app"),
		AllowedOrigins: splitCSV(env("ALLOWED_ORIGINS", "")),
		Environment:    env("ENVIRONMENT", "development"),
		PostmarkToken:  env("POSTMARK_API_TOKEN", ""),
		EmailFrom:      env("EMAIL_FROM", "no-reply@harbor.app"),

		S3Endpoint:  env("S3_ENDPOINT", ""),
		S3Bucket:    env("S3_BUCKET", ""),
		S3AccessKey: env("S3_ACCESS_KEY_ID", ""),
		S3SecretKey: env("S3_SECRET_ACCESS_KEY", ""),
		S3Region:    env("S3_REGION", "us-east-1"),
		S3UseSSL:    env("S3_USE_SSL", "true") != "false",
		StagingDir:  env("INGEST_STAGING_DIR", os.TempDir()+"/harbor-ingest"),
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
