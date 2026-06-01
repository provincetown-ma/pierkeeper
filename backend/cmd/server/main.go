package main

import (
	"context"
	"log"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/arelenglish/harbor_master/backend/internal/api"
	"github.com/arelenglish/harbor_master/backend/internal/config"
	"github.com/arelenglish/harbor_master/backend/internal/db"
	"github.com/arelenglish/harbor_master/backend/internal/tenancy"
)

func main() {
	cfg := config.Load()
	if cfg.AppDatabaseURL == "" {
		log.Fatal("APP_DATABASE_URL is required")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, cfg.AppDatabaseURL)
	if err != nil {
		log.Fatalf("db pool: %v", err)
	}
	defer pool.Close()

	store := db.NewStore(pool)
	server := api.NewServer(store)
	resolver := tenancy.NewHostResolver(api.NewLookup(store), cfg.PlatformHost)
	handler := api.NewRouter(server, resolver, cfg.AllowedOrigins)

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
	}
	log.Printf("harbor-master listening on :%s", cfg.Port)
	log.Fatal(srv.ListenAndServe())
}
