# Public home

Since 0.10.0 (unreleased). Related: [assets and workspace](assets-workspace.md), [access control](access-control.md), [branding](branding.md).

## Purpose

Show what the organization has made public to anyone who opens the root URL, without signing in, and give them a clear way to sign in.

## How it works

- **`/`** (`HomeRoute` in `main.tsx`): signed-out visitors get the public home page; signed-in users get the portal home as before. While the session is being restored it shows a loading state, so a signed-in user never sees the public page flash.
- **Public home** (`pages/public/PublicHomePage.tsx`): a header with the brand on the left and a **Masuk / Sign in** button at the top right, the organization's hero (title, subtitle and image from [branding](branding.md)), then a search box, a type filter and a grid of public items, newest first, 24 at a time (*Muat lebih banyak*).
- **What is listed** is decided by the API, not the page: a request without credentials to `GET /api/assets` already returns only `public` items, through the same visibility rule as every other read. The page asks for nothing special and filters nothing itself. Data sources are left out of the type filter.
- **Opening an item**: an app goes to its published view (`/apps/view/:id`, already open to visitors). Any other item opens `/p/:id` (`PublicAssetPage`), a read-only page with the title, type, owner, description, tags, feature count and a preview map for hosted datasets or items with an extent. **Masuk untuk membuka** goes to sign-in and returns to the item in the workspace.
- **Private or missing items** at `/p/:id` look the same: "Content unavailable".
- **Branding of the public page** is the organization's. A single-organization installation shows that one; the public branding endpoint already serves the sign-in page.

## Decisions

- **No new API.** The public list is the existing list, so public visibility has one definition and a policy change cannot leave this page behind.
- **Read-only detail page instead of opening the workspace to visitors.** The workspace and Map Studio assume a user (shares, favorites, editing); making them anonymous would touch many calls. The cost: a public map cannot be opened in Map Studio without an account.
- **The first page is the newest items,** not a curated selection. Featuring items is left for later.

## Limits

- No featured or curated section, and no pagination in the URL.
- A public map shows an icon rather than its layers on the detail page.
- With several organizations in one deployment the list mixes them: public items are public to everyone.
