CREATE TABLE tenants (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug          text NOT NULL UNIQUE,
    name          text NOT NULL,
    primary_color text NOT NULL DEFAULT '#0ea5e9',
    logo_url      text,
    created_at    timestamptz NOT NULL DEFAULT now()
);
