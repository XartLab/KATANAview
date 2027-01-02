// SPDX-License-Identifier: AGPL-3.0-only
import type { PaperInstance } from '@katanaview/market/wire/trading'
import { t } from '@lingui/core/macro'
import { declaresStrategy, guessTitle } from '../../../analysis/pine/declaration'
import type { ScriptVersion } from '../../../analysis/script/history'
import type { SavedScript } from '../../../analysis/script/library'

/** 一行上叠几版的盈亏曲线：现在这版，加上最近几版不一样的。 */
export const SHOWN_VERSIONS = 5

export type BookRow = {
  file: SavedScript
  strategy: boolean
  /** 现在这版在最前，再往前翻；代码一样的只算一版。 */
  codes: string[]
  /** 改过几版（不算现在这份）。 */
  edits: number
  /** 最近一次写了为什么的改动。 */
  last: ScriptVersion | undefined
  live: PaperInstance | undefined
}

type Live = Pick<PaperInstance, 'name' | 'state' | 'started'>

/** 在跑的排最前，其次最近改过的；盈亏算出来不换位置，免得行自己跳。 */
export function bookRows<T extends Live>(
  files: readonly SavedScript[],
  versions: ReadonlyMap<string, readonly ScriptVersion[]>,
  live: readonly T[],
): (Omit<BookRow, 'live'> & { live: T | undefined })[] {
  const rows = files.map((file) => {
    const kept = versions.get(file.id) ?? []
    const older = [...new Set([...kept].reverse().map((item) => item.code))].filter((code) => code !== file.script)
    return {
      file,
      strategy: file.language === 'pine' && declaresStrategy(file.script),
      codes: [file.script, ...older.slice(0, SHOWN_VERSIONS - 1)],
      edits: older.length,
      last: [...kept].reverse().find((item) => item.why),
      changed: kept.at(-1)?.at ?? 0,
      live: live.find((item) => item.state !== 'stopped' && item.name === guessTitle(file.script)),
    }
  })
  return rows
    .sort((a, b) => Number(!!b.live) - Number(!!a.live) || b.changed - a.changed)
    .map(({ changed: _changed, ...row }) => row)
}

/** 交给 AI 的话：说清是哪一份、要怎么改，改完自己跑一遍、写下为什么。 */
export const editRequest = (file: SavedScript, wish: string, market: string) =>
  [
    t`改我的策略「${file.name}」（脚本编号 ${file.id}）：${wish}`,
    t`先读代码和以前的改动记录，别重试已经判过没用的改法。改完在 ${market} 上跑一遍，写清为什么改、有没有用。`,
  ].join('\n')

export const toneOf = (net: number) => (net > 0 ? 'up' : net < 0 ? 'down' : undefined)
