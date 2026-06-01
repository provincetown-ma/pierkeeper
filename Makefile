.PHONY: db-up db-down migrate seed sqlc gen-go gen-ts generate test-backend dev-api dev-web

db-up:
	docker compose up -d db

db-down:
	docker compose down

migrate:
	cd backend && go run ./cmd/migrate

seed:
	psql "$$DATABASE_URL" -f backend/seed/seed.sql

sqlc:
	cd backend && sqlc generate

gen-go:
	cd backend && go generate ./...

gen-ts:
	pnpm gen:ts

generate: gen-go sqlc gen-ts

test-backend:
	cd backend && go test ./... -timeout 300s

dev-api:
	cd backend && go run ./cmd/server

dev-web:
	pnpm --filter web dev
