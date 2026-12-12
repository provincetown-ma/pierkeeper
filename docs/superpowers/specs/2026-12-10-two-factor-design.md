# Two-factor sign-in: design

Date: 2026-12-10. Status: approved by Arel. Replaces the first MFA build (commit `a5d9648f`), which
we remove before this work starts.

## Goals

1. Every person can add a second factor.
2. A town can require two-factor for its employees, its customers, or both. A town admin and a
   super user can each change this. Every change is logged.
3. Two-factor is always required for super users. There is no switch.
4. A person chooses the factor: a passkey (Face ID, Touch ID, a security key), an authenticator
   app, or an email code.
5. Staging and production stay separate: no shared key, passkey domain, or variable.

## Decisions

| # | Decision | Reason |
|---|---|---|
| 1 | Remove the first MFA build and rebuild from a clean base. | Arel treats that code as a possible vulnerability. Its audit found unlimited authenticator guesses, factor replacement without proof, and a fixed key in git. |
| 2 | A passkey can sign a person in without a password. | The server requires user verification (face, fingerprint or device PIN), so a passkey is two factors by itself. |
| 3 | An email code is a **weak** factor. It satisfies a customer policy only. | The same inbox can reset the password. For staff it gives little protection. |
| 4 | Super users always need a **strong** factor, inside every town and at the root. | One rule for super users avoids permissions that differ by town. |
| 5 | When a policy turns on, a person sets up a factor at the next signed-in visit to that town. No grace period. | A grace period leaves accounts without protection. |
| 6 | Recovery uses 10 one-time recovery codes. If all factors and codes are lost, a super user removes the factors after confirming the identity outside the app. | No reset by email alone (see decision 3). |
| 7 | A town admin and a super user can each set the town policy. | Requested. Both are logged. |
| 8 | Use reviewed libraries: `github.com/go-webauthn/webauthn` and `github.com/pquerna/otp`. | No hand-written cryptography. |

## Strength

A factor has one of two strengths:

- **strong**: a passkey, an authenticator app, or a recovery code.
- **weak**: an email code.

The session stores the strength of the check at sign-in (`none`, `weak` or `strong`) and the time
of that check. Checking a factor later raises the strength of the same session. The person does
not sign in again.

## What each request needs

The server decides the need on each request, after it resolves the principal for the town:

| Person | Where | Needs |
|---|---|---|
| Super user | anywhere | strong |
| Town admin (employee) | in a town with `two_factor_employees` on | strong |
| Any other signed-in person (customer) | in a town with `two_factor_customers` on | weak or strong |
| Anyone else | anywhere | nothing |

A "customer" is every signed-in person in the town who is not an employee, with or without a town
record. A visitor who is not signed in is never asked.

When the session is too weak, the server answers `403` with
`ErrorResponse { message, field: "two_factor" }`. The web shows the step in place (convention 25):

- If the person has a factor that is strong enough, the page asks for it.
- If not, the page shows the setup.

These routes never need two-factor: sign-in, sign-out, `GET /auth/me`, the CSRF token, the
two-factor routes themselves, and public reads. Workload identity and API keys are not affected.

An impersonation session keeps the strength of the super user, who already proved a strong factor.
A test-login session (staging only, behind the reviewer key) counts as strong.

## Sign-in

1. **Password**: if the person has any factor, the server keeps a pending sign-in in the session
   for 5 minutes and asks for a factor. The page offers the person's factors, the strongest first.
2. **Passkey only**: "Sign in with a passkey" on the sign-in page uses a discoverable credential
   with `userVerification: required`. The result is a strong session.
3. **Failures**: the server counts failed checks for each identity in `identity_factor_attempts`,
   across all sessions. After 5 failures the identity waits 15 minutes. Each failure is logged.
4. **Authenticator app**: 6 digits, 30 seconds, one step of clock drift. The server stores the last
   accepted step and refuses the same step again (compare-and-set in SQL).
5. **Email code**: 6 digits, 10 minutes, stored as a hash. Only the newest code works. Resend: at
   most 1 each minute and 5 each hour for each identity.
6. **Recovery code**: 10 codes of 10 base32 characters, stored as SHA-256 hashes, each one used
   once. After a person uses one, the page asks them to add a factor.

## Managing factors (My profile)

- A person can have many factors of each kind, each with a label.
- To add or remove a factor, or to make new recovery codes, the person needs a check in the last
  10 minutes at the strength of their strongest factor. A person with no factor yet confirms the
  password instead. A person who has only email codes passes an email code: that is weak, so such an
  account is only as safe as the inbox. New recovery codes always need a strong factor.
- The code that proves a new authenticator counts as a strong check only for a first factor. For a
  person who already had a factor, the session keeps its earlier check.
- A change of the primary email needs the same recent check as a factor change, because email codes
  and the password reset follow that address.
- Setup always proves the new factor before the server saves it.
- The first strong factor creates the recovery codes. The server shows them once.
- The server refuses to remove the last factor that a policy needs, with `field: "factor"`.
- Each add or remove signs out the person's other sessions and sends a security email
  (`email.Render`).
- A password reset by the emailed link (the set-password token) removes every passkey of the
  person in the same transaction (#633). A passkey signs in alone, so a passkey that someone
  added with a stolen password must not survive the reset. The other factors stay. When no
  factor is left, the recovery codes go too. The server writes `auth.passkeys_removed_on_reset`
  and emails the person. The email about a new passkey says: if you did not add it, reset your
  password, because a reset removes every passkey. A super user who sets a password in the
  console does not remove passkeys.

## Policy and visibility

- `municipalities.two_factor_employees` and `municipalities.two_factor_customers` (booleans,
  default false).
- Town admin: a "Two-factor" section in the town settings with the two switches (autosave). The
  users list shows the kinds of factor for each person: none, email, authenticator, passkey. It
  never shows secrets or labels.
- Super user: a console page that lists every town with its two switches, and on a person's
  console page, the list of factor kinds and **Remove all factors** (needs a reason).
- Every change writes `admin_audit_log` (town) or the platform audit (console) and a Logbook entry
  (`feed.Kinds`). Removal by a super user also emails the person.

## Environments and secrets

- **Passkey domain (RP ID)** = `PLATFORM_HOST` of the deployment: `pierkeeper.com` on production,
  `staging.pierkeeper.com` on staging. Staging never uses the parent domain, so a passkey made on
  staging never works on production. The only allowed origin is `https://<PLATFORM_HOST>`.
- **`TWO_FACTOR_ENCRYPTION_KEY`**: a base64 32-byte key for authenticator secrets (AES-256-GCM).
  It is a new name. Do not reuse any `MFA_ENCRYPTION_KEY` value. Every Railway deployment needs
  it: without it the server does not start. Staging and production each have their own key.
  Local development without the key makes a random key for each process. There is no fixed key
  in git.
- Secrets carry `key_version` so a later key rotation can re-encrypt them.

## Data

All tables are global, like `identities`. They have no `tenant_id`.

- `identity_factors`: `id`, `identity_id`, `kind` (`passkey`, `totp`, `email`), `label`,
  `created_at`, `last_used_at`. Passkey: `credential_id` (unique), `public_key`, `sign_count`,
  `transports`, `aaguid`, `backup_eligible`, `backup_state`. Authenticator: `secret_enc`,
  `key_version`, `last_step`.
- `identity_recovery_codes`: `identity_id`, `code_hash`, `used_at`.
- `identity_email_codes`: `identity_id`, `code_hash`, `expires_at`, `consumed_at`, `created_at`.
- `identity_factor_attempts`: `identity_id`, `failures`, `locked_until`.

## Issues (one pull request each)

1. Remove the first MFA build.
2. Second factors and sign-in: authenticator app, email code, recovery codes, session strength,
   My profile. After 1.
3. Passkeys: setup, sign-in with only a passkey, and passkey as the second step. After 2.
4. Policies and enforcement: town switches, the super user rule, the server check, the web step in
   place. After 2.
5. Visibility and recovery: the factor kinds in the users list, the console page of town policies,
   and removal by a super user. After 4.

## Tests

- Go tests against PostGIS for each rule above. Each one must fail before its code exists.
- A down test for each migration.
- Page tests (Vitest, RTL, MSW) for sign-in, setup, the step in place, and the admin pages.
- Security tests: the sixth wrong code fails even with the right code, a used authenticator step is
  refused, a factor cannot be added without a recent check at the strength of the strongest factor, a staging passkey domain is never
  the production domain, and the server does not start on Railway without the key.
