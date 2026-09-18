ALTER TABLE permit_types ADD COLUMN gl_code text NOT NULL DEFAULT '';
UPDATE permit_types pt SET gl_code = g.code FROM gl_codes g WHERE g.id = pt.gl_code_id;
ALTER TABLE permit_types ALTER COLUMN gl_code DROP DEFAULT;
ALTER TABLE permit_types DROP COLUMN gl_code_id;
DROP TABLE gl_codes;
