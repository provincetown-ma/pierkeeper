package config

import (
	"strings"
	"testing"
)

func TestMailCaptureValidation(t *testing.T) {
	for _, endpoint := range []string{"http://127.0.0.1:2525/email", "http://[::1]:2525/email"} {
		if err := (Config{Environment: "development", EmailCaptureEndpoint: endpoint}).ValidateMailCapture(); err != nil {
			t.Fatalf("valid capture: %v", err)
		}
	}
	for _, endpoint := range []string{
		"http://localhost:2525/email", "http://capture.example:2525/email", "http://192.0.2.1:2525/email",
		"http://127.0.0.1.example:2525/email", "http://2130706433:2525/email", "http://127.0.0.2:2525/email",
		"http://[::ffff:127.0.0.1]:2525/email", "http://::1:2525/email", "http://[::1%25lo]:2525/email",
		"https://127.0.0.1:2525/email", "file:///email", "//127.0.0.1:2525/email",
		"http://secret-user:secret-password@127.0.0.1:2525/email", "http://127.0.0.1:2525/email?token=secret-token",
		"http://127.0.0.1:2525/email?", "http://127.0.0.1:2525/email#secret-token", "http://127.0.0.1:2525/email#",
		"http://127.0.0.1/email", "http://127.0.0.1:0/email", "http://127.0.0.1:65536/email", "http://127.0.0.1:invalid/email",
		"http://127.0.0.1:2525/", "http://127.0.0.1:2525/email/", "http://127.0.0.1:2525/%65mail",
		"http://127.0.0.1:2525/email\n",
	} {
		err := (Config{Environment: "development", EmailCaptureEndpoint: endpoint}).ValidateMailCapture()
		if err == nil {
			t.Errorf("unsafe capture accepted: %q", endpoint)
		} else if strings.Contains(err.Error(), "secret-") {
			t.Fatal("validation error exposed URL credentials or tokens")
		}
	}
}

func TestMailCaptureRejectsDeploymentAndProviderCredentials(t *testing.T) {
	for _, cfg := range []Config{
		{Environment: "production"}, {Environment: "staging"}, {Environment: ""},
		{Environment: "development", RailwayDeployment: true},
		{Environment: "development", PostmarkToken: "synthetic-provider-credential"},
	} {
		cfg.EmailCaptureEndpoint = "http://127.0.0.1:2525/email"
		if err := cfg.ValidateMailCapture(); err == nil {
			t.Fatalf("capture permitted in an unsafe mode: environment=%q deployed=%v", cfg.Environment, cfg.RailwayDeployment)
		}
	}
	if err := (Config{Environment: "production", PostmarkToken: "synthetic-provider-credential"}).ValidateMailCapture(); err != nil {
		t.Fatalf("disabled capture changed production configuration: %v", err)
	}
}

func TestLoadMailCapture(t *testing.T) {
	t.Setenv("EMAIL_CAPTURE_ENDPOINT", "")
	t.Setenv("RAILWAY_ENVIRONMENT_NAME", "")
	t.Setenv("RAILWAY_SERVICE_ID", "")
	if cfg := Load(); cfg.EmailCaptureEndpoint != "" || cfg.RailwayDeployment {
		t.Fatal("capture must be disabled by default")
	}
	t.Setenv("EMAIL_CAPTURE_ENDPOINT", "http://127.0.0.1:2525/email")
	if cfg := Load(); cfg.EmailCaptureEndpoint != "http://127.0.0.1:2525/email" {
		t.Fatal("capture endpoint was not loaded")
	}
	for _, marker := range []string{"RAILWAY_ENVIRONMENT_NAME", "RAILWAY_SERVICE_ID"} {
		t.Setenv(marker, "synthetic-deployment")
		if !Load().RailwayDeployment {
			t.Fatalf("deployment marker %s was ignored", marker)
		}
		t.Setenv(marker, "")
	}
}
