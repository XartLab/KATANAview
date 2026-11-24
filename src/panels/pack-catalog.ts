// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { useMemo } from 'react'
import { usePackTools, type PackTool } from '../analysis/pack-tools'
import { catalogFor, type CatalogEntry, type CatalogItem, type MarketScope } from './catalog'

// 扩展包登记的分析工具并进「+ 新小部件」目录（#2058，决策记录 0055，0030 第 2 条）：跟内置工具同一种入口（kind 是 analysis，选中加一个设好工具的分析组件），
// 单列一组「扩展」，每项标出来源（内置包 / 哪个包的哪个版本）。过不了校验的工具不进目录，原因在设置 › 扩展里。
// 单独一个文件、不放在 catalog.ts：catalog 被工作区模型引入，浏览器测试在 Node 里直接加载它，不能依赖分析组件那一摊（#1333）。

const sourceLabel = (tool: PackTool): string =>
  tool.source.builtin
    ? i18n._({ id: 'panel.pack.builtin-source', message: '内置扩展 {pack}', values: { pack: tool.source.pack } })
    : i18n._({
        id: 'panel.pack.source',
        message: '扩展 {pack} {version}',
        values: { pack: tool.source.pack, version: tool.source.version ?? '' },
      })

export function packToolItem(tool: PackTool): CatalogItem {
  return {
    kind: 'analysis',
    title: () => tool.name,
    get name() {
      return tool.name
    },
    source: 'Extension',
    get reference() {
      return `${sourceLabel(tool)}${tool.description ? ` · ${tool.description}` : ''}`
    },
    tool: tool.key,
    pack: { id: tool.source.pack, version: tool.source.version, builtin: tool.source.builtin },
  }
}

/** 目录末尾加一组「扩展」；没有可用的扩展工具就原样返回。 */
export function withPackTools(entries: readonly CatalogEntry[], tools: readonly PackTool[]): CatalogEntry[] {
  const usable = tools.filter((tool) => tool.definition !== null)
  if (usable.length === 0) return [...entries]
  const title = () => i18n._({ id: 'panel.group.extensions.title', message: '扩展' })
  return [
    ...entries,
    {
      type: 'group',
      title,
      get name() {
        return title()
      },
      entries: usable.map((tool): CatalogEntry => ({ type: 'item', item: packToolItem(tool) })),
    },
  ]
}

/** 菜单用的目录：面板目录加扩展工具，再按工作区市场裁。扩展登记变了、语言切了都会重算。 */
export function usePackCatalog(market: MarketScope, base: readonly CatalogEntry[]): CatalogEntry[] {
  const tools = usePackTools()
  // 名字现读当前语言（getter），语言切了 tools 数组也换了（pack-tools 的缓存按语言），所以不用另放语言依赖。
  return useMemo(() => catalogFor(market, withPackTools(base, tools)), [market, base, tools])
}
