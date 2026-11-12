// SPDX-License-Identifier: AGPL-3.0-only
// 子菜单相对触发行的位置，所有级联菜单共用一组数，免得各处各写各的。
// alignOffset：菜单的内边（--pop-pad，Console 6px、Graphite 8px，ui.css 的 .k-pop）加 1px 细边，往上提这么多，子菜单的第一行就和触发它的那一行齐平，
//   鼠标横着移过去正好落在第一项上（macOS 与 TradingView 的级联菜单都是这样对的，2026-11-11 在 TradingView 图表页右键菜单上看的，没量像素，待核对）。
// sideOffset：偏移是从触发行的右边算的，行右边到菜单外沿还有内边加细边那么宽（同上），再加 4px 的缝：两层之间留一条看得见的缝，分得出是两层；
//   斜着移向子菜单时不会跑丢，靠的是 Base UI 自带的安全区（Menu.SubmenuTrigger）。
// 两个数在定位时按当前主题读 --pop-pad 现算（#1804：默认主题换成 Graphite 后写死的 6px 让子菜单低了 2px）。

/** 菜单的细边宽度（ui.css 的 .k-pop）。 */
const POP_BORDER = 1
/** 子菜单与父菜单之间的缝。 */
const SUBMENU_GAP = 4
/** 读不到 --pop-pad 时（测试环境没有样式表）按 Console 的内边算。 */
const FALLBACK_PAD = 6

/** 菜单内边加细边：触发行到菜单外沿的距离。 */
function popInset(): number {
  const pad = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--pop-pad'))
  return (Number.isFinite(pad) ? pad : FALLBACK_PAD) + POP_BORDER
}

export const SUBMENU_POSITION = {
  side: 'right',
  align: 'start',
  sideOffset: () => popInset() + SUBMENU_GAP,
  alignOffset: () => -popInset(),
} as const
