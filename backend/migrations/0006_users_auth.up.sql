ALTER TABLE users
    ADD COLUMN password_hash     text,
    ADD COLUMN email_verified_at timestamptz,
    ADD COLUMN status            text NOT NULL DEFAULT 'active',
    ADD COLUMN display_name      text;
ALTER TABLE users ADD CONSTRAINT users_role_check   CHECK (role   IN ('admin','user'));
ALTER TABLE users ADD CONSTRAINT users_status_check CHECK (status IN ('active','deactivated'));
