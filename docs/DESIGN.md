# Design Direction — String Art Studio

Recorded 2026-06-12 (user-supplied brief, verbatim below). This supersedes the
earlier neo-brutalist direction. All future UI work must follow this document.

## Brief (verbatim)

> Design a browser-based creative tool for string art generation. The interface
> should feel like a premium desktop application crafted by experienced product
> designers, not an AI-generated mockup. Emphasize clarity, craftsmanship, and focus.
>
> **Visual direction:**
> - Inspired by professional creative software rather than social media apps.
> - Minimal, elegant, and highly functional.
> - Strong visual hierarchy with generous spacing and precise alignment.
> - Every component should feel intentional and refined.
> - Avoid excessive gradients, glassmorphism, glowing effects, neon colors,
>   floating cards, or trendy AI-generated aesthetics.
> - Avoid the typical "startup SaaS dashboard" appearance.
>
> **Typography:**
> - Clean modern sans-serif typography.
> - Excellent readability.
> - Subtle weight variations instead of heavy borders.
> - Comfortable spacing and rhythm throughout the interface.
>
> **Color system:**
> - Fully supports both light and dark modes.
> - Light mode: warm whites, subtle grays, natural shadows, slightly off-white surfaces.
> - Dark mode: deep charcoal backgrounds instead of pure black, muted contrast,
>   comfortable for long creative sessions.
> - Accent colors should be restrained and purposeful.
> - Colors should feel inspired by high-end design tools and industrial design products.
>
> **Layout:**
> - Spacious, balanced, and distraction-free.
> - Panels should feel integrated into a cohesive workspace rather than separate
>   floating widgets.
> - Clear separation between workspace, controls, and information areas.
> - Consistent sizing and alignment rules throughout.
>
> **Interactions:**
> - Smooth, subtle animations.
> - Instant feedback without visual noise.
> - Refined hover states and transitions.
> - Professional desktop-application behavior rather than mobile-first behavior.
>
> **Materials:**
> - Soft shadows.
> - Thin separators.
> - Layered depth through spacing and contrast rather than effects.
> - Premium tactile feel.
>
> **Overall impression:** The product should feel like a real tool used by
> artists, makers, engineers, and designers. It should communicate precision,
> creativity, and trustworthiness. The design should appear handcrafted, mature,
> and production-ready, similar to software that has evolved through years of
> user feedback rather than a freshly generated concept.

## Implementation tokens (css/style.css)

| Token | Light | Dark (deep charcoal, never pure black) |
|---|---|---|
| `--bg` workspace | `#ece9e3` warm canvas | `#202023` |
| `--surface` panels | `#f6f4ef` off-white | `#29292d` |
| `--field` inputs | `#fcfbf8` | `#313136` |
| `--text` | `#2b2823` warm near-black | `#e7e5e0` |
| `--muted` | `#8a847a` | `#97928a` |
| `--hairline` separators | `rgba(43,40,35,.12)` | `rgba(231,229,224,.10)` |
| `--accent` | `#3a6ea5` steel blue (calm, design-tool, restrained — terracotta rejected by user 2026-06-12) | `#6b9bd2` (lifted for contrast) |
| Shadows | natural, soft, low-alpha | even softer, mostly contrast does the work |
| Radius | 6 px controls, 10 px figures/panels | same |

Rules of thumb derived from the brief:

- **Hierarchy by weight and spacing, not borders**: section headers are 11 px
  semibold uppercase muted; values are tabular monospace; separators are 1 px
  hairlines only.
- **Theme switching**: follows the system by default, manual auto/dark/light
  override persists (`stringart.theme.v1`). The simulated artwork canvas keeps
  its physical board color in both themes.
- **Motion**: 120 ms ease on color/border/shadow; no movement-based animation
  on hover; the toast slides once.
- **Tooltips**: instant custom bubble on *names only* (never on sliders or
  fields where they'd interfere with adjustment), inverse-surface colors.
- **Accent discipline**: the steel blue appears only where meaning exists —
  primary action, stale/attention states, current-pin markers, warnings.
- **No native form chrome for menus**: `<select>` elements are enhanced by
  `ui/dropdown.js` (custom trigger + styled menu) — OS dropdown panels ignore
  the theme, look dated, and can render unreadable option text.
- **Panel sizing**: the sidebar is user-resizable (drag the seam, 220–520 px,
  persisted via `stringart.sidebar.v1`).
