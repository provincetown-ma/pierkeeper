package main

import (
	"context"
	"log"
	"os"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/arelenglish/harbor_master/backend/internal/db"
)

func main() {
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		log.Fatal("DATABASE_URL is required")
	}
	if err := db.RunMigrations(url); err != nil {
		log.Fatalf("migrations failed: %v", err)
	}
	log.Println("migrations applied")

	// In production the runtime app role must use a secret password, not migration
	// 0005's dev literal. If HARBOR_APP_DB_PASSWORD is set, rotate it (idempotent).
	if pw := os.Getenv("HARBOR_APP_DB_PASSWORD"); pw != "" {
		ctx := context.Background()
		conn, err := pgx.Connect(ctx, url)
		if err != nil {
			log.Fatalf("rotate connect: %v", err)
		}
		defer conn.Close(ctx)
		// ALTER ROLE ... PASSWORD is a utility statement and cannot use bind params;
		// inline a single-quote-escaped literal (pw is a trusted env secret).
		stmt := "ALTER ROLE harbor_app PASSWORD '" + strings.ReplaceAll(pw, "'", "''") + "'"
		if _, err := conn.Exec(ctx, stmt); err != nil {
			log.Fatalf("rotate harbor_app password: %v", err)
		}
		log.Println("rotated harbor_app password from HARBOR_APP_DB_PASSWORD")
	}
}
