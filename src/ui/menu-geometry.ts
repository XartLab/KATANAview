// SPDX-License-Identifier: AGPL-3.0-only
// 子菜单相对触发行的位置，所有级联菜单共用一组数，免得各处各写各的。
// alignOffset -7：菜单的内边 6px 加 1px 细边（ui.css 的 .k-pop），往上提这么多，子菜单的第一行就和触发它的那一行齐平，
//   鼠标横着移过去正好落在第一项上（macOS 与 TradingView 的级联菜单都是这样对的，2026-11-11 在 TradingView 图表页右键菜单上看的，没量像素，待核对）。
// sideOffset 11：偏移是从触发行的右边算的，行右边到菜单外沿还有 7px（同上），再加 4px 的缝：两层之间留一条看得见的缝，分得出是两层；
//   斜着移向子菜单时不会跑丢，靠的是 Base UI 自带的安全区（Menu.SubmenuTrigger）。
export const SUBMENU_POSITION = { side: 'right', align: 'start', sideOffset: 11, alignOffset: -7 } as const
