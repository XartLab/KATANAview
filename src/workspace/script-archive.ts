// SPDX-License-Identifier: AGPL-3.0-only
import { textHash } from '../analysis/text-hash'
import type { SavedScript } from '../analysis/script/library'
import { isLayer, isScriptText } from '../panels/kit/config'
import type { LayerVersion, PanelConfig } from '../panels/kit/types'

// 文件保存与运行是两件事。库中只额外留图层（包括改前对照）仍在用的旧版本。
export type Sources = Map<string, string>
const version = (id: string, text: string) => `${id}:${text.length}:${textHash(text)}`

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

export function pinnedSources(archive: string | null, previous: Sources, files: SavedScript[]) {
  const current = scriptSources(files)
  const pinned: Sources = new Map()
  for (const [key, text] of previous) {
    if (!archive?.includes(`"scriptVersion":${JSON.stringify(key)}`)) continue
    if (!current.has(key)) pinned.set(key, text)
    else if (current.get(key) !== text) throw new Error('Script version collision')
  }
  return Object.fromEntries(pinned)
}

export function compactConfig(config: PanelConfig, sources?: Sources): PanelConfig {
  if (!config.layers.some((layer) => layer.scriptId)) return config
  const layers = config.layers.map((layer) => {
    const id = layer.scriptId
    if (!id) return layer
    const compact = <T extends LayerVersion>(item: T) => {
      if (item.script === undefined) return item
      const scriptVersion = version(id, item.script)
      if (sources && sources.get(scriptVersion) !== item.script) return item
      const { script: _text, ...rest } = item
      return { ...rest, scriptVersion }
    }
    return compact(layer.before ? { ...layer, before: compact(layer.before) } : layer)
  })
  return { ...config, layers }
}

// 只操作 JSON.parse 刚读出的数据。内联旧稿与未入库的策略仍走原校验。
export function restoreScripts(
  config: PanelConfig,
  sources: Sources | undefined,
  validId: (value: unknown) => boolean,
) {
  if (!Array.isArray(config?.layers)) return
  config.layers = config.layers.filter((layer) => {
    if (layer?.ref !== 'pine' && layer?.ref !== 'script' && !layer?.scriptId) return true
    const resolve = (item: LayerVersion & { scriptVersion?: unknown }) => {
      if (item.scriptVersion === undefined) return true
      const key = item.scriptVersion
      const text = typeof key === 'string' ? sources?.get(key) : undefined
      if (text === undefined || !layer.scriptId || version(layer.scriptId, text) !== key) return false
      delete item.scriptVersion
      item.script = text
      return true
    }
    if (!resolve(layer) || !validId(layer.id) || (layer.scriptId && layer.script === undefined)) return false
    if (layer.before && !resolve(layer.before)) delete layer.before
    return isLayer(layer)
  })
}
