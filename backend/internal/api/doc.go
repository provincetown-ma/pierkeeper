package api

// Regenerates internal/api/gen.go from the OpenAPI contract. Runs from the backend
// module root so the config's relative output path resolves correctly.
//go:generate sh -c "cd ../.. && go run github.com/oapi-codegen/oapi-codegen/v2/cmd/oapi-codegen@v2.9.0 -config oapi-codegen.yaml ../openapi/openapi.yaml"
