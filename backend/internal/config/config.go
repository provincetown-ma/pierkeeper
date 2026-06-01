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
}

func Load() Config {
	return Config{
		Port:           env("PORT", "8080"),
		AppDatabaseURL: env("APP_DATABASE_URL", ""),
		PlatformHost:   env("PLATFORM_HOST", "harbor.app"),
		AllowedOrigins: splitCSV(env("ALLOWED_ORIGINS", "")),
	}
}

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
