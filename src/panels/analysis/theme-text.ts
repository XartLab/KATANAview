// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { i18n } from '../../i18n/i18n'
import { renderProblem } from '../../i18n/problem'
import { missingIn, type ThemeBasis, type ThemeFocus } from '../../analysis/theme-focus'
import type { BoardTable } from './use-board-dataset'

// 整屏联动的说明文字（#3124）：选中题材按什么认的票、每一格怎么跟的。都在渲染时调，按当前语言取。

/** 涨跌幅（百分数）的写法与方向；没有是「—」。 */
export function moveOf(change: number | null): { text: string; tone: 'up' | 'down' | 'flat' } {
  if (change === null) return { text: '—', tone: 'flat' }
  const text = Math.abs(change).toFixed(2)
  if (Number(text) === 0) return { text: '0.00%', tone: 'flat' }
  return change > 0 ? { text: `+${text}%`, tone: 'up' } : { text: `−${text}%`, tone: 'down' }
}

/** 四张池各叫什么，次序同 use-theme-focus.ts 的 POOLS。 */
export const namedPools = (pools: readonly BoardTable[]): (readonly [name: string, table: BoardTable])[] => {
  const names = [t`涨停池`, t`炸板池`, t`跌停池`, t`昨日涨停池`]
  return pools.map((pool, at) => [names[at], pool])
}

const clock = (at: number): string => new Date(at + 8 * 3_600_000).toISOString().slice(11, 16)

/** 这几张表哪张没取到、缺几只、停更了，一张一句；都好是空的。 */
export function gapTexts(tables: readonly (readonly [name: string, table: BoardTable])[]): string[] {
  return tables.flatMap(([name, table]) => {
    if (table.status === 'failed') return table.absent ? [] : [t`${name}没取到：${table.reason}`]
    if (table.status !== 'ready') return []
    const missing = missingIn(table)
    const { stopped } = table
    return [
      ...(missing > 0 ? [t`${name}缺 ${missing} 只`] : []),
      ...(stopped ? [t`${name}停在 ${clock(stopped.at)}，之后没取到：${stopped.reason}`] : []),
    ]
  })
}

const reasonOf = (reason: Exclude<Extract<ThemeFocus, { status: 'unknown' }>['reason'], undefined>): string =>
  typeof reason === 'string' ? reason : renderProblem(reason, i18n)

/** 选中名称的悬停提示：这个题材的票是按什么认出来的；认不出时说为什么没有变暗。 */
export function focusText(focus: ThemeFocus): string {
  if (focus.status === 'none') return ''
  if (focus.status === 'loading') return t`正在认哪些票属于它`
  if (focus.status === 'unknown')
    return focus.reason === undefined
      ? t`腾讯板块、涨停原因、行业、新浪板块里都没有这个名字，没有变暗`
      : t`没有变暗：${reasonOf(focus.reason)}`
  const count = focus.members.size
  if (focus.basis === 'tencent') {
    const named = focus.named?.size ?? 0
    const extra = count - (focus.listed ?? 0)
    const listed = t`认出 ${count} 只：腾讯板块现在的成分 ${focus.listed ?? 0} 只`
    const board = focus.missing === undefined ? listed : t`${listed}（还缺 ${focus.missing} 只没给）`
    if (focus.partial !== undefined) return t`${board}；涨停原因没取全，写了它的可能漏`
    if (named === 0) return t`${board}；这两天没有票的涨停原因写它`
    return extra > 0
      ? t`${board}，涨停原因写了它的 ${named} 只（${extra} 只不在成分里）`
      : t`${board}，涨停原因写了它的 ${named} 只都在里面`
  }
  const why = basisText(focus.basis, count, focus.partial !== undefined)
  if (focus.basis === 'board') return why
  return focus.lost === undefined ? t`${why}；腾讯板块里没有同名的` : t`${why}；腾讯板块没取到：${reasonOf(focus.lost)}`
}

function basisText(basis: Exclude<ThemeBasis, 'tencent'>, count: number, partial: boolean): string {
  if (basis === 'board') return t`认出 ${count} 只，按新浪板块现在的成分`
  if (basis === 'industry') return t`认出 ${count} 只，按行业，只认得涨停、炸板、跌停过的票`
  if (basis === 'previous') return t`认出 ${count} 只，只按前一个交易日的涨停原因`
  if (partial) return t`认出 ${count} 只，只按当天的涨停原因，前一个交易日的没取到`
  return t`认出 ${count} 只，只按当天和前一个交易日的涨停原因`
}
