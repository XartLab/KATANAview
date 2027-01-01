// SPDX-License-Identifier: AGPL-3.0-only
import { scriptVersionKey, type SavedScript } from '../analysis/script/library'
import { isLayer, isScriptText } from '../panels/kit/config'
import type { LayerVersion, PanelConfig } from '../panels/kit/types'

// 文件保存与运行是两件事。图层及改前对照都按版本读取，不能自动换成新稿。
export type Sources = Map<string, string>
const INLINE_SCOPE = 'inline'
const MIN_COMPACT_SETTING_SOURCE = 1024
const version = (id: string, text: string) => scriptVersionKey(id, text)
const inlineVersion = (text: string) => scriptVersionKey(INLINE_SCOPE, text)
const layerVersion = (scriptId: string | undefined, text: string) =>
  scriptId ? version(scriptId, text) : inlineVersion(text)

export function scriptSources(files: SavedScript[], pinned?: unknown): Sources {
  const sources: Sources = new Map()
  if (pinned && typeof pinned === 'object') {
    for (const [key, text] of Object.entries(pinned)) {
      if (isScriptText(text)) sources.set(key, text)
    }
  }
  for (const file of files) sources.set(version(file.id, file.script), file.script)
  return sources
}

export function pinnedSources(
  archive: string | null,
  previous: Sources,
  files: SavedScript[],
  replaced: SavedScript[] = [],
) {
  const current = scriptSources(files)
  const pinned: Sources = new Map()
  // 另一个窗口可能已用这些正文生成引用、还没写入工作区。留到下一次写库再按存档回收。
  for (const file of replaced) {
    const key = version(file.id, file.script)
    if (!current.has(key)) pinned.set(key, file.script)
  }
  for (const [key, text] of previous) {
    if (!archive?.includes(`"scriptVersion":${JSON.stringify(key)}`)) continue
    if (!current.has(key)) pinned.set(key, text)
    else if (current.get(key) !== text) throw new Error('Script version collision')
  }
  return Object.fromEntries(pinned)
}

/** 图层（含未入库独立策略）及旧版编辑器 source 正在用、`known` 里却没有的正文。随工作区存档一起写，同一段只存一份。 */
export function layerSources(configs: Iterable<PanelConfig>, known?: Sources): Sources {
  const found: Sources = new Map()
  for (const config of configs) {
    const source = config.settings?.source
    if (
      typeof source === 'string' &&
      !('sourceVersion' in config.settings) &&
      source.length >= MIN_COMPACT_SETTING_SOURCE
    ) {
      const key = inlineVersion(source)
      if (!known?.has(key)) found.set(key, source)
    }
    for (const layer of config.layers) {
      for (const text of [layer.script, layer.before?.script]) {
        if (text === undefined || !isScriptText(text)) continue
        const key = layerVersion(layer.scriptId, text)
        // 比引用还短的留在原处，换成引用反而更长。
        if (text.length > key.length + 'version'.length && !known?.has(key)) found.set(key, text)
      }
    }
  }
  return found
}

// 字段留在原位：两窗合并按 JSON 比内容，顺序变了会当成改动，来回覆盖。
const swapKey = <T extends object>(item: T, from: string, to: string, value: string) =>
  Object.fromEntries(Object.entries(item).map((entry) => (entry[0] === from ? [to, value] : entry))) as T

export function compactConfig(config: PanelConfig, sources: Sources): PanelConfig {
  const source = config.settings?.source
  const sourceKey =
    typeof source === 'string' && !('sourceVersion' in config.settings) && source.length >= MIN_COMPACT_SETTING_SOURCE
      ? inlineVersion(source)
      : null
  const settings =
    sourceKey && sources.get(sourceKey) === source
      ? swapKey(config.settings, 'source', 'sourceVersion', sourceKey)
      : config.settings
  if (!config.layers.some((layer) => layer.script !== undefined || layer.before?.script !== undefined))
    return settings === config.settings ? config : { ...config, settings }
  const layers = config.layers.map((layer) => {
    const compact = <T extends LayerVersion>(item: T) => {
      if (item.script === undefined) return item
      const scriptVersion = layerVersion(layer.scriptId, item.script)
      if (sources.get(scriptVersion) !== item.script) return item
      return swapKey(item, 'script', 'scriptVersion', scriptVersion)
    }
    return compact(layer.before ? { ...layer, before: compact(layer.before) } : layer)
  })
  return { ...config, settings, layers }
}

// 只操作 JSON.parse 刚读出的数据。兼容旧内联存档以及去重后的 scriptVersion / sourceVersion 引用。
export function restoreScripts(
  config: PanelConfig,
  sources: Sources | undefined,
  validId: (value: unknown) => boolean,
) {
  if (
    config?.settings &&
    typeof config.settings === 'object' &&
    !Array.isArray(config.settings) &&
    typeof config.settings.sourceVersion === 'string' &&
    config.settings.source === undefined
  ) {
    const key = config.settings.sourceVersion
    const text = sources?.get(key)
    if (text !== undefined && inlineVersion(text) === key) {
      config.settings = swapKey(config.settings, 'sourceVersion', 'source', text)
    } else {
      delete config.settings.sourceVersion
    }
  }
  if (!Array.isArray(config?.layers)) return
  config.layers = config.layers.flatMap((saved) => {
    let layer = saved
    if (layer?.ref !== 'pine' && layer?.ref !== 'script' && !layer?.scriptId) return [layer]
    if (layer.scriptId !== undefined && typeof layer.scriptId !== 'string') return []
    const { scriptId } = layer
    const resolve = <T extends LayerVersion>(item: T & { scriptVersion?: unknown }): T | null => {
      if (item.scriptVersion === undefined) return item
      if (scriptId === '') return null
      const key = item.scriptVersion
      const text = typeof key === 'string' ? sources?.get(key) : undefined
      if (text === undefined || layerVersion(scriptId, text) !== key) return null
      return swapKey<T>(item, 'scriptVersion', 'script', text)
    }
    const resolved = resolve(layer)
    if (!resolved || !validId(resolved.id) || (scriptId && resolved.script === undefined)) return []
    layer = resolved
    if (layer.before) {
      const before = resolve(layer.before)
      if (before) layer = { ...layer, before }
      else delete layer.before
    }
    return isLayer(layer) ? [layer] : []
  })
}
