package main

import (
	"context"
	"log"
	"os"

	"github.com/jackc/pgx/v5"

	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/previewdb"
)

func main() {
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		log.Fatal("DATABASE_URL is required")
	}
	ctx := context.Background()

	if err := db.RunMigrations(url); err != nil {
		log.Fatalf("migrations failed: %v", err)
	}
	log.Println("migrations applied")

	// In production the runtime app role must use a secret password, not migration
	// 0005's dev literal. If HARBOR_APP_DB_PASSWORD is set, rotate it (idempotent).
	if pw := os.Getenv("HARBOR_APP_DB_PASSWORD"); pw != "" {
		conn, err := pgx.Connect(ctx, url)
		if err != nil {
			log.Fatalf("rotate connect: %v", err)
		}
		defer conn.Close(ctx)
		if err := db.RotateAppRolePassword(ctx, conn, pw); err != nil {
			log.Fatalf("%v", err)
		}
		log.Println("rotated harbor_app password from HARBOR_APP_DB_PASSWORD")
	}

	// A Railway PR environment starts with an empty database. Seed loads the demo data
	// into it once, after the migrations. Outside a PR environment it does nothing. A seed
	// error stops the deploy, so a preview never starts with half its data.
	if _, err := previewdb.Seed(ctx, previewdb.ConfigFromEnv()); err != nil {
		log.Fatalf("preview seed failed, the deploy stops: %v", err)
	}
}
