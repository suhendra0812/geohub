# GeoHub security model

Every access decision is made by one pure module, [`crates/policy`](crates/policy),
which is thoroughly unit-tested and used by every data path (REST, vector tiles,
offline sync, file downloads). No path reads data without going through this
module.

## 1. Identity & sessions

| Mechanism | Detail |
|---|---|
| Passwords | Argon2id (`argon2` crate defaults). Legacy bcrypt hashes from geohub-cms are verified once and upgraded automatically. Minimum 10 characters. |
| Access token | JWT HS256, 15-minute default lifetime, carrying only `sub` + `sid` (session id). Role, teams and privileges are re-read from the DB on **every request**, so role changes and deactivation take effect immediately. |
| Sessions | One `sessions` row per device. A JWT is rejected if its session is revoked or expired → logout and "revoke device" take effect at once. |
| Refresh token | 256-bit random, rotated on every use, only its SHA-256 is stored. Sent as an `HttpOnly; SameSite=Strict; Path=/api/auth` cookie (+`Secure` in production). The web app keeps the access token **in memory**, not in `localStorage`. |
| API keys | `ghk_` + 256 bits, shown once, only the hash is stored, expiry required (1–365 days), can be **read-only**. A key cannot create or revoke keys, change the password, or manage sessions. Deactivating an account revokes all its keys. |
| Brute force | Login rate limit per IP and per username; account locked for 15 minutes after 10 failures; dummy verification for unknown usernames (no user enumeration through timing). |
| Two-step verification | Optional TOTP (RFC 6238) with 10 one-time recovery codes (hashed). The secret is sealed with AES-256-GCM. Sign-in answers a 5-minute step-one token (its own issuer, never an access token) until the code passes; wrong codes count toward the same lockout as wrong passwords; a used step is rejected. Turning it off needs the password and a code; an admin can reset it. API keys are not affected. |
| Single sign-on | One OpenID Connect provider, authorization code flow with PKCE. The ID token is verified (signature from the provider's keys, issuer, audience, expiry, nonce) before any account is touched. `state`, `nonce` and the PKCE verifier travel in a signed HttpOnly cookie; `next` is restricted to paths on this site. Accounts are linked by provider subject, then by email (unless disabled), else created as `viewer` when provisioning is on. See [sso-mfa](docs/modules/sso-mfa.md). |
| Bootstrap | The first admin is created from env only when the DB is empty. There are no built-in credentials. |

## 2. Roles & privileges

An organization role grants default privileges; an admin can **add or revoke**
individual privileges per user.

| Privilege | viewer | member | publisher | admin |
|---|:-:|:-:|:-:|:-:|
| `apikeys:manage` | ✓ | ✓ | ✓ | ✓ |
| `content:create`, `data:edit`, `field:collect`, `team:create`, `share:team`, `share:org` | | ✓ | ✓ | ✓ |
| `share:public`, `content:publish` | | | ✓ | ✓ |
| `users:admin`, `org:admin`, `audit:read`, `content:admin` | | | | ✓ |

A read-only API key automatically loses every write privilege.

## 3. Per-asset permissions

Permissions: `none < view < edit < manage`.

1. Anonymous: `view` only for `public` assets.
2. `public` → `view`; `org` → `view` for members of the same organization.
3. The owner and organization content admins → `manage`.
4. Shares to a **user** or **team** (`view`/`edit`/`manage`), with optional **expiry**. Shares never cross organizations (validated by the server + a conditional FK trigger).
5. Read-only API keys are capped at `view`.

An asset the caller may not see is reported as **404**, not 403, so its existence does not leak.
Changing visibility requires `manage` plus the matching `share:org`/`share:public` privilege.

## 4. Row & column policies (datasets)

Each rule has a `principal` (any / authenticated / user / team / role≥), a `row_filter`
(AST: `eq ne gt gte lt lte in contains is_null bbox and or not`; values may be
`{"$viewer":"id"|"username"|"org_id"|"teams"}`), `fields` (visible columns) and `editable`.

- Once a dataset has ≥1 rule it is **deny by default**: a user with no matching rule sees no rows.
- Matching rules are combined: row filters are OR-ed, columns are unioned.
- Editing requires an `editable` rule **and** `edit` permission **and** the `data:edit`/`field:collect` privilege.
- The result of an edit is re-checked inside the transaction: you cannot move a row into or out of the scope you may edit.
- Hidden columns can be neither read nor overwritten (the old value is kept).
- Owners and `manage` holders are not restricted.
- Filters compile to **parameterized** SQL — column names and values are always bound, never interpolated. Limits: depth 8 and 64 nodes.
- Applied identically to `GET features`, vector tiles (`ST_AsMVT`), sync pull/push, attachments, and feature history (each snapshot is evaluated on its own).
- **Related tables** are read and written with the child table's own permission and policies; counts only include child rows (and parent features) the caller can read. If a column policy hides the relation key, that relation does not exist for the user: it is not listed, related reads and counts return 404, and writes that set the key are denied. A key may only point to a parent feature the writer can read, and the denial message is the same whether the parent is missing, deleted or out of scope, so it cannot be used to probe.
- **Package actions** (`include_related` on share, visibility and delete) only touch related tables the caller manages; the rest are skipped and reported.

## 5. Object storage

- File bytes never pass through the API. After authorization, the client requests a presigned URL (PUT 15 minutes / GET 5 minutes).
- Object keys are built by the server (`org/{org}/assets/{id}/{uuid}.{ext}`); `complete` rejects keys that do not belong to the asset, then verifies the real size via `HEAD`.
- Content-type allowlist, size limit (`MAX_UPLOAD_BYTES`), per-organization quota.
- Pending attachments that are never completed are cleaned up automatically after 24 hours.

## 6. OGC proxy (anti-SSRF)

Authenticated users only; http(s) only; no credentials in the URL; optional host
allowlist; every resolved DNS address must be public (IPv4/IPv6, including CGNAT,
link-local, ULA, IPv4-mapped); the connection is **pinned** to the vetted IP (no
DNS-rebinding gap); redirects are not followed; responses are capped at 20 MB and
served with `CSP: sandbox`.

## 6a. Data sources (outbound connections and stored credentials)

- **Who:** creating or re-configuring a data source needs `content:publish`; changing its host, port, database or URL origin drops its stored secrets so they never follow it elsewhere; testing, browsing, previewing and importing need Manage on it and are rate-limited (20 per minute per user) and audited (kind and host only). A data source cannot be public; viewers see only its kind and host.
- **Credentials at rest:** sealed with AES-256-GCM (random 96-bit nonce) using `GEOHUB_SECRETS_KEY` (32 bytes, base64). In production data sources are disabled without it; development derives a key from `JWT_SECRET` with a warning. Secrets are never returned by the API, never written to audit details or logs, and connector errors are mapped to messages without connection strings. Rotating the key needs re-entering the secrets (`key_version` is stored for a future re-seal).
- **Network policy:** every outbound connection resolves the host and requires **every** address to be public, unless the host name or address matches `GEOHUB_DATASOURCE_PRIVATE_HOSTS` (names, `.suffix` names, CIDRs). **Development mode** (`APP_ENV=development`) opens private and loopback addresses and plain http so services can be tried without listing them; **production** (the default when `APP_ENV` is unset; any other value stops the API) keeps them closed and refuses plain `http://` to public hosts. The same guard covers the OGC proxy and single sign-on (see [runtime modes](docs/modules/runtime-modes.md)). Link-local (cloud metadata), unspecified, multicast and broadcast addresses are always refused. HTTP sources (REST, ArcGIS) are pinned to the vetted address, follow at most 3 redirects with each target re-checked (every header GeoHub added — auth, API key, extra headers — is dropped when the origin or scheme changes; token requests are never redirected; REST next links must stay on the base origin), refuse credentials in URLs, and cap each response (50 MB). PostgreSQL (`hostaddr`) and SQL Server (own socket) connections are pinned too; MySQL connects by host name after a fresh check, so a short DNS-rebinding window remains there.
- **TLS:** database connections verify the server certificate and host name (an extra CA may be supplied). TLS can only be turned off entirely, and only for an allowlisted private host; there is no encrypt-without-verify mode.
- **SQLite:** only files inside `GEOHUB_DATASOURCE_SQLITE_DIR` (unset disables SQLite), opened read-only; absolute paths, `..` and symlinks leaving the directory are refused.
- **Imports run as the person who set them up:** each run re-checks that they are active and still manage both the dataset and the data source; otherwise the run fails and the schedule pauses. PostgreSQL sessions are read-only with a 60-second statement timeout and MySQL sessions are read-only; SQL Server relies on the account's own rights, so give data sources a read-only login. Every connection has a 15-second connect timeout, and runs are bounded by `GEOHUB_IMPORT_TIMEOUT_SECS` and `GEOHUB_IMPORT_MAX_ROWS`.

## 7. Audit

The `audit_log` table is append-only (a trigger rejects UPDATE/DELETE). It records
logins (success/failure), asset and visibility changes, shares, policies, feature
edits/sync/restore, sync conflict resolution, file upload/download, API keys,
sessions, teams and user administration — with the actor, credential type
(session/API key), IP and details.

## 8. Deployment hardening

- API: distroless non-root image, `read_only: true`, `cap_drop: ALL`, `no-new-privileges`.
- Web: Caddy serving static files as an unprivileged user; CSP, `X-Frame-Options: DENY`, `nosniff`, `Permissions-Policy`.
- API: CSP `default-src 'none'`, same-origin CORS by default (`*` rejected in production), 2 MB body limit (64 MB for data endpoints), 60-second timeout.
- `X-Forwarded-For` is trusted only when `TRUST_PROXY=true`.
- The service worker never caches `/api/*` responses.

## Reporting vulnerabilities

This repository is private. Report findings directly to the maintainer; do not open a public issue.
