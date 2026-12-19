// SPDX-License-Identifier: AGPL-3.0-only
// 顶栏菜单（#2784，TSP T04）：工作区固定到顶栏的面板（「顶栏钉住目录项」，workspace.pinned，最多 6 个）之上，再加一层所有工作区共用的个人设置：
// 排序、显示 / 隐藏、每项的数字徽标（关 / 显示 / 静音）。这里只有纯函数：给定目录（固定的面板，按固定的先后）与设置 → 显示顺序。
// 金样例在 top-menu.golden.json（top-menu.test.ts 逐条核对）。
// 照 TSP 的菜单设置（shy3130/tick-stock-panel，MIT，读自 ef7a9c9c6f3cd50211cf0760cc628715145939b5 的 frontend/src/pages/settings/MenuSettings.tsx
// 与 MenuSettings.test.tsx）：拖动或键盘排序、显示 / 隐藏、监控页的数字提示开关。不照它的：TSP 的分类分组与「保存布局」按钮不要（顶栏最多 6 项，
// 分组没有意义；改了就生效，同设置窗别的页）；TSP 只有监控一项能开数字，这里每个有计数源的项都能开，且能静音。

/** 徽标：关、显示（醒目色）、静音（数字照写，用不抢眼的颜色，读屏不播报）。 */
export type BadgeMode = 'off' | 'on' | 'muted'

export type TopMenuPrefs = {
  /** 用户排过的顺序（面板种类）。不在里面的项排在后面，按固定的先后。 */
  readonly order: readonly string[]
  /** 隐藏的项：还固定着（占着 6 个名额），只是不在顶栏显示。 */
  readonly hidden: readonly string[]
  /** 开了徽标的项；没写的是关。 */
  readonly badges: Readonly<Record<string, 'on' | 'muted'>>
}

export const EMPTY_TOP_MENU: TopMenuPrefs = { order: [], hidden: [], badges: {} }

/** 设置里最多记多少项：目录有一百多种面板，记 200 个够用，免得坏数据把存档撑大。 */
const MAX_ENTRIES = 200
/** 面板种类的写法（同目录的 kind：字母、数字、短横线、下划线、点）。 */
const KIND = /^[\w.-]{1,64}$/

const kinds = (value: unknown): string[] =>
  Array.isArray(value)
    ? [...new Set(value.filter((item): item is string => typeof item === 'string' && KIND.test(item)))].slice(
        0,
        MAX_ENTRIES,
      )
    : []

/** 从存档读设置：认不得的项丢掉，形状不对当没有（不保留兼容层）。 */
export function decodeTopMenu(value: unknown): TopMenuPrefs {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return EMPTY_TOP_MENU
  const record = value as Record<string, unknown>
  const badges: Record<string, 'on' | 'muted'> = {}
  if (typeof record.badges === 'object' && record.badges !== null && !Array.isArray(record.badges))
    for (const [kind, mode] of Object.entries(record.badges).slice(0, MAX_ENTRIES))
      if (KIND.test(kind) && (mode === 'on' || mode === 'muted')) badges[kind] = mode
  return { order: kinds(record.order), hidden: kinds(record.hidden), badges }
}

export type TopMenuRow = { kind: string; hidden: boolean; badge: BadgeMode }

/**
 * 设置页的行（含隐藏的），按显示顺序：排过的按 order 的先后，没排过的接在后面、按固定的先后。
 * 目录里没有的项（排过、后来取消固定了）不出现，它的位置留在 order 里，重新固定时回到原位。
 */
export function topMenuRows(pinned: readonly string[], prefs: TopMenuPrefs): TopMenuRow[] {
  const present = new Set(pinned)
  const ordered = prefs.order.filter((kind) => present.has(kind))
  const rest = pinned.filter((kind, index) => !ordered.includes(kind) && pinned.indexOf(kind) === index)
  const hidden = new Set(prefs.hidden)
  return [...ordered, ...rest].map((kind) => ({
    kind,
    hidden: hidden.has(kind),
    badge: prefs.badges[kind] ?? 'off',
  }))
}

/** 顶栏上画哪些、按什么顺序：设置页的行去掉隐藏的。 */
export function visibleTopMenu(pinned: readonly string[], prefs: TopMenuPrefs): TopMenuRow[] {
  return topMenuRows(pinned, prefs).filter((row) => !row.hidden)
}

/**
 * 排成 next 这个顺序（拖动或键盘排序之后的全部行）：order 换成 next，原来排过、现在没固定的项按原来的位置插回去，
 * 重新固定时还在它原来的邻居旁边。
 */
export function reorderTopMenu(prefs: TopMenuPrefs, next: readonly string[]): TopMenuPrefs {
  const shown = new Set(next)
  const order: string[] = []
  let cursor = 0
  for (const kind of prefs.order) {
    if (shown.has(kind)) {
      // 排过的、现在还在的位置，依次由 next 的项占住。
      if (cursor < next.length) order.push(next[cursor++])
    } else order.push(kind)
  }
  order.push(...next.slice(cursor))
  return { ...prefs, order: [...new Set(order)].slice(0, MAX_ENTRIES) }
}

export function setTopMenuHidden(prefs: TopMenuPrefs, kind: string, hidden: boolean): TopMenuPrefs {
  const rest = prefs.hidden.filter((item) => item !== kind)
  return { ...prefs, hidden: hidden ? [...rest, kind] : rest }
}

export function setTopMenuBadge(prefs: TopMenuPrefs, kind: string, mode: BadgeMode): TopMenuPrefs {
  const { [kind]: _previous, ...rest } = prefs.badges
  return { ...prefs, badges: mode === 'off' ? rest : { ...rest, [kind]: mode } }
}

/** 徽标最多写到 99，再多写「99+」（TSP 与常见的系统托盘都这样，两位数宽度顶栏放得下）。 */
export const BADGE_MAX = 99

/** 徽标上写什么：取不到（null）或是 0 不画；超过上限写「99+」。 */
export function badgeText(count: number | null): string | null {
  if (count === null || !Number.isFinite(count) || count <= 0) return null
  return count > BADGE_MAX ? `${BADGE_MAX}+` : String(Math.floor(count))
}
