// 联动组（link-group）纯函数层：组间品种解析与广播逻辑，无 React/I/O 依赖（issue #7 验收要求可 vitest 覆盖）。
// 语义见仓根 CONTEXT.md「联动组 / 主组」：
//   - quote-bound 面板归属 A/B/C/D 四组之一，或独立（group: null）。
//   - 改组内任一面板的品种 = 改全组（同组其余面板跟着切换）。
//   - GO bar bare-symbol 与自选股点击永远只驱动 A 主组；独立面板与 B/C/D 不受影响。
//   - 独立面板的当前品种是它自己的事（钉在 PanelInstance.config.symbol 上，不进全局组表）。

import type { PanelInstance } from './panel-registry'

export type NonNullLinkGroup = 'A' | 'B' | 'C' | 'D'
export const LINK_GROUPS: readonly NonNullLinkGroup[] = ['A', 'B', 'C', 'D']

// 每组当前品种：随工作区持久化（Workspace.groupQuotes）。四组必须总是齐全（不是 Partial）——
// 简化下游读取（resolveInstanceSymbol 不必处理"组从未被赋值过"的分支）。
export type GroupQuoteMap = Record<NonNullLinkGroup, string>

/** 四组品种表的默认初值：新工作区/迁移旧档时，四组统一钉在同一个初始 symbol 上。 */
export function defaultGroupQuotes(initialSymbol: string): GroupQuoteMap {
  return { A: initialSymbol, B: initialSymbol, C: initialSymbol, D: initialSymbol }
}

/**
 * 解析一个面板实例当前应显示的 symbol：
 *   - group 非空（A/B/C/D）→ 取该组在 groupQuotes 里的值。
 *   - group 为 null（独立）→ 取该实例自己 config.symbol（首次渲染前可能未设置，用 fallback 兜底）。
 * 纯函数：不改变输入，只读。
 */
export function resolveInstanceSymbol(
  panel: Pick<PanelInstance, 'group' | 'config'>,
  groupQuotes: GroupQuoteMap,
  fallbackSymbol: string,
): string {
  if (panel.group === null) {
    const pinned = panel.config?.symbol
    return typeof pinned === 'string' && pinned ? pinned : fallbackSymbol
  }
  return groupQuotes[panel.group] ?? fallbackSymbol
}

/**
 * 改一个组的品种（组内广播）：返回新的四组表，只有目标组的值变化，其余三组原样保留（同引用值不变，
 * 只是整个 map 是新对象——Workspace 持久化层需要新引用才能触发保存/重渲染）。
 */
export function setGroupSymbol(groupQuotes: GroupQuoteMap, group: NonNullLinkGroup, symbol: string): GroupQuoteMap {
  if (groupQuotes[group] === symbol) return groupQuotes
  return { ...groupQuotes, [group]: symbol }
}

/**
 * GO bar bare-symbol 与自选股点击的路由目标：永远是 A 主组（CONTEXT.md"主组 A 组"定案）。
 * 独立封装成具名函数而非在调用点直接写 setGroupSymbol(map, 'A', sym)，让"入口只能改 A"这条
 * 产品规则在类型/调用点层面都读得出来，也方便后续如果要扩展"可配置主组"时只改这一处。
 */
export function routeGlobalEntrySymbol(groupQuotes: GroupQuoteMap, symbol: string): GroupQuoteMap {
  return setGroupSymbol(groupQuotes, 'A', symbol)
}

/**
 * 组循环顺序：A → B → C → D → 独立(null) → A ...（面板头部组色点点击换组用）。
 */
const GROUP_CYCLE: readonly (NonNullLinkGroup | null)[] = ['A', 'B', 'C', 'D', null]

export function cycleGroup(current: NonNullLinkGroup | null): NonNullLinkGroup | null {
  const idx = GROUP_CYCLE.indexOf(current)
  return GROUP_CYCLE[(idx + 1) % GROUP_CYCLE.length]
}

/**
 * 面板实例改组：group 变化本身不改变任何品种表——面板改组后立刻按新组解析 symbol
 * （新组早已有自己的品种，或者新独立面板此刻还没有 config.symbol，交给 resolveInstanceSymbol 兜底）。
 * 惟一需要显式处理的是"从组切到独立"那一刻：把面板即将失去的组品种顺手写进它自己的 config.symbol，
 * 保证观感连续（面板显示的品种不会因为改组这一下突然跳变成别的东西）。
 */
export function changeInstanceGroup<T extends Pick<PanelInstance, 'group' | 'config'>>(
  panel: T,
  nextGroup: NonNullLinkGroup | null,
  groupQuotes: GroupQuoteMap,
): T {
  if (panel.group === nextGroup) return panel
  if (nextGroup === null) {
    const currentSymbol = panel.group !== null ? groupQuotes[panel.group] : panel.config?.symbol
    return { ...panel, group: nextGroup, config: { ...panel.config, symbol: currentSymbol } }
  }
  return { ...panel, group: nextGroup }
}

/**
 * 独立面板换品种：只写自己的 config.symbol，不碰任何组表——这就是"独立"的全部含义。
 * 对 group 非 null 的面板调用是调用方逻辑错误（正常路径下 UI 不会对组内面板走这条函数），
 * 这里仍保守地原样返回，不抛错、不产生副作用。
 */
export function pinIndependentSymbol<T extends Pick<PanelInstance, 'group' | 'config'>>(
  panel: T,
  symbol: string,
): T {
  if (panel.group !== null) return panel
  return { ...panel, config: { ...panel.config, symbol } }
}
