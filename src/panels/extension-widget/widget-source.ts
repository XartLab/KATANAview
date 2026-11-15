// SPDX-License-Identifier: AGPL-3.0-only
import { widgetPackageSchema, widgetsCategory, WIDGET_ID, type WidgetDefinition } from '@katana/widget-sdk'
import { widgetRegistry } from './widget-registry'

// 取一个扩展部件的入口脚本：扩展的静态资源按扩展目录提供（本机服务，M1 #2057 的装载层做；资源 URL 里带内容哈希）。
// 现在的路径约定：`<EXTENSION_ASSET_BASE>/<扩展 id>/package.json` 与入口文件；测试里由浏览器测试拦下这个前缀、从夹具目录回。
// 清单只认 package.json 里 katana 字段的 permissions.network 与 contributes.widgets（packages/widget-sdk/src/manifest.ts）。

export const EXTENSION_ASSET_BASE = '/extension-assets'
/** 入口脚本最大字节：一个部件带上 React 打成一个文件也远小于它。待定（测量票），先取偏宽松的值。 */
export const MAX_ENTRY_BYTES = 4 * 1024 * 1024

export type LoadedWidget = { definition: WidgetDefinition; code: string }

/** 已装载的扩展的撤销函数：重新装载（重载按钮、改了文件）时先撤掉旧的。 */
const loaded = new Map<string, () => void>()

async function fetchText(url: string, signal: AbortSignal | undefined, limit: number): Promise<string> {
  const response = await fetch(url, { credentials: 'omit', cache: 'no-store', signal })
  if (!response.ok) throw new Error(`取不到 ${url}（HTTP ${response.status}）`)
  const text = await response.text()
  if (text.length > limit) throw new Error(`${url} 太大`)
  return text
}

export async function loadWidget(extension: string, widget: string, signal?: AbortSignal): Promise<LoadedWidget> {
  if (!WIDGET_ID.test(extension) || !WIDGET_ID.test(widget)) throw new Error('扩展 id 或部件 id 写法不对')
  const base = `${EXTENSION_ASSET_BASE}/${extension}`
  const manifest = widgetPackageSchema.parse(JSON.parse(await fetchText(`${base}/package.json`, signal, 256 * 1024)))
  if (manifest.katana.id !== extension) throw new Error(`清单里的扩展 id 是 ${manifest.katana.id}，不是 ${extension}`)
  const entries = widgetsCategory.schema.parse(manifest.katana.contributes?.widgets ?? [])
  loaded.get(extension)?.()
  loaded.set(
    extension,
    widgetsCategory.load(entries, {
      extension: { id: extension, version: manifest.version, network: manifest.katana.permissions?.network ?? [] },
      registry: widgetRegistry,
    }),
  )
  const definition = widgetRegistry.find(extension, widget)
  if (!definition) throw new Error(`扩展 ${extension} 里没有部件 ${widget}`)
  const code = await fetchText(`${base}/${definition.entry}`, signal, MAX_ENTRY_BYTES)
  return { definition, code }
}
