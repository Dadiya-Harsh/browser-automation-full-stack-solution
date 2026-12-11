# Design tokens

Extracted from `tokens-dashboard.html` and `tokens-extension.html`. Those HTML files are the source; if they change, update this file.

Note: the dashboard and extension use **different accent colours**. Decide whether the extension should share the dashboard palette before building `ext-shell`.

## Dashboard

Light values are on `:root`, dark values on `.dark`. Build the light theme first (see `README.md`).

### Colours: surfaces and borders

| Token | Light | Dark |
|---|---|---|
| `--bg` | `#FAFAFA` | `#09090B` |
| `--panel` | `#FFFFFF` | `#111113` |
| `--sub` | `#F4F4F5` | `#1C1C1F` |
| `--bd` (border) | `#E4E4E7` | `#27272A` |
| `--bd2` (strong border) | `#D4D4D8` | `#3F3F46` |

### Colours: text

| Token | Light | Dark |
|---|---|---|
| `--fg` | `#18181B` | `#FAFAFA` |
| `--fg2` (muted) | `#52525B` | `#A1A1AA` |
| `--fg3` (subtle) | `#71717A` | `#8E8E96` |

### Colours: accent (same in both themes unless noted)

| Token | Light | Dark |
|---|---|---|
| `--acc` | `#2563EB` | `#2563EB` |
| `--accT` (text) | `#1D4ED8` | `#60A5FA` |
| `--accS` (soft bg) | `#EFF6FF` | `rgb(59 130 246 / .14)` |

### Colours: status (text / soft bg / border)

| Status | Light | Dark |
|---|---|---|
| ok | `#15803D` / `#F0FDF4` / `#BBF7D0` | `#4ADE80` / `rgb(34 197 94 / .12)` / `rgb(34 197 94 / .3)` |
| error | `#B91C1C` / `#FEF2F2` / `#FECACA` | `#F87171` / `rgb(239 68 68 / .12)` / `rgb(239 68 68 / .32)` |
| paused / warn | `#B45309` / `#FFFBEB` / `#FDE68A` | `#FBBF24` / `rgb(245 158 11 / .12)` / `rgb(245 158 11 / .35)` |
| healed | `#6D28D9` / `#F5F3FF` / `#DDD6FE` | `#A78BFA` / `rgb(139 92 246 / .14)` / `rgb(139 92 246 / .35)` |

### Typography

- Families: `Inter` (UI), `JetBrains Mono` (selectors, IDs, code). Fallback: `system-ui, sans-serif` / `monospace`.
- Sizes in use: 12, 13, 14, 16, 20, 24, 28 px.
- Line heights seen: 20 px (body 14 px), 36 px (28 px heading).
- Weights: 400, 500, 600.

### Radii (Tailwind config)

| Name | Value |
|---|---|
| `sm` | 4 px |
| `DEFAULT` | 6 px |
| `md` | 8 px |
| `lg` | 12 px (cards and panels) |

### Spacing and shadow

- Gaps and padding in use: 6, 8, 10, 12, 16, 18, 28, 56 px. These are observed values, not a declared scale.
- Shadow in use: `0 1px 4px rgba(0,0,0,0.08)`. A `0.12` alpha version also appears; which theme uses it is not confirmed.

---

## Extension

The extension's two themes are the classes `.t-light` and `.t-dark`.

### Colours

| Token | Light (`.t-light`) | Dark (`.t-dark`) |
|---|---|---|
| `--bg` | `#fff` | `#0a0a0a` |
| `--bg2` | `#fafafa` | `#111` |
| `--bg3` | `#f4f4f5` | `#1b1b1b` |
| `--bd` | `#e5e5e5` | `#262626` |
| `--bd2` | `#d4d4d4` | `#353535` |
| `--fg` | `#171717` | `#ededed` |
| `--mut` (muted text) | `#6b6b6b` | `#a1a1a1` |
| `--chrome` | `#f1f3f4` | not defined in the dark block |

Accent and status:

| Token | Light | Dark |
|---|---|---|
| `--ac` (accent) | `#5b5bd6` | `#5b5bd6` |
| `--acfg` (accent text) | `#4646c0` | `#aaa9f7` |
| `--acbg` (accent bg) | `#efeffd` | `rgba(91,91,214,.18)` |
| `--ok` / `--okbg` | `#15803d` / `#ecfaf1` | `#4ade80` / `rgba(74,222,128,.1)` |
| `--err` / `--errbg` | `#c0262d` / `#fdf0f0` | `#f87171` / `rgba(248,113,113,.1)` |
| `--warn` / `--warnbg` / `--warnbd` | `#a85a06` / `#fff7e8` / `#f2c46b` | `#fbbf24` / `rgba(251,191,36,.07)` / `rgba(251,191,36,.4)` |

### Typography

- Families: `Inter` (UI), `JetBrains Mono` (`.mono` cells).
- Sizes in use: 11, 12, 13, 14, 15, 18 px. Most text is 12 px; table headers and `.mono` cells are 11 px.
- Weights: 400, 500, 600.

### Radii

- Mostly 4 px. Also 6, 8, and 10 px.

### Spacing and shadow

- Gaps in use: 6, 8, 12, 32 px. Padding in use: 6, 8, 10, 28, 40 px. Observed values, not a declared scale.
- Shadow in use: `0 1px 4px rgba(0,0,0,0.08)`. The `0.12` alpha version also appears, theme unconfirmed.
