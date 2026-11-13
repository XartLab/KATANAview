// SPDX-License-Identifier: AGPL-3.0-only
// 二级菜单的位置与悬停（#1832）。全应用的二级菜单（手写的与 MenuEntries 数据驱动的）共用这两组常量，不各处散写。

/**
 * 二级菜单的 Positioner：开在父项右边、第一项与父项同一行。
 * sideOffset 2 与顶层菜单一致；alignOffset -7 = `.k-pop` 的 6px 内边 + 1px 边，把二级菜单往上抬这么多，两个第一项才对齐。
 */
export const SUBMENU_POSITIONER = { side: 'right', align: 'start', sideOffset: 2, alignOffset: -7 } as const

/**
 * 二级触发器的悬停：悬停 100ms 开、离开立刻收，斜着移向子菜单靠 Base UI 自带的安全三角不误收。
 * 数字是 Base UI 1.9.0 的默认值，出处：node_modules/@base-ui/react/menu/submenu-trigger/MenuSubmenuTrigger.d.ts 里 delay / closeDelay 的 @default，2026-11-13 读。
 * 画线栏 GroupButton 的 delay 250 是顶层菜单的悬停，不是这个。
 */
export const SUBMENU_TRIGGER = { openOnHover: true, delay: 100, closeDelay: 0 } as const
