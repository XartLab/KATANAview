# TradingView Dark Reference Tokens

## Palette Evidence

Source: `palette-evidence.json`, `dom-state-measurement.json`, and `reference-1440x1000.webp`.

## Semantic Roles

- Base `#0f0f0f`: dominant continuous operating field.
- Popup `#1f1f1f`: transient dialog/menu plane.
- Hover `#2e2e2e`: pseudo-element state layer only.
- Strong hover `#3d3d3d`: expanded or stronger transient state.
- Selected: transparent; foreground `#dbdbdb`; local icon/indicator/pressed semantics.
- Text: `#dbdbdb` primary, `#8c8c8c` secondary, `#636363` disabled.
- Divider: `#2e2e2e` ordinary, `#4a4a4a` strong.
- Market: `#22ab94` positive, `#f23645` negative.

## Palette Relationships

The base owns 70–90% of the viewport. Popup and hover tones are bounded and temporary. Saturated colors are data/event semantics. No chrome accent is allowed to become a broad fill.

## Target-Project Token Mapping

| Token | Value |
|---|---:|
| `--tv-base` | `#0f0f0f` |
| `--tv-popup` | `#1f1f1f` |
| `--tv-state-hover` | `#2e2e2e` |
| `--tv-state-hover-strong` | `#3d3d3d` |
| `--tv-text-primary` | `#dbdbdb` |
| `--tv-text-secondary` | `#8c8c8c` |
| `--tv-text-disabled` | `#636363` |
| `--tv-divider-strong` | `#4a4a4a` |
| `--tv-positive` | `#22ab94` |
| `--tv-negative` | `#f23645` |

## Remaining Design Tokens

System sans UI typography, 40/24/24/28px shell bands, zero visual grid gutter with 1px seams, 0–4px docked radii, and state-layer behavior are specified at change level; no reference asset or dependency is adopted.
