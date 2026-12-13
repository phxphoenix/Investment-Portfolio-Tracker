# Design System Contract: Investment Portfolio Tracker

- **Slug / Scope**: `investment-portfolio-tracker`
- **Archetype**: `precision-dark-terminal` (Stakeholder-Calibrated Emerald/Slate Financial Variant)
- **Theme Mode**: `toggle`
- **Primary Polarity**: `dark` (Full Light Mode parity required)
- **Target WCAG Level**: `WCAG 2.1 AA` (`>= 4.5:1` body/muted/status text, `>= 3.0:1` interactive borders & focus rings)
- **Version / Revision**: `1`

> **Governance**: This file (`docs/design/DESIGN.md`) is the **durable, Git-tracked design contract** across SDLC feature runs. Ephemeral prototypes under `.sdlc/runs/investment-portfolio-tracker/mockups/` (`_style-tiles.html`, `_design-tokens.md`, `<module-id>.html`) and Wave 1 Design System Foundation slices (`S1`) consume these tokens 1:1.

---

## Layer 1: Machine-Readable Design Tokens

### 1.1 Semantic Color Palette (OKLCH + Hex, Light & Dark)

```css
:root,
[data-theme="light"] {
  --ui-bg: oklch(97.2% 0.006 255);            /* #F3F6FA — cool alabaster-slate canvas */
  --ui-surface: oklch(100.0% 0.000 0);        /* #FFFFFF — primary card / ledger surface */
  --ui-surface-muted: oklch(94.4% 0.013 256); /* #E7EDF5 — table headers & inset rails */
  --ui-border: oklch(62.2% 0.046 258);        /* #7688A3 — crisp 1px interactive border (3.61:1 vs surface) */
  --ui-border-subtle: oklch(86.9% 0.020 253); /* #CBD5E1 — internal table/card hairline divider */
  --ui-text: oklch(19.6% 0.038 261);          /* #0B1526 — primary ink (18.27:1 vs surface) */
  --ui-text-muted: oklch(42.8% 0.051 258);    /* #3E506B — metadata & axis labels (8.19:1 vs surface) */
  --ui-primary: oklch(50.8% 0.105 166);       /* #047857 — emerald financial CTA (4.86:1 vs tint) */
  --ui-primary-hover: oklch(43.2% 0.095 166); /* #065F46 — hover emerald CTA */
  --ui-primary-fg: oklch(100.0% 0.000 0);     /* #FFFFFF — CTA foreground (5.48:1 vs primary) */
  --ui-primary-tint: oklch(96.0% 0.024 162);  /* #E3F7EE — active nav & selected row wash */
  --ui-success: oklch(50.8% 0.105 166);       /* #047857 — positive return / live feed (>= 4.5:1) */
  --ui-success-bg: oklch(96.2% 0.043 157);    /* #DCFCE7 — positive badge surface */
  --ui-warning: oklch(47.3% 0.125 46);        /* #92400E — stale quote / threshold notice (>= 4.5:1) */
  --ui-warning-bg: oklch(96.2% 0.058 96);     /* #FEF3C7 — warning badge surface */
  --ui-danger: oklch(51.4% 0.198 17);         /* #BE123C — drawdown / oversell / error (>= 4.5:1) */
  --ui-danger-bg: oklch(94.1% 0.030 13);      /* #FFE4E6 — error banner & badge surface */
  --ui-focus-ring: oklch(50.8% 0.105 166);    /* #047857 — visible 3px focus outline (4.9:1 vs bg) */
  --ui-fx-color: oklch(53.4% 0.141 247);      /* #0072B2 — distinct FX impact cue */
}

[data-theme="dark"] {
  --ui-bg: oklch(15.9% 0.023 263);            /* #080D17 — deep obsidian-slate canvas */
  --ui-surface: oklch(20.1% 0.034 263);       /* #0E1626 — elevated panel & ledger grid */
  --ui-surface-muted: oklch(24.5% 0.043 263); /* #152035 — table header & toolbar inset */
  --ui-border: oklch(51.6% 0.060 262);        /* #55688B — crisp 1px interactive border (3.22:1 vs surface) */
  --ui-border-subtle: oklch(31.8% 0.049 262); /* #24334F — internal hairline divider */
  --ui-text: oklch(96.2% 0.014 258);          /* #EDF3FC — primary numeric & heading text (16.21:1 vs surface) */
  --ui-text-muted: oklch(75.1% 0.049 257);    /* #9BB0CE — labels & timestamps (8.18:1 vs surface) */
  --ui-primary: oklch(77.3% 0.153 163);       /* #34D399 — luminous emerald CTA (8.9:1 vs tint) */
  --ui-primary-hover: oklch(69.6% 0.170 162); /* #10B981 — hover emerald CTA */
  --ui-primary-fg: oklch(19.5% 0.038 164);    /* #041B13 — high-contrast dark ink on emerald (10.1:1) */
  --ui-primary-tint: oklch(26.0% 0.047 167);  /* #072B1F — active rail highlight */
  --ui-success: oklch(77.3% 0.153 163);       /* #34D399 — positive gain / healthy stream (>= 8.9:1) */
  --ui-success-bg: oklch(26.0% 0.047 167);    /* #072B1F — dark emerald badge surface */
  --ui-warning: oklch(83.7% 0.164 84);        /* #FBBF24 — stale quote / warning (>= 9.4:1) */
  --ui-warning-bg: oklch(24.8% 0.044 76);     /* #2D1E06 — dark amber badge surface */
  --ui-danger: oklch(71.9% 0.169 13);         /* #FB7185 — loss / oversell / error (>= 6.1:1) */
  --ui-danger-bg: oklch(23.4% 0.066 6);       /* #360D19 — dark rose alert surface */
  --ui-focus-ring: oklch(77.3% 0.153 163);    /* #34D399 — focus outline (10.5:1 vs bg) */
  --ui-fx-color: oklch(73.6% 0.118 232);      /* #56B4E9 — distinct FX impact cue */
}
```

### 1.2 Typography, Optical Tracking & Numeric Discipline

```css
:root {
  --ui-font-display: "Inter", "IBM Plex Sans", ui-sans-serif, system-ui, -apple-system, sans-serif;
  --ui-font-sans: "Inter", "IBM Plex Sans", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --ui-font-mono: "JetBrains Mono", "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
```

- **Display / Hero KPI Figure**: `1.75rem`–`2.125rem` (`28px`–`34px`), `font-weight: 700`, `letter-spacing: -0.03em`, `line-height: 1.1`.
- **Page Title (`h1`)**: `1.5rem` (`24px`), `font-weight: 700`, `letter-spacing: -0.025em`.
- **Section Heading (`h2`)**: `1.0625rem`–`1.125rem`, `font-weight: 600`, `letter-spacing: -0.015em`.
- **Body & Interactive Controls (`input`, `select`, `textarea`, `button`)**: `1rem` (`16px`) minimum on form inputs/selects to prevent iOS Safari focus zoom.
- **Uppercase Eyebrows & Table Headers**: `0.6875rem`–`0.75rem`, `font-weight: 700`, `letter-spacing: +0.05em`.
- **Mandatory Tabular Numerics**: Apply `font-variant-numeric: tabular-nums` and `--ui-font-mono` on every monetary amount, quantity (up to 8 decimals), FX rate, percentage weight, P&L delta, and timestamp.

### 1.3 Spacing, Radius, Elevation & Motion Scale

```css
:root {
  --ui-space-1: 0.25rem;
  --ui-space-2: 0.5rem;
  --ui-space-3: 0.75rem;
  --ui-space-4: 1rem;
  --ui-space-5: 1.25rem;
  --ui-space-6: 1.5rem;
  --ui-radius-sm: 0.25rem;
  --ui-radius-md: 0.375rem;
  --ui-radius-lg: 0.5rem;
  --ui-shadow-sm: none;
  --ui-shadow-lg: 0 16px 32px -8px rgb(4 10 22 / 0.55);
  --ui-duration-fast: 120ms;
  --ui-duration-base: 160ms;
  --ui-ease-standard: cubic-bezier(0.2, 0, 0, 1);
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}
```

### 1.4 Colorblind-Safe Okabe-Ito 6-Series Data-Viz Palette (`--ui-viz-1..6`)

Never encode gain/loss, Price Return vs. FX Impact, or portfolio allocations solely via red-vs-green hue. Always pair color with explicit `+`/`-` signs, `▲`/`▼` directional markers, solid vs. outlined/dashed indicators, and text labels:

| Series Token | Light Mode (OKLCH / Hex) | Dark Mode (OKLCH / Hex) | Primary Asset / Tag Role |
| :--- | :--- | :--- | :--- |
| `--ui-viz-1` | `oklch(53.4% 0.141 247)` / `#0072B2` | `oklch(73.6% 0.118 232)` / `#56B4E9` | ETF / Primary Series |
| `--ui-viz-2` | `oklch(57.8% 0.184 40)` / `#D55E00` | `oklch(76.4% 0.163 72)` / `#E69F00` | Stocks / Secondary Series |
| `--ui-viz-3` | `oklch(60.6% 0.130 163)` / `#009E73` | `oklch(60.6% 0.130 163)` / `#009E73` | Crypto / Tertiary Series |
| `--ui-viz-4` | `oklch(65.3% 0.106 344)` / `#CC79A7` | `oklch(65.3% 0.106 344)` / `#CC79A7` | Bonds / Quaternary Series |
| `--ui-viz-5` | `oklch(76.4% 0.163 72)` / `#E69F00` | `oklch(90.5% 0.164 102)` / `#F0E442` | Commodities / Highlight |
| `--ui-viz-6` | `oklch(50.9% 0.037 256)` / `#576880` | `oklch(75.1% 0.049 257)` / `#9BB0CE` | Cash / Baseline Neutral |

---

## Layer 2: Art Direction, Ergonomics & Anti-Slop Guardrails

### 2.1 3-Second Rule Focal Hierarchy & Responsive Shell
- **3-Second Rule**: Every primary screen leads above the fold with (1) clear module context & account scope, (2) one dominant focal anchor (e.g., Portfolio Net Value + Price vs. FX decomposition on `/`, open positions ledger on `/holdings`, or chronological lot journal on `/ledger`), and (3) a single unmistakable Emerald primary CTA (`--ui-primary`).
- **Hybrid Navigation Shell**:
  - **Desktop (`>= 1024px`)**: Fixed `15rem` left navigation rail (`<nav aria-label="Primary navigation">`) with active `--ui-primary-tint` + `3px` emerald left indicator, plus top header containing global **Account Switcher**, **Privacy Mode (`***`) Toggle**, **Light/Dark Theme Toggle**, and **Data Freshness Status**.
  - **Mobile (`< 1024px`, verified at `390x844`)**: Compact top header + fixed bottom navigation bar (`padding-bottom: env(safe-area-inset-bottom)`) with `>= 44px` (`2.75rem`) touch targets and zero horizontal page overflow (`scrollWidth <= clientWidth`).
- **Privacy Mode Contract (`AC-09`)**: Toggling Privacy Mode replaces monetary text nodes in the DOM with `***` (and `aria-label="Hidden in privacy mode"`) while keeping `%` weights, `%` returns, and chart proportions completely visible.

### 2.2 Avoid Generic Slop (Mandatory Prohibitions)
1. **No Pure Black or Generic Slate/Royal-Blue Defaults**: Always use obsidian-tinted dark surfaces (`#080D17` / `#0E1626`) and alabaster-tinted light surfaces (`#F3F6FA` / `#FFFFFF`) with Emerald (`#34D399` / `#047857`) primary actions — never `#000000` or stock Tailwind `blue-600`.
2. **No Neon Glow Box-Shadows**: Rely on razor-crisp `1px` hairlines (`--ui-border` / `--ui-border-subtle`) and tonal surface separation (`--ui-bg` -> `--ui-surface` -> `--ui-surface-muted`).
3. **No Unstyled Stock Controls**: Every `<select>`, search box, checkbox, and date input uses `--ui-border`, custom inline SVG chevron, visible `3px` `:focus-visible` ring, `>= 2.75rem` height, and `>= 1rem` text.
4. **No Mismatched Skeletons**: Loading states (`aria-busy="true"`) match the exact KPI/chart/table row geometry of loaded views and freeze under `@media (prefers-reduced-motion: reduce)`.
5. **No Admin Portfolio Leakage**: The `/admin` console uses a distinct Governance badge and strictly omits all user portfolio/transaction panels (Privacy-by-Design boundary `AC-16`).

### 2.3 Tailwind v4 `@theme inline` Implementation Mapping (Wave 1 `S1`)

```css
@theme inline {
  --color-bg: var(--ui-bg);
  --color-surface: var(--ui-surface);
  --color-surface-muted: var(--ui-surface-muted);
  --color-border: var(--ui-border);
  --color-border-subtle: var(--ui-border-subtle);
  --color-text: var(--ui-text);
  --color-text-muted: var(--ui-text-muted);
  --color-primary: var(--ui-primary);
  --color-primary-hover: var(--ui-primary-hover);
  --color-primary-fg: var(--ui-primary-fg);
  --color-primary-tint: var(--ui-primary-tint);
  --color-success: var(--ui-success);
  --color-success-bg: var(--ui-success-bg);
  --color-warning: var(--ui-warning);
  --color-warning-bg: var(--ui-warning-bg);
  --color-danger: var(--ui-danger);
  --color-danger-bg: var(--ui-danger-bg);
  --color-focus-ring: var(--ui-focus-ring);
  --color-viz-1: var(--ui-viz-1);
  --color-viz-2: var(--ui-viz-2);
  --color-viz-3: var(--ui-viz-3);
  --color-viz-4: var(--ui-viz-4);
  --color-viz-5: var(--ui-viz-5);
  --color-viz-6: var(--ui-viz-6);
  --font-display: var(--ui-font-display);
  --font-sans: var(--ui-font-sans);
  --font-mono: var(--ui-font-mono);
  --radius-sm: var(--ui-radius-sm);
  --radius-md: var(--ui-radius-md);
  --radius-lg: var(--ui-radius-lg);
}
```
