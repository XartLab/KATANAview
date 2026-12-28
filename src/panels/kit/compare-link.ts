// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelInstance } from './types'

// 多股对比（复盘吧 Z97，#3005）：同一页里几只不同股票各一对日 K + 分时，跨品种同步十字线时刻、缩放时间窗与交易日，品种各看各的。
// 谁在这一套里由面板自己的设置 compareLink 说（图表的「多股对比成员」，设置页里不列），所以跟着面板走：拖到别处、存成我的模板、导出再导入都还在。
// 不另开一种联动组：联动组是按品种联的（同组看同一个品种，KatanaUI 的 LinkGroup 只有 A–D 四组），多股对比要的恰好是「时间联、品种不联」。
// 宿主（workspace/compare/compare-peers.ts）按它算同页的成员；图表（use-group-sync.ts、use-trade-day-pick.ts）按它决定收发。

/** 面板设置里的键：true 是这一页多股对比的成员。 */
export const COMPARE_LINK = 'compareLink'

/** 这个面板是不是多股对比的成员。只看存下的覆盖项：默认是 false，不存。 */
export const isCompareMember = (widget: Pick<PanelInstance, 'config'>): boolean =>
  widget.config.settings[COMPARE_LINK] === true

/**
 * 同一只股票的那一对图（日 K + 分时）共用的标记：换其中一张的品种，另一张跟着换。前四对另有联动组 A–D 的圆点，
 * 联动组只有四个字母，第五对起靠它（#3005「每只各自一个品种联动组」）。
 */
export const COMPARE_PAIR = 'comparePair'
export const isComparePairId = (value: string) => /^p[0-9a-f]{8}$/.test(value)

/** 这个面板属于哪一对；不是多股对比成员、或没有标记是 null。 */
export const comparePairOf = (widget: Pick<PanelInstance, 'config'>): string | null => {
  const pair = widget.config.settings[COMPARE_PAIR]
  return isCompareMember(widget) && typeof pair === 'string' && isComparePairId(pair) ? pair : null
}

/** 拆开成对：去掉面板上的标记。 */
export const withoutComparePair = <T extends Pick<PanelInstance, 'config'>>(widget: T): T => {
  const settings = { ...widget.config.settings }
  delete settings[COMPARE_PAIR]
  return { ...widget, config: { ...widget.config, settings } }
}

/**
 * 最多几只：复盘吧多股联动最多 10 只同屏（对齐表 Z97）。每只两张图，10 只是 20 格，工作区的格子上限 MAX_PANES 因此是 20。
 * 放在这里是因为面板（自选、选股的菜单）要写「只取前 10 只」，宿主（workspace/compare/compare-layout.ts）按它截。
 */
export const MAX_COMPARE = 10
