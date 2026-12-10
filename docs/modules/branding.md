# Branding and theme

Since 0.5.0. Related: [assets and Workspace](assets-workspace.md).

## Purpose

Let an organization present GeoHub under its own name and look, without rebuilding the image.

## How it works

- **Branding settings**: admins set the app name, logo, favicon and home-page hero (title, description, background image) in *Organisasi → Branding*, with a live preview.
  - The sign-in page, header, browser tab and GeoHub Field use them.
  - Empty fields fall back to GeoHub.
- **Images** (migrations `0008_org_branding.sql`, `0009_org_favicon.sql`):
  - Accepted formats:
    - logo and hero: PNG, JPEG, WebP or SVG;
    - favicon: PNG, SVG or ICO.
  - Size limits: logo 512 KB, hero 1.5 MB.
  - Each image is checked by its content, not its file name, and stored in the database.
  - Images are served from `GET /api/branding/{org}/{logo|hero|favicon}`.
  - `GET /api/branding` is public, so the sign-in page can show the brand before login.
- **Hero layout**: the hero keeps the photo's proportions on every screen size, and adds a scrim so its text stays readable on mobile.
- **Theme**: light and dark themes, plus a topographic-sheet visual theme.

## Decisions

- **Images in the database, not object storage.** They are small, public and few, and the sign-in page needs them without presigned URLs.

## Tests

`apps/api/tests/e2e.rs` (`org_branding`) covers settings, image type checks by content, size limits and public reads.

## Code

- `apps/api/src/routes/branding.rs`
- `apps/web/src/components/BrandingSettings.tsx`, `apps/web/src/components/HomeHero.tsx`, `apps/web/src/pages/organization/`
