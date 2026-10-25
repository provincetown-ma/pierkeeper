-- name: LockInsuranceExtractions :exec
-- One reservation at a time per person, for the length of the transaction.
SELECT pg_advisory_xact_lock(hashtext(sqlc.arg(identity_id)::text));

-- name: LockInsuranceExtractionsGlobal :exec
-- Taken after the person lock. One reservation at a time in the whole deployment, so the
-- deployment count is exact.
SELECT pg_advisory_xact_lock(hashtext('insurance_extractions'));

-- name: ReserveInsuranceExtraction :one
-- The pending row that holds the person's slot while the model is called.
INSERT INTO insurance_extractions (identity_id, model, status) VALUES (sqlc.arg(identity_id), sqlc.arg(model), 'pending') RETURNING id;

-- name: FinishInsuranceExtraction :exec
UPDATE insurance_extractions SET document_id = sqlc.narg(document_id), status = sqlc.arg(status), input_tokens = sqlc.arg(input_tokens),
  output_tokens = sqlc.arg(output_tokens), duration_ms = sqlc.arg(duration_ms), error = sqlc.arg(error)
WHERE id = sqlc.arg(id);

-- name: CountInsuranceExtractionsForIdentitySince :one
SELECT count(*) FROM insurance_extractions WHERE identity_id = sqlc.arg(identity_id) AND created_at >= sqlc.arg(since);

-- name: CountInsuranceExtractionsSince :one
-- The whole deployment, every person.
SELECT count(*) FROM insurance_extractions WHERE created_at >= sqlc.arg(since);
