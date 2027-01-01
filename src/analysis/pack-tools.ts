// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { useSyncExternalStore } from 'react'
import { packsStore, type PackEntry, type PacksState } from '../connections/service/packs'
import { catalogs, i18n } from '../i18n/i18n'
import { packPrefix } from '../i18n/catalogs'
import type { Problem } from '../i18n/problem'
import { checkDefinition, type AnalysisDefinition } from './definition'

// 扩展包登记的分析工具（#2058，决策记录 0055）：服务只查了外壳形状（packs/categories/tools.ts），这里把每一份过一遍 checkDefinition，
// 过不了的带原因标出来、不进目录；过了的把定义里 `pack.<包 id>.` 开头的字符串换成当前语言的文案（包自己的 .po，登记进语言目录的扩展包层）。
// 面板设置里存的工具值是 `ext:<包 id>:<工具 id>`：不跟内置工具、「我的工具」（my-…）撞，包卸载以后凭它还说得出是哪个包。

const KEY = /^ext:([a-z][a-z0-9-]{1,63}):([A-Za-z0-9][A-Za-z0-9._-]{0,63})$/

export const packToolKey = (pack: string, id: string): string => `ext:${pack}:${id}`
export const isPackToolKey = (value: unknown): value is string => typeof value === 'string' && KEY.test(value)
export function parsePackToolKey(value: unknown): { pack: string; id: string } | null {
  const match = typeof value === 'string' ? KEY.exec(value) : null
  return match ? { pack: match[1]!, id: match[2]! } : null
}

export type PackSource = { pack: string; version: string | null; builtin: boolean }

export type PackTool = {
  /** 面板设置里存的值。 */
  key: string
  id: string
  source: PackSource
  name: string
  description: string
  /** 过不了校验是 null，problems 写原因。 */
  definition: AnalysisDefinition | null
  problems: readonly Problem[]
}

/** 把值里 `pack.<包>.` 开头的字符串换成当前语言的文案；别的字符串原样（只有这种写法是文案 id，不会误换组件名或路径）。 */
export function localizePackStrings<T>(value: T, pack: string, translate: (id: string) => string): T {
  const prefix = packPrefix(pack)
  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') return node.startsWith(prefix) ? translate(node) : node
    if (Array.isArray(node)) return node.map(walk)
    if (typeof node === 'object' && node !== null)
      return Object.fromEntries(Object.entries(node).map(([key, item]) => [key, walk(item)]))
    return node
  }
  return walk(value) as T
}

export function buildPackTools(
  state: PacksState,
  translate: (id: string) => string = (id) => i18n._(id),
): readonly PackTool[] {
  if (state.status !== 'ready') return []
  const packs = new Map<string, PackEntry>(state.view.packs.map((pack) => [pack.id, pack]))
  const out: PackTool[] = []
  for (const item of state.view.items.tools ?? []) {
    const entry = packs.get(item.pack)
    const data = item.data as { id?: unknown; definition?: unknown } | null
    const source: PackSource = { pack: item.pack, version: entry?.version ?? null, builtin: entry?.builtin ?? false }
    const key = packToolKey(item.pack, item.id)
    const checked = checkDefinition(
      data?.definition ? localizePackStrings(data.definition, item.pack, translate) : null,
    )
    const described = translate(`${packPrefix(item.pack)}${item.id}.description`)
    const description = described.startsWith(packPrefix(item.pack)) ? '' : described
    out.push(
      checked.ok
        ? {
            key,
            id: item.id,
            source,
            name: checked.definition.title,
            description,
            definition: checked.definition,
            problems: [],
          }
        : { key, id: item.id, source, name: item.id, description, definition: null, problems: checked.problems },
    )
  }
  return out
}

// ---- 缓存与订阅：按（登记表修订、语言、语言目录版本）算一次 ----

let cached: { revision: number; ready: boolean; locale: string; catalogs: number; tools: readonly PackTool[] } | null =
  null

/** 当前的扩展工具（同样的输入返回同一个数组，useSyncExternalStore 靠它判断变没变）。 */
export function packTools(): readonly PackTool[] {
  const state = packsStore.get()
  const revision = state.status === 'ready' ? state.view.revision : -1
  const ready = state.status === 'ready'
  const version = catalogs.version()
  if (
    !cached ||
    cached.revision !== revision ||
    cached.ready !== ready ||
    cached.locale !== i18n.locale ||
    cached.catalogs !== version
  ) {
    const tools = buildPackTools(state)
    // 运行器开始和完成查询也会上调修订号。工具没变时保留引用，否则面板重建会取消正在触发这次更新的查询。
    const unchanged = cached && JSON.stringify(cached.tools) === JSON.stringify(tools)
    cached = {
      revision,
      ready,
      locale: i18n.locale,
      catalogs: version,
      tools: unchanged && cached ? cached.tools : tools,
    }
  }
  return cached.tools
}

export const packToolByKey = (key: string): PackTool | undefined => packTools().find((tool) => tool.key === key)

function subscribe(listener: () => void): () => void {
  const stops = [packsStore.subscribe(listener), catalogs.subscribe(listener)]
  return () => stops.forEach((stop) => stop())
}

export const usePackTools = (): readonly PackTool[] => useSyncExternalStore(subscribe, packTools, packTools)

/** 面板上写的原因：包卸载了、包不再带这个工具、服务没连上。state 没取到（loading）时 null：先别下结论。 */
export function missingToolProblem(key: string, state: PacksState = packsStore.get()): Problem | null {
  const parsed = parsePackToolKey(key)
  if (!parsed || state.status === 'loading') return null
  if (state.status === 'unavailable') return msg`扩展工具「${parsed.pack}」要本机服务才取得到：服务没连上`
  const pack = state.view.packs.find((entry) => entry.id === parsed.pack)
  if (!pack) return msg`扩展已卸载：${parsed.pack}`
  if (pack.state === 'failed') return msg`扩展装载失败：${parsed.pack}（${pack.error ?? ''}）`
  return msg`${parsed.pack} 不再提供工具 ${parsed.id}`
}
