# Single sign-on and two-step verification

Since 0.10.0. Related: [access control](access-control.md), [SECURITY.md](../../SECURITY.md).

## Purpose

Let an organization sign people in with its own identity provider (OpenID Connect, for example Keycloak or Microsoft Entra ID), and let people who use a password protect their account with a one-time code from an authenticator app.

## How it works

### Two-step verification (TOTP)

- **Turning it on** (*Keamanan akun → Verifikasi dua langkah*): `POST /api/me/mfa/setup` creates a 160-bit secret and returns it with an `otpauth://` URL. The page draws the QR code in the browser (`qrcode-generator`), so the secret goes to no third party. `POST /api/me/mfa/enable` takes a code from the app, switches it on and returns **10 recovery codes**, shown once. Until a code is accepted the secret is pending and signing in is unchanged.
- **Codes**: RFC 6238 (HMAC-SHA1, 6 digits, 30 seconds), accepted one step either side of the server clock. A step that was used cannot be used again (`users.totp_last_step`).
- **Signing in**: when the password is right and the account has it on, `POST /api/auth/login` answers `{"mfa_required": true, "mfa_token": …}` and starts no session. The token lasts 5 minutes and has its own issuer, so it is never an access token. `POST /api/auth/mfa` takes the token and a TOTP code or a recovery code, then answers like a normal sign-in.
- **Recovery codes** (`xxxxx-xxxxx`): each works once; only a SHA-256 is stored; case and dashes do not matter.
- **Brute force**: wrong codes count on the same counter as wrong passwords (lockout for 15 minutes after 10) and on the per-IP and per-user rate limit. The password step does not reset the counter; only a finished sign-in does.
- **Turning it off**: `POST /api/me/mfa/disable` needs the password **and** a code, so a stolen session cannot remove it alone.
- **Lost device and codes**: an admin clicks *Reset 2FA* on the member (`PATCH /api/organization/members/{id}` with `reset_mfa`). That removes the secret and the codes and signs the user out everywhere.
- **Storage**: the secret is sealed with AES-256-GCM like data source credentials. It needs `GEOHUB_SECRETS_KEY` (development builds derive a key from `JWT_SECRET`). Without a key the page says it is not available.
- **Not covered**: API keys (they are separate credentials and stay as they are), and sign-in through single sign-on (the provider decides there).
- **Audit**: `auth.mfa_enabled`, `auth.mfa_disabled`, `auth.mfa_failed`, `auth.mfa_reset`; `auth.login` records whether a code or a recovery code was used.

### Single sign-on (OpenID Connect)

One provider, set **in the admin UI or in the environment**. When one is in force, the sign-in page shows a button (`GET /api/auth/providers`).

**Admin UI** (*Administrasi → Single sign-on*, organization admins): issuer, client ID and secret, button text, scopes, the organization for new accounts and link-by-email. It shows the **redirect URI** to register at the provider (with a copy button), has **Uji koneksi** (reads the provider's discovery document and keys, so a wrong issuer shows before anyone signs in), and can turn the button off. `GET`/`PUT`/`DELETE /api/organization/sso` and `POST /api/organization/sso/test` back it.

- **Which one wins:** settings saved in the UI (table `sso_settings`, one row) replace the `GEOHUB_OIDC_*` environment; *Hapus pengaturan tersimpan* deletes the row and falls back to the environment. A saved row with the button turned off means no single sign-on at all, even when the environment is set.
- **The client secret** is sealed with AES-256-GCM like data source credentials, so saving needs `GEOHUB_SECRETS_KEY` (development derives one). It is never returned by the API; leaving the field empty keeps the stored one.
- **`GEOHUB_PUBLIC_URL` stays in the environment:** it builds the redirect URI, and the page says so while it is missing.
- **Audit:** `sso.updated` (issuer, client ID, enabled, whether the secret changed; never the secret) and `sso.removed`.

Because an admin can type the issuer, every request to the provider (discovery, keys, token) goes through the same network guard as data sources: cloud metadata is refused; private hosts only in development or when listed in `GEOHUB_DATASOURCE_PRIVATE_HOSTS`; plain http never to a public host in production. See [runtime modes](runtime-modes.md). An identity provider on a private network therefore needs to be listed in production.

The environment settings below still work and are the starting point when nothing is saved.

| Setting | |
|---|---|
| `GEOHUB_OIDC_ISSUER` | Issuer URL, `https://` (plain `http://` only outside production). Discovery is read from `<issuer>/.well-known/openid-configuration`. Use the tenant-specific issuer on Entra ID, not `common`. |
| `GEOHUB_OIDC_CLIENT_ID`, `GEOHUB_OIDC_CLIENT_SECRET` | The client registered at the provider. All three of these are required together. |
| `GEOHUB_PUBLIC_URL` | Required. The redirect URI to register is `<GEOHUB_PUBLIC_URL>/api/auth/oidc/callback`. |
| `GEOHUB_OIDC_SCOPES` | Default `openid email profile`. |
| `GEOHUB_OIDC_LABEL` | Text of the button. |
| `GEOHUB_OIDC_PROVISION_ORG` | Organization slug. When set, a person with no account joins it as a `viewer`. When unset, they are refused. |
| `GEOHUB_OIDC_LINK_BY_EMAIL` | Default `true`: a first sign-in attaches to the account with the same email. |

Flow (`oidc`, `routes::oidc`):

```text
GET /api/auth/oidc/login?next=/path
  discovery + keys (cached 10 min)
  state, nonce, PKCE verifier  → signed HttpOnly cookie (10 min), redirect to the provider
GET /api/auth/oidc/callback?code&state
  cookie + state match
  code → ID token (server to server, with the client secret and the PKCE verifier)
  verify: signature (RS256, PS256 or ES256 from the provider's keys), issuer, audience, expiry, nonce
  find the account → start the session → redirect to `next`; the page restores it from the refresh cookie
```

- **Which account**: a stored link (`user_identities`: issuer and subject) wins; else the account with the same email when `GEOHUB_OIDC_LINK_BY_EMAIL` allows; else a new `viewer` when `GEOHUB_OIDC_PROVISION_ORG` is set. The email must be present, and not marked unverified. Only an explicit `email_verified: false` refuses: Entra ID omits the claim.
- **A new account** gets a username from `preferred_username` or the email, and a random password nobody knows, so it can sign in only through the provider.
- **Errors** never show provider details: the callback redirects to `/login?sso_error=<code>` and the cause goes to the log.
- **Existing rules still apply**: a deactivated user is refused. Roles and privileges are managed in GeoHub as before.
- **Audit**: `auth.sso_login`, `auth.sso_linked`, `user.provisioned`.

## Decisions

- **The API is the OpenID Connect client,** not the browser, and the code is exchanged on the server with PKCE. The browser holds no provider token and the existing refresh-cookie session stays the only session mechanism. A client library in the browser was rejected: it would add a second token to protect.
- **Link by email is on by default,** so existing accounts keep their data. That is safe only when the provider is the organization's own and checks emails; turn it off otherwise and let an admin link accounts, or use provisioning.
- **One provider, chosen in the UI or the environment.** The UI exists so the provider can be set up and tried without editing server files and restarting. A per-organization provider table (several tenants, one deployment) was left out until it is needed.
- **The discovery cache is keyed by issuer,** so changing the issuer in the UI never answers from the old provider's cached keys.
- **TOTP stays a GeoHub feature, SSO users are not asked twice.** The provider is the better place for its own policy.
- **The second step is a token in the response, not a half-open session,** so nothing authenticated exists before both steps pass.

## Limits

- No forced MFA by role or organization yet, and no WebAuthn or SMS.
- Recovery codes cannot be regenerated on their own: turn two-step off and on again.
- SSO signs people in only; groups and roles are not read from the provider, and there is no single logout.
- A person who signs in through the provider is not locked by GeoHub's failed-password counter, because the provider does that.
- Sign-in calls share the per-IP rate limit (10 per minute) with password sign-in, behind a proxy by the forwarded address (`TRUST_PROXY`).
