-- Reverse the requirement unification. required_to_approve collapses to the old 'required' (the
-- approve level didn't exist before); document fields collapse to 'text' before narrowing the
-- field_type CHECK (mirrors how 0026/0037 down-migrations rewrite orphaned rows).

-- ===== vessel_type_fields =====
ALTER TABLE vessel_type_fields DROP CONSTRAINT IF EXISTS vessel_type_fields_requirement_check;
UPDATE vessel_type_fields SET requirement = 'required_if_commercial'
    WHERE requirement IN ('required_to_submit','required_to_approve') AND required_commercial_only;
UPDATE vessel_type_fields SET requirement = 'required'
    WHERE requirement IN ('required_to_submit','required_to_approve');
ALTER TABLE vessel_type_fields ADD CONSTRAINT vessel_type_fields_requirement_check
    CHECK (requirement IN ('optional','required','required_if_commercial'));
ALTER TABLE vessel_type_fields DROP COLUMN required_commercial_only;
ALTER TABLE vessel_type_fields DROP COLUMN config;
UPDATE vessel_type_fields SET field_type = 'text' WHERE field_type = 'document';
ALTER TABLE vessel_type_fields DROP CONSTRAINT IF EXISTS vessel_type_fields_field_type_check;
ALTER TABLE vessel_type_fields ADD CONSTRAINT vessel_type_fields_field_type_check
    CHECK (field_type IN ('text','number','date','select','boolean'));

-- ===== profile_fields =====
ALTER TABLE profile_fields DROP CONSTRAINT IF EXISTS profile_fields_requirement_check;
UPDATE profile_fields SET requirement = 'required'
    WHERE requirement IN ('required_to_submit','required_to_approve');
ALTER TABLE profile_fields ADD CONSTRAINT profile_fields_requirement_check
    CHECK (requirement IN ('optional','required'));
ALTER TABLE profile_fields DROP COLUMN config;
UPDATE profile_fields SET field_type = 'text' WHERE field_type = 'document';
ALTER TABLE profile_fields DROP CONSTRAINT IF EXISTS profile_fields_field_type_check;
ALTER TABLE profile_fields ADD CONSTRAINT profile_fields_field_type_check
    CHECK (field_type IN ('text','number','date','select','boolean','address'));

-- ===== permit_type_fields =====
ALTER TABLE permit_type_fields ADD COLUMN required boolean NOT NULL DEFAULT false;
UPDATE permit_type_fields SET required = true WHERE requirement IN ('required_to_submit','required_to_approve');
ALTER TABLE permit_type_fields DROP COLUMN requirement;
ALTER TABLE permit_type_fields DROP COLUMN config;
UPDATE permit_type_fields SET field_type = 'text' WHERE field_type = 'document';
ALTER TABLE permit_type_fields DROP CONSTRAINT IF EXISTS permit_type_fields_field_type_check;
ALTER TABLE permit_type_fields ADD CONSTRAINT permit_type_fields_field_type_check
    CHECK (field_type IN ('text','number','date','select','boolean'));
