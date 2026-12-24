# Academic Performance Design Reference

## Source of visual direction

The uploaded `code.html` is the visual and interaction reference for the Abu Dujana academic-performance project. It defines the intended visual language and responsive composition; it is not a source of school data, permissions, or working backend logic.

## School identity

Use the school's official identity consistently in the application shell, printed certificates, and generated reports:

- سلطنة عمان
- وزارة التعليم
- مدرسة أبو دجانة الأنصاري للبنين (9–12)

Keep the Arabic text RTL. Keep grade notation isolated with `bdi dir="ltr"` where it appears in mixed-direction HTML.

## Visual system

- Deep navy for the application shell, headings, and strong surfaces.
- Emerald for active navigation, primary actions, success states, and academic progress.
- Muted gold for emphasis, awards, certificates, and secondary highlights.
- Soft green-grey page background, white/near-white cards, restrained borders, and subtle shadows.
- Arabic-first typography using Tajawal / IBM Plex Sans Arabic with reliable system fallbacks.
- RTL navigation, compact status indicators, consistent card spacing, clear KPI hierarchy, readable charts, and structured tables.

Core tokens should remain aligned with the reference: navy `#102B40`, deep navy `#0B1F2E`, emerald `#0D6B57`, and gold `#C49A4A`.

## Responsive behaviour

- Desktop: full navigation sidebar, sticky top bar, spacious cards and multi-column analytics.
- Tablet and phone: right-to-left off-canvas navigation with a backdrop, scrollable navigation, compact top bar, and single-column forms/analytics where needed.
- Narrow phones: no page-level horizontal overflow; controls remain visible and usable; long tables scroll inside their own containers rather than stretching the page.
- Short landscape screens: the drawer remains independently scrollable and does not cover the page with a locked, unusable navigation panel.
- Honour reduced-motion preferences and visible keyboard focus.

## Non-negotiable data and behaviour boundary

Only borrow the reference's visual language and page composition. Do not copy its sample students, demo statistics, simulated import worker, demo role switching, fake notifications, or placeholder approval behaviour. Production content must come from the Abu Dujana database and the authenticated academic API. General-Admin-only management and the existing read scopes remain authoritative.

## Regression checks

The Playwright browser suite covers desktop, tablet, phone, narrow phone widths, short landscape layout, drawer open/close behaviour, internal table scrolling, and the official school identity in generated Word reports.
