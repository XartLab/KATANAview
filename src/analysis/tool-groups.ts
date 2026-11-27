// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'

// 工具选择器里的分组与搜索（#2271 第 3 条）：内置分析工具 40 多项平铺一列，通用的、A 股的、海外的混在一起。
// 按「通用 / A 股 / 海外」分组加搜索框（TradingView 指标窗、OpenBB 的组件库都是「分类 + 搜索」）；当前品种或工作区是 A 股时 A 股组排前。
// 分组跟面板目录（panels/catalog.ts）的一致：A 股的工具编号都以 cn- 开头（目录里是 cnTool，只在 A 股与跨市场工作区出现），其余是通用的。
// 海外这一组是 A 股语境里看外盘的两项（隔夜外盘、全球指数）；期货涨幅、期指持仓看的是国内期货（中金所、四大交易所主连），算 A 股组。

export type ToolGroup = 'general' | 'cn' | 'overseas'
export type ToolMarket = 'cn' | 'general'

/** 看外盘的工具编号（数据来自腾讯、新浪的境外行情）。 */
const OVERSEAS: ReadonlySet<string> = new Set(['cn-overseas', 'cn-global-indices'])

export function toolGroup(id: string): ToolGroup {
  if (OVERSEAS.has(id)) return 'overseas'
  return id.startsWith('cn-') ? 'cn' : 'general'
}

export const toolGroupName = (group: ToolGroup): string =>
  group === 'cn' ? t`A 股` : group === 'overseas' ? t`海外` : t`通用`

export type ToolSection<T> = { group: ToolGroup; name: string; items: T[] }

/** 组的次序：A 股语境里 A 股组在最前，其余通用在前；海外都在最后。 */
const ORDER: Record<ToolMarket, readonly ToolGroup[]> = {
  cn: ['cn', 'general', 'overseas'],
  general: ['general', 'cn', 'overseas'],
}

/**
 * 工具排成一组一段。query 不空：名字、工具编号（英文，界面是中文时敲英文也搜得到）或组名含关键字（不分大小写）就留，组名命中留整组；
 * 没有项的组不出现。组内保持传进来的次序。
 * 拼音首字母这次没做：前端没有汉字转拼音的数据，品种搜索的拼音是服务端随品种目录给的。
 */
export function toolSections<T extends { id: string; name: string }>(
  tools: readonly T[],
  options: { market: ToolMarket; query: string },
): ToolSection<T>[] {
  const needle = options.query.trim().toLowerCase()
  const hit = (text: string) => text.toLowerCase().includes(needle)
  return ORDER[options.market].flatMap((group) => {
    const name = toolGroupName(group)
    const own = tools.filter((tool) => toolGroup(tool.id) === group)
    const items = !needle || hit(name) ? own : own.filter((tool) => hit(tool.name) || hit(tool.id))
    return items.length > 0 ? [{ group, name, items }] : []
  })
}
