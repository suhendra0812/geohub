# Design system

The web app (`apps/web`) has one visual language: slate surfaces, one emerald for actions, indigo for information, amber and rose for status. Atkinson Hyperlegible and the contour-line motif are the GeoHub signature, and the logo uses the same emerald (also `public/favicon.svg` and `public/icons/`, which have the hex value of the light theme). An organization can choose another accent: `styles/accents.css` sets the `--accent*`, `--ring` and `--hero-accent` values by `data-accent`, so use those names and never a green hex value.

Everything is plain CSS custom properties, no CSS framework.

| File | Holds |
| --- | --- |
| [`src/styles/tokens.css`](../apps/web/src/styles/tokens.css) | All tokens, both themes, touch sizing, base element styles |
| [`src/styles/gh.css`](../apps/web/src/styles/gh.css) | Shared components: buttons, inputs, cards, tables, tabs, modals |
| [`src/components/ui/index.tsx`](../apps/web/src/components/ui/index.tsx) | React primitives: `PageHeader`, `SearchInput`, `EmptyState`, `Tabs`, `StatCard`, badges, icons |
| [`src/lib/breakpoints.ts`](../apps/web/src/lib/breakpoints.ts) | Breakpoints for code (`matchMedia`) |

## Rules

1. **No raw values in feature CSS.** Colour, font size, spacing and radius come from tokens. A hex colour outside `tokens.css` is a bug.
2. **Reuse a component before writing one.** Buttons are `.gh-btn` and inputs are `.input` / `.select`. Page CSS only adds layout, never a new button or input look.
3. **Respect the four breakpoints.** Don't invent a fifth width.
4. **One primary button per screen.** Other actions are `.ghost`.
5. **Status is colour plus a label**, never colour alone.
6. **Text passes WCAG AA** (4.5:1) on its surface. That is why the accent is `#047857` and not the lighter `#059669`, which gives white text only 3.8:1.

## Tokens

### Colour

Use the role names, never the hex values: `--bg`, `--surface`, `--surface-2`, `--surface-hover`, `--surface-active`, `--border`, `--border-strong`, `--text`, `--text-2`, `--text-3`, `--accent` (+ `-hover`, `-fg`, `-soft`, `-soft-text`), `--ring`, `--hero-*` (the home hero, dark in both themes), `--contour`, `--info`, `--success`, `--warning`, `--danger` (each with `-soft`), and `--type-*`, one colour per asset type. Those are for the icon of the type only: use `<AssetTypeIcon type>` (with `box` for the tinted square), and always show the name of the type or a label beside it. Each name has a light and a dark value.

### Type

| Token | Size | Use |
| --- | --- | --- |
| `--text-2xs` | 10px | Map overlays, tiny badges only |
| `--text-xs` | 11px | Badges, captions |
| `--text-sm` | 12px | Secondary text, table headers, small buttons |
| `--text-base` | 13px | Body text and controls in tool UI |
| `--text-md` | 14px | Comfortable body text, touch controls |
| `--text-lg` | 16px | Card and dialog titles |
| `--text-xl` | 20px | Section titles |
| `--text-2xl` | 26px | Page titles |
| `--text-3xl` / `--text-4xl` | 36 / 48px | Hero numbers and headings |

Weights: `--weight-regular` 400, `--weight-medium` 500, `--weight-semibold` 600, `--weight-bold` 700. Line heights: `--leading-tight` 1.25 and `--leading-normal` 1.5. The family is Atkinson Hyperlegible Next (`--font-sans`), with `--font-mono` for code and coordinates.

### Spacing

A 4px grid: `--space-1` 4px, `--space-2` 8px, `--space-3` 12px, `--space-4` 16px, `--space-5` 20px, `--space-6` 24px, `--space-8` 32px, `--space-10` 40px, `--space-12` 48px and `--space-16` 64px. Dense panels can also use the half steps `--space-0-5` 2px, `--space-1-5` 6px and `--space-2-5` 10px.

### Radius

The radius follows the element's place in the hierarchy, not its size:

- `--radius-sm` 6px: chips and inner parts.
- `--radius-md` 10px: inputs and icon buttons.
- `--radius-lg` 14px: cards and panels.
- `--radius-xl` 18px: dialogs, sheets and popovers.
- `--radius-full`: buttons, pills and avatars.

### Controls

| Token | Mouse | Touch (`pointer: coarse`) |
| --- | --- | --- |
| `--control-h-sm` | 28px | 34px |
| `--control-h-md` | 34px | 40px |
| `--control-h-lg` | 40px | 44px |
| `--control-font` | 13px | 14px |
| `--input-font` | 13px | 16px (stops iOS zooming on focus) |

Touch devices get larger targets automatically. Don't add per-page mobile height overrides.

## Breakpoints

| Width | Meaning |
| --- | --- |
| `max-width: 480px` | Narrow phone |
| `max-width: 768px` | Mobile shell / tablet portrait. Map Studio also switches to its mobile layout below a height of 620px (`MOBILE_QUERY`) |
| `max-width: 1024px` | Tablet landscape / compact desktop |
| `min-width: 1280px` | Wide desktop |

CSS media queries can't read custom properties, so the numbers are repeated in `tokens.css` and `breakpoints.ts`. Change both together.

## Components

**Buttons:** `.gh-btn` is primary. Add one modifier for the variant: `.ghost`, `.danger`, `.small`, `.large`, `.icon` or `.block`. The older names `.btn-primary`, `.btn-secondary`, `.btn-danger`, `.btn--sm`, `.lp-btn` and `.field-btn` share the same rules; prefer `.gh-btn` in new code.

```html
<button class="gh-btn">Save changes</button>
<button class="gh-btn ghost small">Cancel</button>
<button class="gh-btn danger">Delete layer</button>
```

**Inputs:** every `<input>`, `<textarea>` and `<select>` has the field look of `gh.css`, with or without a class: page CSS sets its width or height, never its look. `.input.sm` is for compact rows. A field with an icon in the same box is listed in `gh.css` too, so the box draws the border.

**Making an asset:** `CreatePage` and `StepForm` (`components/catalogue/`): one part per step, then *Review* with the button that saves. A step says what is `missing` in words and gives a `review`. What was filled in is flat text on the sunken background (`Facts`, `PreviewPanel`), never in the look of a field.

**Surfaces:** `.gh-card`, `.gh-table`, `.gh-tabs`, `.gh-seg`, `.gh-modal`, `.gh-alert` and `.ui-badge`. See `gh.css` and `tokens.css`.
