// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import type { PanelHost } from '../kit/host'
import { parseWatchlistText } from '../kit/watchlist-text'
import { MAX_WATCHLIST_NAME } from '../kit/watchlists'

// 导入 .txt 建成一个新列表（照 TradingView 的 Upload a watchlist；格式见 kit/watchlist-text.ts）：管理窗与列表名菜单共用。
// 认不出的项列在说明里，不静默丢；文件里一个认得出的品种都没有就不建列表。

export type ImportOutcome = {
  /** 给用户看的一句话。 */
  text: string
  /** 失败，或有认不出的项（要让用户看清，不只是闪一下）。 */
  bad: boolean
  /** 建出来的列表；没建成是 null。 */
  id: string | null
}

export async function importWatchlistFile(
  host: Pick<PanelHost, 'watchlistAction'>,
  file: File,
): Promise<ImportOutcome> {
  const { symbols, unknown } = parseWatchlistText(await file.text())
  const unknownCount = unknown.length
  const unknownList = unknown.join(t`、`)
  const skipped = unknownCount ? t`；认不出 ${plural(unknownCount, { other: '# 个' })}：${unknownList}` : ''
  if (symbols.length === 0) {
    const fileName = file.name
    return { text: t`「${fileName}」里没有认得出的品种${skipped}`, bad: true, id: null }
  }
  const name = file.name.replace(/\.txt$/i, '').slice(0, MAX_WATCHLIST_NAME)
  const created = host.watchlistAction({ type: 'create', name })
  if (!created.ok || !created.id) return { text: created.message ?? t`没建成`, bad: true, id: null }
  const added = host.watchlistAction({ type: 'add', list: created.id, symbols })
  const symbolCount = symbols.length
  const addedNote = added.message ? t`（${added.message}）` : ''
  return {
    text: t`已导入「${name}」：${plural(symbolCount, { other: '# 个品种' })}${addedNote}${skipped}`,
    bad: !added.ok || unknown.length > 0,
    id: created.id,
  }
}
