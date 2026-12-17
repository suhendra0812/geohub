# Access control

Since 0.1.0. The full rules are in [SECURITY.md](../../SECURITY.md); this page shows where they live in the code and how other modules use them.

## Purpose

Decide, in one place, what each caller may see and change. That covers every asset, row and column, for signed-in users, API keys and anonymous visitors alike.

## How it works

- **Identity** (`auth`, `routes::auth`):
  - Argon2id passwords, with lockout after repeated failures;
  - a 15-minute JWT access token, plus a per-device rotating refresh token in an HttpOnly cookie;
  - personal API keys (`ghk_…`), optionally read-only and expiring; only the hash is stored.
  - optional [two-step verification and single sign-on](sso-mfa.md): a TOTP code after the password, or sign-in through an OpenID Connect provider.
- **Login rate limit**: 10 per minute per IP and per user (`state.rs`, fixed window in `ratelimit.rs`).
- **Roles and privileges**: `viewer` · `member` · `publisher` · `admin` grant default privileges, and admins add or revoke them per user. See SECURITY.md §2.
- **Asset permissions**:
  - the levels are `none < view < edit < manage`;
  - they come from visibility (`private` / `org` / `public`), ownership, and shares to users or teams, which can expire;
  - an asset the caller cannot see is a 404.
- **Row and column policies** (`crates/policy`):
  - a pure Rust model with no I/O; rules compile to parameterized SQL (`Filter::to_sql`);
  - a dataset with any rule is deny-by-default;
  - edits are re-checked inside the transaction.
- **One authorization path**: every data read goes through `acl::dataset_access` → `geohub_policy::data_access`, then the SQL predicate. REST reads, vector tiles, sync, attachments, feature history, related records and OGC API Features all use it. Writes add `acl::ensure_writable`, which blocks imported datasets.
- **Audit**: `audit_log` is append-only and readable by admins in *Organisasi → Audit* (Organization → Audit).

## Decisions

- **Policies in a separate crate with no I/O,** so the authorization model is unit-tested without a database.
- **404 instead of 403** for invisible assets and out-of-policy rows, so existence never leaks.
- **One read path for every output format,** so a new endpoint cannot apply weaker rules.

## Limits

- No OAuth or SSO server.
- Users belong to one organization; shares never cross organizations.

## Tests

- `crates/policy` unit tests cover the model.
- `apps/api/tests/e2e.rs` (`end_to_end`) covers login, refresh and logout; team sharing; row and column policies in REST and in vector tile content; anonymous access; read-only API keys; and the audit log.

## Code

- `crates/policy/`
- `apps/api/src/auth.rs`, `apps/api/src/acl.rs`, `apps/api/src/audit.rs`, `apps/api/src/ratelimit.rs`
- `apps/api/src/routes/auth.rs`, `apps/api/src/routes/admin.rs`, `apps/api/src/routes/teams.rs`
- `apps/web/src/pages/settings/SecurityPage.tsx`, `apps/web/src/pages/admin/`, `apps/web/src/pages/teams/`
