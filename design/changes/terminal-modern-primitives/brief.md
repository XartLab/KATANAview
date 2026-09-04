# Terminal Modern Primitives

## Intent

将现有终端的面板头部、标签页、状态徽章和操作菜单内化为 KATANAview 自有组件原语，使用无样式组件库提供行为基础，但不暴露第三方视觉语言。

## Product boundary

- KATANAview CSS tokens own color, density, geometry, typography, focus, LIVE/FIXTURE/ERROR/LOCKED states.
- Base UI owns only primitive interaction behavior where adopted: popup lifecycle, focus containment, dismissal, and composition.
- TanStack remains the data-table layer.
- Chart/orderflow renderers remain project-owned.
- No full UI-kit migration and no visual redesign of market data semantics.

## First slice

- Panel container tab bar.
- Active/inactive tab states.
- Panel add/menu controls.
- Group/source/status indicators.
- Keyboard-visible focus and mobile touch target sizing.

## Acceptance

- Third-party defaults are not visible in the rendered surface.
- Header hierarchy is readable at desktop and 390px mobile widths.
- LIVE, FIXTURE, ERROR, LOCKED remain textual and distinguishable without color alone.
- Menu and tab interactions preserve current workspace transitions.
- Existing tests remain green and browser evidence covers default, hover/focus, menu-open, and mobile states.
