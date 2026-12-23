# Branding and theme

Since 0.5.0. Related: [assets and Catalogue](assets-catalogue.md).

## Purpose

Let an organization present GeoHub under its own name and look, without rebuilding the image.

## How it works

- **Branding settings**: admins set the app name, logo, favicon and home-page hero (title, description, background image) in *Organisasi → Branding*, with a live preview.
  - **Accent color** (migration `0016_org_accent.sql`): one of seven choices (emerald is the default), used for the GeoHub mark, the Map Studio icon, the browser tab icon, buttons and links in both themes.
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

- **A list of accent colors, not a free color picker.** Each choice has values for the light and the dark theme that pass WCAG AA; a free color could make buttons unreadable. The API stores the name only.
- **The icon of the installed app stays emerald.** The browser reads it from static files, before any organization is known.

## Tests

`apps/api/tests/e2e.rs` (`org_branding`) covers settings, image type checks by content, size limits, the accent color and public reads. `apps/web/src/styles/accents.test.ts` checks the contrast of every accent color.

## Code

- `apps/api/src/routes/branding.rs`
- `apps/web/src/branding.tsx`, `apps/web/src/lib/accents.ts`, `apps/web/src/styles/accents.css`
- `apps/web/src/components/BrandingSettings.tsx`, `apps/web/src/components/HomeHero.tsx`, `apps/web/src/pages/organization/`
