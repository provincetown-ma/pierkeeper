-- name: InsertInsuranceExtraction :one
-- One row per call that reached the model (ok or failed). A request refused before the
-- call writes no row, so it spends no allowance.
INSERT INTO insurance_extractions (identity_id, document_id, model, status, input_tokens, output_tokens, duration_ms, error)
VALUES (sqlc.arg(identity_id), sqlc.narg(document_id), sqlc.arg(model), sqlc.arg(status), sqlc.arg(input_tokens), sqlc.arg(output_tokens), sqlc.arg(duration_ms), sqlc.arg(error))
RETURNING id;

-- name: CountInsuranceExtractionsForIdentitySince :one
SELECT count(*) FROM insurance_extractions WHERE identity_id = sqlc.arg(identity_id) AND created_at >= sqlc.arg(since);

-- name: CountInsuranceExtractionsSince :one
-- The whole deployment, every person.
SELECT count(*) FROM insurance_extractions WHERE created_at >= sqlc.arg(since);
