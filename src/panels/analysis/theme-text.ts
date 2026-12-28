// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { i18n } from '../../i18n/i18n'
import { renderProblem } from '../../i18n/problem'
import { missingIn, type ThemeBasis, type ThemeFocus } from '../../analysis/theme-focus'
import type { ThemeCount, ThemeLink } from '../../analysis/theme-link'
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

/** 题材条右边那句：这个题材的票是按什么认出来的；认不出时说为什么没有变暗。 */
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

/** 每一格的那句话；没选题材时没有。listed 为假：表里有它的票，格子这会儿列出来的里没有。 */
export function tileText(link: ThemeLink, focus: ThemeFocus, count: ThemeCount, listed = true): string | null {
  if (focus.status === 'none') return null
  const { name } = focus
  if (link.kind === 'none') return link.why === 'market' ? t`这格是全市场的数，不分题材` : t`这格不分题材`
  if (focus.status === 'loading') return t`正在认「${name}」的票`
  if (link.kind === 'themes') {
    if (!count) return t`这格还没有名字可比，不分「${name}」`
    return count.kept > 0
      ? t`亮着的是「${name}」，别的变暗`
      : t`这格的 ${count.total} 个名字里没有「${name}」，没有变暗`
  }
  if (focus.status === 'unknown') return t`认不出「${name}」的票，没有变暗`
  if (!count || count.total === 0) return t`这格还没有票，不分「${name}」`
  const rest = count.total - count.kept
  if (link.kind === 'news')
    return count.kept > 0
      ? t`${count.total} 条里 ${count.kept} 条跟「${name}」有关，排在前面，其余变暗`
      : t`${count.total} 条里没有提到「${name}」的，都变暗了`
  if (count.kept === 0) return t`这格 ${count.total} 只里没有「${name}」的票，都变暗了`
  if (!listed) return t`${count.total} 只里 ${count.kept} 只是「${name}」的，现在列出来的里没有，都变暗了`
  return rest > 0
    ? t`${count.total} 只里 ${count.kept} 只是「${name}」的，亮着；其余变暗`
    : t`这格 ${count.total} 只都是「${name}」的`
}
