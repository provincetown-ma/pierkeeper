package api

// Regenerates internal/api/gen.go from the OpenAPI contract. Runs from the backend
// module root so the config's relative output path resolves correctly.
//go:generate sh -c "cd ../.. && oapi-codegen -config oapi-codegen.yaml ../openapi/openapi.yaml"
