ALTER TABLE permits
    DROP COLUMN special_conditions,
    DROP COLUMN standard_conditions;

ALTER TABLE permit_types
    DROP COLUMN standard_conditions;
