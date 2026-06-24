-- Unify the custom-field requirement model across the three field-schema tables and add the
-- `document` field type. One requirement enum everywhere — optional / required_to_submit /
-- required_to_approve — replacing today's inconsistent `required` boolean (permit) and
-- `requirement` enums (profile optional/required; vessel optional/required/required_if_commercial).
-- Vessels keep their commercial-only conditionality via a separate `required_commercial_only` flag
-- (so an always-visible field required only for commercial vessels survives). A new `config jsonb`
-- per table holds per-field config (e.g. document acceptedTypes/expires/multiple/instructions);
-- the existing `options jsonb` stays the select-choice []string.

-- ===== permit_type_fields (was: required boolean; field_type w/o document) =====
ALTER TABLE permit_type_fields DROP CONSTRAINT IF EXISTS permit_type_fields_field_type_check;
ALTER TABLE permit_type_fields ADD CONSTRAINT permit_type_fields_field_type_check
    CHECK (field_type IN ('text','number','date','select','boolean','document'));
ALTER TABLE permit_type_fields ADD COLUMN requirement text NOT NULL DEFAULT 'optional'
    CHECK (requirement IN ('optional','required_to_submit','required_to_approve'));
UPDATE permit_type_fields SET requirement = 'required_to_submit' WHERE required;
ALTER TABLE permit_type_fields DROP COLUMN required;
ALTER TABLE permit_type_fields ADD COLUMN config jsonb NOT NULL DEFAULT '{}';

-- ===== profile_fields (was: requirement optional/required) =====
ALTER TABLE profile_fields DROP CONSTRAINT IF EXISTS profile_fields_field_type_check;
ALTER TABLE profile_fields ADD CONSTRAINT profile_fields_field_type_check
    CHECK (field_type IN ('text','number','date','select','boolean','address','document'));
ALTER TABLE profile_fields DROP CONSTRAINT IF EXISTS profile_fields_requirement_check;
UPDATE profile_fields SET requirement = 'required_to_submit' WHERE requirement = 'required';
ALTER TABLE profile_fields ADD CONSTRAINT profile_fields_requirement_check
    CHECK (requirement IN ('optional','required_to_submit','required_to_approve'));
ALTER TABLE profile_fields ADD COLUMN config jsonb NOT NULL DEFAULT '{}';

-- ===== vessel_type_fields (was: requirement optional/required/required_if_commercial) =====
ALTER TABLE vessel_type_fields DROP CONSTRAINT IF EXISTS vessel_type_fields_field_type_check;
ALTER TABLE vessel_type_fields ADD CONSTRAINT vessel_type_fields_field_type_check
    CHECK (field_type IN ('text','number','date','select','boolean','document'));
ALTER TABLE vessel_type_fields ADD COLUMN required_commercial_only boolean NOT NULL DEFAULT false;
ALTER TABLE vessel_type_fields DROP CONSTRAINT IF EXISTS vessel_type_fields_requirement_check;
-- required_if_commercial = required only for commercial vessels → required_to_submit + the flag.
UPDATE vessel_type_fields SET required_commercial_only = true WHERE requirement = 'required_if_commercial';
UPDATE vessel_type_fields SET requirement = 'required_to_submit' WHERE requirement IN ('required','required_if_commercial');
ALTER TABLE vessel_type_fields ADD CONSTRAINT vessel_type_fields_requirement_check
    CHECK (requirement IN ('optional','required_to_submit','required_to_approve'));
ALTER TABLE vessel_type_fields ADD COLUMN config jsonb NOT NULL DEFAULT '{}';
