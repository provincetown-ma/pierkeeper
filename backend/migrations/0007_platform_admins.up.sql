CREATE TABLE platform_admins (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email             text NOT NULL UNIQUE,
    password_hash     text,
    display_name      text,
    email_verified_at timestamptz,
    status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active','deactivated')),
    created_at        timestamptz NOT NULL DEFAULT now()
);
