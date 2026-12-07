// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { useMemo } from 'react'
import { usePackTools, type PackTool } from '../analysis/pack-tools'
import { pageKey, type UserPage } from '../analysis/user-page'
import type { CatalogEntry, CatalogItem } from './catalog'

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

/**
 * 自建分析页（#2783）：启用的那几张单列一组「自建页面」，跟扩展工具同一种入口（kind 是 analysis，tool 是 page:<id>）；停用的不进目录。
 */
export function withUserPages(entries: readonly CatalogEntry[], pages: readonly UserPage[]): CatalogEntry[] {
  const usable = pages.filter((page) => page.enabled)
  if (usable.length === 0) return [...entries]
  const title = () => i18n._({ id: 'panel.group.user-pages.title', message: '自建页面' })
  const reference = () => i18n._({ id: 'panel.user-page.source', message: '设置 › 自建页面里拼的分析页' })
  return [
    ...entries,
    {
      type: 'group',
      title,
      get name() {
        return title()
      },
      entries: usable.map((page): CatalogEntry => ({
        type: 'item',
        item: {
          kind: 'analysis',
          title: () => page.definition.name,
          name: page.definition.name,
          source: 'KATANA',
          get reference() {
            return reference()
          },
          tool: pageKey(page.id),
        },
      })),
    },
  ]
}

/**
 * 菜单用的目录：面板目录加扩展工具，再加启用的自建分析页。扩展登记变了、语言切了都会重算。
 * 不再按工作区市场裁（#2348）：不适用当前市场的项照样列出来，由 CatalogItems 置灰并写原因。
 */
export function usePackCatalog(base: readonly CatalogEntry[], pages: readonly UserPage[] = []): CatalogEntry[] {
  const tools = usePackTools()
  // 名字现读当前语言（getter），语言切了 tools 数组也换了（pack-tools 的缓存按语言），所以不用另放语言依赖。
  return useMemo(() => withUserPages(withPackTools(base, tools), pages), [base, tools, pages])
}
