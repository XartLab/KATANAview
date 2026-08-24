# KATANA Rejected TradingView Theme Tokens

## Palette Evidence

Source: `palette-evidence.json`, `current-verification.json`, and current dashboard/menu/lab captures.

## Semantic Roles

The implementation defines a valid neutral ladder but applies it at the wrong granularity: `#171717/#1d1d1d/#242424/#2e2e2e` are promoted into broad permanent slabs and selected fills. System-wide monospace, card gutters, rounded metric mosaics, and multiple full-width shell bands remain unchanged.

## Palette Relationships

- Current dashboard base coverage is roughly 45.5%; broad pane coverage roughly 34%.
- Current Lab pane/slab coverage exceeds the base field.
- Reference base coverage is roughly 77.6%; hover and active fills are sparse.
- The defect is relationship and consumption, not only the individual color values.

## Target-Project Token Mapping

| Token | Current value | Current misuse |
|---|---:|---|
| `--md-sys-color-background` | `#0f0f0f` | Base does not dominate enough area |
| `--md-sys-color-surface-container-low` | `#171717` | Broad permanent panel slab |
| `--md-sys-color-surface-container` | `#1d1d1d` | Repeated header/card fill |
| `--md-sys-color-surface-container-high` | `#242424` | Nested container fill |
| `--md-sys-color-on-surface-variant` | `#8c8c8c` | Correct secondary tier; too small in many CJK contexts |
| `--tv-color-disabled` | `#636363` | Correct disabled tier; requires non-color disabled semantics |
| `--md-sys-color-outline` | `#4a4a4a` | Correct strong divider; overused as generic boundary |
| `--md-sys-color-primary-container` | `#2e2e2e` | Overgeneralized selected/action fill |
| `--md-sys-color-on-surface` | `#dbdbdb` | Correct value, overused as accent/fill inverse |
| `--term-up` | `#22ab94` | Correct semantic role |
| `--term-down` | `#f23645` | Correct semantic role |

## Remaining Design Tokens

Required redesign: surface coverage, shell geometry, typography families/scales, tab/menu semantics, state layers, panel seams, radii, motion, data-series ownership, and CJK copy. This baseline must not be treated as an approved palette foundation for implementation.
