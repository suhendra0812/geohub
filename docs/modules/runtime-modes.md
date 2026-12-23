# Development and production modes

Since 0.11.0. Related: [data sources](data-sources.md), [single sign-on](sso-mfa.md), [SECURITY.md](../../SECURITY.md).

## Purpose

Let a developer try external services (a WMS on the office network, a database on this machine, an identity provider in a container) without listing every host, while a production deployment stays closed by default and only talks https to the outside.

## How it works

`APP_ENV` picks the mode. It is `production` or `development`; **unset means production**, and any other value stops the API at start-up (a typo never falls back to the open mode). In development the API logs a warning at start.

| | `development` | `production` |
|---|---|---|
| Private and loopback hosts (data sources, OGC proxy, single sign-on) | reachable without listing | only hosts in `GEOHUB_DATASOURCE_PRIVATE_HOSTS` (data sources and single sign-on); the OGC proxy reaches public hosts only |
| Cloud metadata and other link-local addresses | refused | refused |
| Plain `http://` to an outside service | allowed | refused for public hosts; allowed only to a private host the allowlist opened |
| OGC proxy: `localhost`, `.local`, `.internal` names | allowed | refused |
| Turning TLS off for a database | local-looking names (`db`, `*.local`) and private IPs | only hosts in `GEOHUB_DATASOURCE_PRIVATE_HOSTS` |
| Single sign-on issuer | `http://` or `https://` | `https://` only |
| `GEOHUB_PUBLIC_URL` | any | `https://` (plain `http://localhost` still passes, for trying production mode on one machine) |
| `JWT_SECRET`, `GEOHUB_SECRETS_KEY`, CORS `*` | weak values accepted with a warning (the secrets key is derived from `JWT_SECRET`) | required, or rejected |
| Cookies | no `Secure` flag | `Secure` |

The network rules live in one place (`net::NetPolicy`), so data sources, the OGC proxy and single sign-on cannot disagree. Every outbound request resolves the host first and connects to the vetted address; redirects are not followed by the OGC proxy and are re-checked by data sources.

### Telling deployments apart

`GET /api/branding` also returns `environment` and `api_version`. The web app shows the environment beside the logo, on the sign-in page, in GeoHub Field and in the tab title (`[STAGING] GeoHub`).

- `GEOHUB_ENV_LABEL` sets the label (up to 16 characters). Without it, development shows `DEV` and production shows nothing.
- Staging runs the same images as production, also with `APP_ENV=production`, so the label comes from the server's settings and not from the build.
- The label is cached with the branding, so it stays visible offline.

## Decisions

- **The safe mode is the default.** Before this, an unset `APP_ENV` meant development. Now that development opens private hosts, a missing variable would have weakened a real deployment.
- **One variable, not a switch per behaviour.** A deployment that wants one private host in production still lists it in `GEOHUB_DATASOURCE_PRIVATE_HOSTS`; development exists to skip that step while trying things.
- **Metadata addresses stay refused in development.** Nothing a developer tests needs them, and they are the usual target of a request-forgery attack.
- **https in production has one exception, the allowlist:** an internal service on a private network often has no certificate. Everything public must be https.

## Limits

- A public service that only speaks `http://` (some old WMS servers) is refused in production. Put it behind an https reverse proxy, or list its private address if it is inside the network.
- Inside a container, `localhost` is the container itself. To reach a service on the host machine from development use `host.docker.internal`.
- Production mode on plain http works for a quick look at one machine only; the sign-in cookie is `Secure`, which browsers accept on `localhost` but not on other http addresses.
