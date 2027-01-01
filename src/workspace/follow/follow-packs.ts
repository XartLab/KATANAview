// SPDX-License-Identifier: AGPL-3.0-only
import { packsStore, type PacksState } from '../../connections/service/packs'
import { catalogs } from '../../i18n/i18n'
import { isLocaleTag } from '../../i18n/locale'
import { parsePo } from '../../i18n/po-file'
import { log } from '../../logging/log'
import { packHelpName, setPackHelpDocs, type PackHelpDoc } from '../../panels/help/help-registry'
import { setPackPalettes, type PackPalette } from '../../styles/appearance'

// 扩展包登记的东西里不用工具（分析组件按需取，analysis/pack-tools.ts）、看板模板（工作区管理里取，workspace/pack-boards.ts）的三类，
// 在这里并进现有的目录（#2058，决策记录 0055）：i18n → 语言目录的扩展包层（catalogs.registerPack，条目 id 要以 pack.<包>. 开头）、
// palettes → 外观的配色（styles/appearance.ts）、help → 帮助面板的文档。登记表变了（装、卸载、热重载）整份重算；卸载的包什么都不留。
// 跟 followAppearance 一样在第一次渲染之前订阅，返回停止函数。

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function paletteOf(pack: string, data: unknown): PackPalette | null {
  if (!isRecord(data) || typeof data.id !== 'string' || typeof data.name !== 'string' || !isRecord(data.tokens))
    return null
  const tokens = Object.fromEntries(
    Object.entries(data.tokens).filter(([, value]) => typeof value === 'string'),
  ) as Record<string, string>
  return { key: `${pack}/${data.id}`, name: data.name, pack, mode: data.mode === 'light' ? 'light' : 'dark', tokens }
}

/** .po 文本 → 包登记的译文：msgid（显式 id，pack.<包>.…）→ msgstr；留空与标了待核对（fuzzy）的不收。 */
export function poEntries(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const entry of parsePo(text).entries)
    if (entry.msgstr !== '' && !entry.fuzzy && !entry.plural) out[entry.msgid] = entry.msgstr
  return out
}

export function applyPacks(state: PacksState, registered: Set<string>): void {
  const view = state.status === 'ready' ? state.view : null
  // 语言：先撤掉不在了的包，再按（包、语言）登记。取不到清单（服务断了）时保持原样，不撤。
  if (state.status === 'loading' || state.status === 'unavailable') return
  const byPack = new Map<string, Map<string, Record<string, string>>>()
  for (const item of view?.items.i18n ?? []) {
    const data = item.data
    if (
      !isRecord(data) ||
      typeof data.locale !== 'string' ||
      typeof data.text !== 'string' ||
      !isLocaleTag(data.locale)
    )
      continue
    const locales = byPack.get(item.pack) ?? new Map<string, Record<string, string>>()
    locales.set(data.locale, { ...locales.get(data.locale), ...poEntries(data.text) })
    byPack.set(item.pack, locales)
  }
  for (const name of Array.from(registered)) {
    if (byPack.has(name)) continue
    catalogs.removePack(name)
    registered.delete(name)
  }
  for (const [pack, locales] of byPack) {
    for (const [locale, entries] of locales) {
      try {
        const rejected = catalogs.registerPack(pack, locale, entries)
        for (const { id, reason } of rejected)
          log.warn('connections.service', `扩展 ${pack} 的译文 ${id} 没收：${reason}`)
      } catch (error) {
        log.warn('connections.service', `扩展 ${pack} 的语言包没登记：${String(error)}`)
      }
    }
    registered.add(pack)
  }
  setPackPalettes((view?.items.palettes ?? []).flatMap((item) => paletteOf(item.pack, item.data) ?? []))
  const docs: PackHelpDoc[] = []
  for (const item of view?.items.help ?? []) {
    const data = item.data
    if (isRecord(data) && typeof data.title === 'string' && typeof data.markdown === 'string')
      docs.push({ name: packHelpName(item.pack, item.id), title: data.title, text: data.markdown, pack: item.pack })
  }
  setPackHelpDocs(docs)
}

export function followPacks(): () => void {
  const registered = new Set<string>()
  const run = () => applyPacks(packsStore.get(), registered)
  const stop = packsStore.subscribe(run)
  run()
  return stop
}
